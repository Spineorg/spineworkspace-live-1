import { executableDomainAccess } from "@spineworkspace/workbench-config";
/** Fresh authority over the immutable approved plan, immediately before dispatch. */
import {
  canApprove,
  isDecisionExpired,
  assertPlanDomainAuthority,
  capabilityPermissionsForRole,
  isHealthy,
  loadPersonalHubSpotGrant,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
  normalizeGovernanceRole,
  verifyPlanIntegrity,
  hashPolicySnapshot,
  type ActorContext,
  type CapabilityFabric,
  type D1Like,
  type ExecutionPlan,
  type GovernanceDecision,
  D1PolicySource,
  D1ResolutionBoundaryLookup,
} from "@spineworkspace/capability";

export class ExecutionPreflightDenied extends Error {}
const deny = (reason: string): never => {
  throw new ExecutionPreflightDenied(reason);
};

async function member(db: D1Like, plan: ExecutionPlan, actorId: string): Promise<ActorContext> {
  const row = await db
    .prepare(
      `SELECT role FROM tenant_users
    WHERE tenant_id = ? AND (principal_id = ? OR (id = ? AND COALESCE(principal_id, '') = ''))
      AND status = 'active'
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = tenant_users.tenant_id AND t.status = 'active')`
    )
    .bind(plan.tenantId, actorId, actorId)
    .first<{ role: string }>();
  if (!row?.role) return deny("active_membership_required");
  const workspace = await db.prepare("SELECT id FROM workspaces WHERE tenant_id = ? AND id = ?")
    .bind(plan.tenantId, plan.workspaceId).first<{ id: string }>();
  if (workspace?.id !== plan.workspaceId) return deny("workspace_authority_changed");
  const role = normalizeGovernanceRole(row.role);
  // The same role-derived capability grants as the human BFF; never accept
  // request-supplied roles or a saved proposal's permission snapshot.
  return {
    actorId,
    actorType: "human",
    tenantId: plan.tenantId,
    workspaceId: plan.workspaceId,
    roles: [role],
    permissions: capabilityPermissionsForRole(row.role),
  };
}

export async function assertFreshExecutionAuthority(input: {
  db: D1Like;
  connectionsDb: D1Like;
  fabric: CapabilityFabric;
  plan: ExecutionPlan;
  decision: GovernanceDecision;
  approvedBy?: string;
  assertWorkDomain?: (plan: ExecutionPlan) => Promise<void>;
}): Promise<void> {
  const { db, connectionsDb, fabric, plan, decision } = input;
  if (isDecisionExpired(decision, new Date())) return deny("decision_expired");
  if (
    !(await verifyPlanIntegrity(plan)) ||
    decision.planHash !== plan.planHash ||
    decision.executionPlanId !== plan.id
  )
    return deny("plan_authority_mismatch");
  // A policy-wide capability allowlist is not a principal-specific delegation.
  // Legacy plans must be prepared again with their immutable identity class.
  if (plan.actorType !== "human" || decision.decision === "bounded_delegation")
    return deny("verified_actor_delegation_required");
  const actor = await member(connectionsDb, plan, plan.actorId);
  if (plan.domainAuthority) {
    if (!input.assertWorkDomain) throw new Error("work_domain_owner_unavailable");
    await input.assertWorkDomain(plan);
  }
  await assertPlanDomainAuthority(connectionsDb, plan, input.approvedBy, executableDomainAccess);
  const policy = await new D1PolicySource(db).snapshotFor(plan.tenantId);
  if (
    policy.id !== decision.policySnapshotId ||
    !decision.policySnapshotHash ||
    decision.policySnapshotHash !== (await hashPolicySnapshot(policy))
  )
    return deny("policy_authority_changed");
  if (decision.decision === "approval_required") {
    if (!input.approvedBy) return deny("current_approver_required");
    if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL && input.approvedBy !== plan.actorId)
      return deny("personal_grant_owner_required");
    if (!canApprove(await member(connectionsDb, plan, input.approvedBy), policy))
      return deny("approver_authority_revoked");
  }
  if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL) {
    const grant = await loadPersonalHubSpotGrant(connectionsDb, actor, plan.connectionId);
    if (!grant?.allow_update || grant.company_id !== plan.normalizedInput.accountId) {
      return deny("company_grant_revoked_or_changed");
    }
  }
  const boundary = await new D1ResolutionBoundaryLookup(connectionsDb).boundaryFor({
    tenantId: plan.tenantId,
  });
  if (boundary.activationState?.resolutionPlane === "unavailable")
    throw new Error("binding_registry_unavailable");
  const current = await fabric.prepareAction({
    actor,
    intent: {
      capabilityId: plan.capabilityId,
      connectionId: plan.connectionId,
      input: plan.normalizedInput,
    },
    context: {
      correlationId: plan.correlationId,
      origin: "workbench",
      domainAuthority: plan.domainAuthority,
      workId: plan.workId,
      entityId: plan.entityId,
    },
    expectedEffects: plan.expectedEffects,
    evidenceContext: plan.evidenceContext,
    idempotencyKey: plan.idempotencyKey,
    boundary,
  });
  if (!isHealthy(current)) return deny("execution_binding_unavailable");
  const fresh = current.data;
  if (fresh.binding.kind === "operational_connection") {
    const consent = await connectionsDb
      .prepare(
        "SELECT authorization_status FROM tenant_connections WHERE tenant_id = ? AND workspace_id = ? AND id = ?"
      )
      .bind(plan.tenantId, plan.workspaceId, plan.connectionId)
      .first<{ authorization_status: string }>();
    if (consent?.authorization_status !== "active") return deny("connection_consent_revoked");
  }
  // Re-resolution may veto this plan but may never substitute another route.
  if (
    (plan.domainAuthority && fresh.resolved.toolCapability.provider !== plan.domainAuthority.target.provider) ||
    fresh.plan.connectionId !== plan.connectionId ||
    fresh.plan.toolCapabilityId !== plan.toolCapabilityId ||
    fresh.plan.route !== plan.route ||
    fresh.plan.riskClass !== plan.riskClass ||
    fresh.plan.reversibility !== plan.reversibility ||
    JSON.stringify(fresh.plan.expectedEffects) !== JSON.stringify(plan.expectedEffects)
  )
    return deny("approved_route_changed");
  if (
    fresh.decision.decision !== decision.decision ||
    fresh.decision.policySnapshotId !== decision.policySnapshotId ||
    fresh.decision.policySnapshotHash !== decision.policySnapshotHash
  )
    return deny("execution_policy_changed");
  // Binding/policy resolution crosses async owner boundaries. Do not carry an
  // earlier active tenant, membership, workspace or approver into dispatch.
  const finalActor = await member(connectionsDb, plan, plan.actorId);
  if (plan.domainAuthority) {
    if (!input.assertWorkDomain) throw new Error("work_domain_owner_unavailable");
    await input.assertWorkDomain(plan);
  }
  await assertPlanDomainAuthority(connectionsDb, plan, input.approvedBy, executableDomainAccess);
  if (JSON.stringify(finalActor.roles) !== JSON.stringify(actor.roles) ||
      JSON.stringify(finalActor.permissions) !== JSON.stringify(actor.permissions))
    return deny("actor_authority_changed");
  if (decision.decision === "approval_required" &&
      !canApprove(await member(connectionsDb, plan, input.approvedBy!), policy))
    return deny("approver_authority_revoked");
  if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL) {
    // Read after awaited policy/binding resolution. A formerly active Work may
    // have completed or moved since the browser review and token issuance.
    const work = plan.workId && await connectionsDb.prepare(`SELECT e.entity_spine_id
      FROM entity_spine e JOIN spine_entities w
        ON w.id = e.entity_spine_id AND w.tenant_id = e.tenant_id AND w.entity_type = 'work'
      WHERE e.entity_spine_id = ? AND e.tenant_id = ? AND e.primary_workspace_id = ? AND e.owner_user_id = ?
        AND e.canonical_type = 'work' AND e.deleted_at IS NULL AND e.lifecycle_state = 'active' AND w.status = 'active'
        AND json_extract(CASE WHEN json_valid(w.metadata) THEN w.metadata ELSE '{}' END, '$.owner_user_id') = e.owner_user_id
        AND json_extract(CASE WHEN json_valid(w.metadata) THEN w.metadata ELSE '{}' END, '$.workspaceId') = e.primary_workspace_id`)
      .bind(plan.workId, plan.tenantId, plan.workspaceId, plan.actorId).first();
    if (!work) return deny("work_authority_changed");
  }
  if (isDecisionExpired(decision, new Date())) return deny("decision_expired");
}
