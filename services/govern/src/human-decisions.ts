import {
  D1AuthorityStore, D1PolicySource, canApprove, capabilityPermissionsForRole,
  contentHash, hashPolicySnapshot, isDecisionExpired, normalizeGovernanceRole,
  PERSONAL_HUBSPOT_UPDATE_TOOL, verifyPlanIntegrity,
  type ActorContext, type D1Like, type ExecutionPlan, type GovernanceDecision,
} from "@spineworkspace/capability";

export class ReviewDenied extends Error {
  constructor(readonly code: string, readonly status: 400 | 403 | 404 | 409 = 409) { super(code); }
}

export interface HumanDecision {
  id: string; tenant_id: string; workspace_id: string; execution_plan_id: string;
  governance_decision_id: string; plan_hash: string; decision: "approve" | "reject";
  decided_by: string; decided_at: string; reason: string; request_id: string; request_hash: string;
}

export async function currentReviewer(db: D1Like, actor: ActorContext): Promise<ActorContext> {
  if (actor.actorType !== "human") throw new ReviewDenied("human_reviewer_required", 403);
  const row = await db.prepare(`SELECT role FROM tenant_users WHERE tenant_id = ?
    AND (principal_id = ? OR (id = ? AND COALESCE(principal_id, '') = '')) AND status = 'active'
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = tenant_users.tenant_id AND t.status = 'active')`)
    .bind(actor.tenantId, actor.actorId, actor.actorId).first<{ role: string }>();
  if (!row?.role) throw new ReviewDenied("active_membership_required", 403);
  const workspace = await db.prepare("SELECT id FROM workspaces WHERE tenant_id = ? AND id = ?")
    .bind(actor.tenantId, actor.workspaceId).first<{ id: string }>();
  if (workspace?.id !== actor.workspaceId) throw new ReviewDenied("workspace_authority_changed", 403);
  return { ...actor, roles: [normalizeGovernanceRole(row.role)], permissions: capabilityPermissionsForRole(row.role) };
}

export async function loadReview(input: {
  db: D1Like; connectionsDb: D1Like; actor: ActorContext; planId: string; decisionId?: string; allowOwnerRead?: boolean;
}) {
  const { db, connectionsDb, actor, planId } = input;
  const reviewer = await currentReviewer(connectionsDb, actor);
  const store = new D1AuthorityStore(db);
  const plan = await store.getExecutionPlan(actor.tenantId, planId);
  if (!plan || plan.workspaceId !== actor.workspaceId || plan.tenantId !== actor.tenantId)
    throw new ReviewDenied("execution_plan_not_found", 404);
  if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL && plan.actorId !== actor.actorId)
    throw new ReviewDenied("personal_grant_owner_required", 403);
  if (!(await verifyPlanIntegrity(plan))) throw new ReviewDenied("plan_authority_mismatch");
  let decisionId = input.decisionId;
  if (!decisionId) {
    const { results } = await db.prepare(`SELECT id FROM governance_decisions
      WHERE tenant_id = ? AND execution_plan_id = ? ORDER BY issued_at DESC, id DESC LIMIT 2`)
      .bind(actor.tenantId, planId).all<{ id: string }>();
    if (!results || results.length !== 1) throw new ReviewDenied("decision_authority_ambiguous");
    decisionId = results[0].id;
  }
  const decision = await store.getGovernanceDecision(actor.tenantId, decisionId);
  if (!decision) throw new ReviewDenied("governance_decision_not_found", 404);
  if (decision.executionPlanId !== plan.id || decision.planHash !== plan.planHash ||
    decision.tenantId !== plan.tenantId || decision.workspaceId !== plan.workspaceId || decision.actorId !== plan.actorId)
    throw new ReviewDenied("decision_plan_mismatch");
  const policy = await new D1PolicySource(db).snapshotFor(actor.tenantId);
  if (!(input.allowOwnerRead && plan.actorId === actor.actorId) && !canApprove(reviewer, policy))
    throw new ReviewDenied("approver_not_authorized", 403);
  return { plan, decision, policy, reviewer };
}

export async function assertReviewable(review: Awaited<ReturnType<typeof loadReview>>) {
  const { plan, decision, policy } = review;
  if (plan.actorType !== "human") throw new ReviewDenied("verified_actor_delegation_required", 403);
  if (decision.decision !== "approval_required") throw new ReviewDenied("decision_not_approval_required");
  if (isDecisionExpired(decision, new Date())) throw new ReviewDenied("decision_expired");
  if (decision.policySnapshotId !== policy.id || decision.policySnapshotHash !== await hashPolicySnapshot(policy))
    throw new ReviewDenied("policy_changed");
}

export async function recordHumanDecision(input: {
  db: D1Like; plan: ExecutionPlan; decision: GovernanceDecision; reviewer: ActorContext;
  action: "approve" | "reject"; requestId: string; reason: string;
}): Promise<HumanDecision> {
  const { db, plan, decision, reviewer, action, requestId, reason } = input;
  const requestHash = await contentHash({ planId: plan.id, planHash: plan.planHash, decisionId: decision.id,
    actorId: reviewer.actorId, workspaceId: plan.workspaceId, action, reason });
  const prior = await db.prepare("SELECT * FROM governance_human_decisions WHERE tenant_id = ? AND request_id = ?")
    .bind(plan.tenantId, requestId).first<HumanDecision>();
  if (prior) {
    if (prior.request_hash !== requestHash) throw new ReviewDenied("decision_request_conflict");
    return prior;
  }
  const id = `hrd_${crypto.randomUUID()}`;
  // This statement is the review linearization point. Dispatch claims use the
  // inverse predicate in the same database, so rejection and dispatch cannot win together.
  const result = await db.prepare(`INSERT INTO governance_human_decisions
    (id, tenant_id, workspace_id, execution_plan_id, governance_decision_id, plan_hash,
     decision, decided_by, decided_at, reason, request_id, request_hash)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM execution_plans p WHERE p.tenant_id = ? AND p.id = ? AND p.plan_hash = ?)
      AND NOT EXISTS (SELECT 1 FROM governance_human_decisions h
        WHERE h.tenant_id = ? AND h.execution_plan_id = ? AND h.decision = 'reject')
      AND NOT EXISTS (SELECT 1 FROM execution_idempotency i WHERE i.tenant_id = ? AND i.idempotency_key = ?)
    ON CONFLICT DO NOTHING`)
    .bind(id, plan.tenantId, plan.workspaceId, plan.id, decision.id, plan.planHash,
      action, reviewer.actorId, new Date().toISOString(), reason, requestId, requestHash,
      plan.tenantId, plan.id, plan.planHash, plan.tenantId, plan.id, plan.tenantId, plan.idempotencyKey).run();
  if (!result.success || typeof result.meta?.changes !== "number") throw new Error("decision_write_unavailable");
  const saved = await db.prepare("SELECT * FROM governance_human_decisions WHERE tenant_id = ? AND request_id = ?")
    .bind(plan.tenantId, requestId).first<HumanDecision>();
  if (saved?.request_hash === requestHash) return saved;
  // A page reload may use a new transport request key. An identical review by
  // the same current reviewer returns its original durable event, never a new
  // decision. The caller subsequently reads current rejection/dispatch state.
  const existing = await db.prepare(`SELECT * FROM governance_human_decisions
    WHERE tenant_id = ? AND execution_plan_id = ? AND decision = ?`)
    .bind(plan.tenantId, plan.id, action).first<HumanDecision>();
  if (!saved && existing?.request_hash === requestHash) return existing;
  throw new ReviewDenied("decision_conflict_or_dispatch_started");
}

export async function assertHumanDecision(db: D1Like, plan: ExecutionPlan, decision: GovernanceDecision, approvedBy?: string) {
  const { results } = await db.prepare(`SELECT * FROM governance_human_decisions
    WHERE tenant_id = ? AND execution_plan_id = ? ORDER BY decided_at, id`)
    .bind(plan.tenantId, plan.id).all<HumanDecision>();
  if (!results) throw new Error("decision_read_unavailable");
  if (results.some((row) => row.decision === "reject")) throw new ReviewDenied("plan_rejected", 403);
  if (decision.decision === "approval_required" && !results.some((row) => row.decision === "approve" &&
    row.workspace_id === plan.workspaceId && row.plan_hash === plan.planHash && row.governance_decision_id === decision.id &&
    row.decided_by === approvedBy)) throw new ReviewDenied("durable_approval_required", 403);
}

export async function claimReviewedExecution(db: D1Like, tenantId: string, key: string, executionId: string) {
  // __lookup__ is the existing Hermes read protocol, never a dispatch claim.
  if (executionId === "__lookup__") return { claimed: false, execution_id: (await db.prepare(
    "SELECT execution_id FROM execution_idempotency WHERE tenant_id = ? AND idempotency_key = ?")
    .bind(tenantId, key).first<{ execution_id: string }>())?.execution_id ?? null };
  const { results } = await db.prepare("SELECT plan_json FROM execution_plans WHERE tenant_id = ? AND idempotency_key = ? LIMIT 2")
    .bind(tenantId, key).all<{ plan_json: string }>();
  if (!results || results.length !== 1) throw new ReviewDenied("execution_plan_ambiguous");
  const plan = JSON.parse(results[0].plan_json) as ExecutionPlan;
  if (plan.tenantId !== tenantId || plan.idempotencyKey !== key || !(await verifyPlanIntegrity(plan)))
    throw new ReviewDenied("plan_authority_mismatch");
  const result = await db.prepare(`INSERT INTO execution_idempotency (tenant_id, idempotency_key, execution_id, claimed_at)
    SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM governance_human_decisions h
      WHERE h.tenant_id = ? AND h.execution_plan_id = ? AND h.decision = 'reject')
    AND EXISTS (SELECT 1 FROM governance_decisions d WHERE d.tenant_id = ? AND d.execution_plan_id = ?
      AND d.plan_hash = ? AND d.workspace_id = ? AND d.actor_id = ?
      AND julianday(d.issued_at) <= julianday('now') AND julianday(d.expires_at) > julianday('now')
      AND (d.decision = 'allowed' OR (d.decision = 'approval_required' AND EXISTS
        (SELECT 1 FROM governance_human_decisions h WHERE h.tenant_id = d.tenant_id
          AND h.execution_plan_id = d.execution_plan_id AND h.governance_decision_id = d.id
          AND h.workspace_id = d.workspace_id AND h.plan_hash = d.plan_hash AND h.decision = 'approve'))))
    ON CONFLICT(tenant_id, idempotency_key) DO NOTHING`)
    .bind(tenantId, key, executionId, new Date().toISOString(), tenantId, plan.id,
      tenantId, plan.id, plan.planHash, plan.workspaceId, plan.actorId).run();
  if (!result.success || typeof result.meta?.changes !== "number") throw new Error("execution_claim_unavailable");
  const owner = await db.prepare("SELECT execution_id FROM execution_idempotency WHERE tenant_id = ? AND idempotency_key = ?")
    .bind(tenantId, key).first<{ execution_id: string }>();
  return { claimed: result.meta.changes === 1, execution_id: owner?.execution_id ?? null };
}
