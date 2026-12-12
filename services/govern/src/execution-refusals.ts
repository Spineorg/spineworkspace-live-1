import { z } from "zod";
import { canonicalize, D1AuthorityStore, verifyPlanIntegrity, type D1Like, type ExecutionPlan, type GovernanceDecision, type ExecutionRefusal } from "@spineworkspace/capability";
import { ReviewDenied } from "./human-decisions";
const identifier = z.string().min(1).max(240);
export const ExecutionRefusalSchema = z.object({
  id: identifier, tenantId: identifier, workspaceId: identifier, executionId: identifier, executionPlanId: identifier,
  governanceDecisionId: identifier, planHash: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.enum(["execution_authority_revoked", "execution_authority_unavailable", "decision_expired", "approval_token_rejected", "tool_capability_mismatch"]),
  refusedAt: z.string().datetime(), providerDispatched: z.literal(false), requiresNewPlan: z.literal(true),
}).strict();

export async function readExecutionRefusal(db: D1Like, plan: ExecutionPlan, decision: GovernanceDecision,
  claim: { execution_id: string; claimed_at: string }): Promise<ExecutionRefusal | null> {
  const row = await db.prepare("SELECT result_json FROM execution_refusals WHERE tenant_id=? AND execution_id=?")
    .bind(plan.tenantId, claim.execution_id).first<{ result_json: string }>();
  if (!row) return null;
  const result = ExecutionRefusalSchema.parse(JSON.parse(row.result_json));
  validate(result, plan, decision, claim);
  return result;
}
function validate(result: ExecutionRefusal, plan: ExecutionPlan, decision: GovernanceDecision,
  claim: { execution_id: string; claimed_at: string }) {
  if (result.id !== `ref_${claim.execution_id}` || result.executionId !== claim.execution_id || result.tenantId !== plan.tenantId ||
    result.workspaceId !== plan.workspaceId || result.executionPlanId !== plan.id || result.planHash !== plan.planHash ||
    result.governanceDecisionId !== decision.id || decision.executionPlanId !== plan.id || decision.planHash !== plan.planHash ||
    decision.tenantId !== plan.tenantId || decision.workspaceId !== plan.workspaceId ||
    !Number.isFinite(Date.parse(claim.claimed_at)) || Date.parse(result.refusedAt) < Date.parse(claim.claimed_at) ||
    Date.parse(result.refusedAt) > Date.now() + 60_000) throw new ReviewDenied("refusal_authority_mismatch");
}
export async function recordExecutionRefusal(db: D1Like, result: ExecutionRefusal) {
  const store = new D1AuthorityStore(db);
  const plan = await store.getExecutionPlan(result.tenantId, result.executionPlanId);
  const decision = await store.getGovernanceDecision(result.tenantId, result.governanceDecisionId);
  if (!plan || !decision || !(await verifyPlanIntegrity(plan))) throw new ReviewDenied("refusal_authority_mismatch");
  const claim = await db.prepare("SELECT execution_id, claimed_at FROM execution_idempotency WHERE tenant_id=? AND idempotency_key=?")
    .bind(plan.tenantId, plan.idempotencyKey).first<{ execution_id: string; claimed_at: string }>();
  if (!claim) throw new ReviewDenied("execution_claim_mismatch");
  validate(result, plan, decision, claim);
  await db.prepare(`INSERT INTO execution_refusals(id,tenant_id,workspace_id,execution_plan_id,execution_id,result_json,refused_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,execution_id) DO NOTHING`)
    .bind(result.id,result.tenantId,result.workspaceId,result.executionPlanId,result.executionId,canonicalize(result),result.refusedAt).run();
  const saved = await readExecutionRefusal(db, plan, decision, claim);
  if (!saved) throw new Error("refusal_persistence_unavailable");
  if (canonicalize(saved) !== canonicalize(result)) throw new ReviewDenied("refusal_id_conflict");
  return saved;
}

/** Independent owner GET; revalidates the same immutable plan, decision and claim. */
export async function getExecutionRefusal(db: D1Like, tenantId: string, executionId: string) {
  const row = await db.prepare("SELECT result_json FROM execution_refusals WHERE tenant_id=? AND execution_id=?")
    .bind(tenantId, executionId).first<{result_json: string}>();
  if (!row) return null;
  const value = ExecutionRefusalSchema.parse(JSON.parse(row.result_json));
  const store = new D1AuthorityStore(db);
  const plan = await store.getExecutionPlan(tenantId, value.executionPlanId);
  const decision = await store.getGovernanceDecision(tenantId, value.governanceDecisionId);
  if (!plan || !decision || !(await verifyPlanIntegrity(plan))) throw new ReviewDenied("refusal_authority_mismatch");
  const claim = await db.prepare("SELECT execution_id, claimed_at FROM execution_idempotency WHERE tenant_id=? AND idempotency_key=?")
    .bind(tenantId, plan.idempotencyKey).first<{execution_id: string; claimed_at: string}>();
  if (!claim || claim.execution_id !== executionId) throw new ReviewDenied("execution_claim_mismatch");
  return readExecutionRefusal(db, plan, decision, claim);
}
