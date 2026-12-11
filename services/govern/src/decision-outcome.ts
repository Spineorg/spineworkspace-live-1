import { readExecutionRefusal } from "./execution-refusals";
import { z } from "zod";
import { canonicalize, compareEffects, D1AuthorityStore, verifyPlanIntegrity, type D1Like, type ExecutionPlan, type GovernanceDecision,
  type ReconciliationResult } from "@spineworkspace/capability";
import { ReviewDenied, type HumanDecision } from "./human-decisions";

const identifier = z.string().min(1).max(240);
const effect = z.object({ kind: identifier, operation: z.enum(["create", "update", "delete", "send", "transition", "read"]),
  targetType: identifier, targetId: identifier.optional(), description: z.string().min(1).max(2_000),
  assertions: z.record(z.string(), z.unknown()).optional() });
const observed = effect.omit({ description: true, assertions: true }).extend({
  observedAt: z.string().datetime(), source: z.enum(["provider_read_back", "provider_event", "provider_response"]),
  attributes: z.record(z.string(), z.unknown()).optional(),
});
export const DurableReconciliationSchema = z.object({
  id: identifier, executionId: identifier, executionPlanId: identifier, tenantId: identifier, workspaceId: identifier,
  state: z.enum(["dispatched", "provider_acknowledged", "reconciling", "reconciled", "partially_reconciled", "reconciliation_failed", "promoted"]),
  reconciledAt: z.string().datetime(),
  matches: z.array(z.object({ expected: effect, observed: observed.optional(), matched: z.boolean(),
    mismatchReasons: z.array(z.string().max(1_000)).max(50) })).max(25),
  unexpectedEffects: z.array(observed).max(100),
  error: z.object({ code: identifier, message: z.string().max(4_000), retryable: z.boolean(), detail: z.record(z.string(), z.unknown()).optional() }).optional(),
}).strict();

function receiptSummary(plan: ExecutionPlan, receipt: ReconciliationResult, claimedAt: string) {
  const claimTime = Date.parse(claimedAt);
  const receiptTime = Date.parse(receipt.reconciledAt);
  if (receipt.tenantId !== plan.tenantId || receipt.workspaceId !== plan.workspaceId || receipt.executionPlanId !== plan.id ||
    canonicalize(receipt.matches.map((match) => match.expected)) !== canonicalize(plan.expectedEffects) ||
    !Number.isFinite(claimTime) || !Number.isFinite(receiptTime) || receiptTime < claimTime || receiptTime > Date.now() + 60_000)
    throw new ReviewDenied("receipt_authority_mismatch");
  const observedEffects = [...receipt.matches.flatMap((match) => match.observed ? [match.observed] : []), ...receipt.unexpectedEffects];
  const comparison = compareEffects({ expectedEffects: plan.expectedEffects, observedEffects, providerError: receipt.error });
  if (canonicalize(comparison.matches) !== canonicalize(receipt.matches)) throw new ReviewDenied("receipt_comparison_mismatch");
  const terminal = ["reconciled", "partially_reconciled", "reconciliation_failed", "promoted"].includes(receipt.state);
  if (terminal && (receipt.state === "promoted" ? "reconciled" : receipt.state) !== comparison.state)
    throw new ReviewDenied("receipt_comparison_mismatch");
  const matched = comparison.matches.filter((match) => match.matched);
  const independent = matched.filter((match) => match.observed &&
    (match.observed.source === "provider_read_back" || match.observed.source === "provider_event") &&
    Date.parse(match.observed.observedAt) >= claimTime && Date.parse(match.observed.observedAt) <= receiptTime);
  const verified = (receipt.state === "reconciled" || receipt.state === "promoted") && comparison.state === "reconciled" &&
    independent.length === plan.expectedEffects.length && plan.expectedEffects.length > 0;
  return { id: receipt.id, state: receipt.state, reconciled_at: receipt.reconciledAt,
    expected_effect_count: plan.expectedEffects.length, matched_effect_count: matched.length,
    independent_readback_count: independent.length, verified };
}

export async function recordDurableReconciliation(db: D1Like, result: ReconciliationResult) {
  const store = new D1AuthorityStore(db);
  const plan = await store.getExecutionPlan(result.tenantId, result.executionPlanId);
  if (!plan) throw new ReviewDenied("execution_plan_not_found", 404);
  if (!(await verifyPlanIntegrity(plan))) throw new ReviewDenied("plan_authority_mismatch");
  const claim = await db.prepare("SELECT execution_id, claimed_at FROM execution_idempotency WHERE tenant_id = ? AND idempotency_key = ?")
    .bind(plan.tenantId, plan.idempotencyKey).first<{ execution_id: string; claimed_at: string }>();
  if (!claim || claim.execution_id !== result.executionId) throw new ReviewDenied("execution_claim_mismatch");
  const summary = receiptSummary(plan, result, claim.claimed_at);
  // A response or stale observation is evidence of acknowledgement, not verified
  // completion. Persist that distinction so older state-only readers are safe too.
  const normalized: ReconciliationResult = !summary.verified && (result.state === "reconciled" || result.state === "promoted")
    ? { ...result, state: "provider_acknowledged" } : result;
  await store.putReconciliation(normalized);
  const stored = await db.prepare("SELECT result_json FROM execution_reconciliations WHERE tenant_id = ? AND id = ?")
    .bind(result.tenantId, result.id).first<{ result_json: string }>();
  if (!stored) throw new Error("receipt_write_unavailable");
  if (canonicalize(JSON.parse(stored.result_json)) !== canonicalize(normalized)) throw new ReviewDenied("receipt_id_conflict");
  return { independently_verified: summary.verified, state: normalized.state };
}

export async function readDecisionOutcome(db: D1Like, plan: ExecutionPlan, decision: GovernanceDecision) {
  const { results } = await db.prepare(`SELECT * FROM governance_human_decisions
    WHERE tenant_id = ? AND execution_plan_id = ? ORDER BY CASE decision WHEN 'approve' THEN 0 ELSE 1 END, decided_at, id`)
    .bind(plan.tenantId, plan.id).all<HumanDecision>();
  if (!results || results.some((row) => row.workspace_id !== plan.workspaceId || row.plan_hash !== plan.planHash || row.governance_decision_id !== decision.id))
    throw new Error("review_history_unavailable");
  const history = results.map((row) => ({ id: row.id, decision: row.decision, decided_by: row.decided_by,
    decided_at: row.decided_at, reason: row.reason }));
  const latest = history.at(-1) ?? null;
  const claim = await db.prepare("SELECT execution_id, claimed_at FROM execution_idempotency WHERE tenant_id = ? AND idempotency_key = ?")
    .bind(plan.tenantId, plan.idempotencyKey).first<{ execution_id: string; claimed_at: string }>();
  let receipt = null;
  let refusal = null;
  if (claim) {
    refusal = await readExecutionRefusal(db, plan, decision, claim);
    if (latest?.decision === "reject") throw new Error("review_execution_conflict");
    const row = await db.prepare(`SELECT result_json FROM execution_reconciliations
      WHERE tenant_id = ? AND workspace_id = ? AND execution_plan_id = ? AND execution_id = ?
      ORDER BY reconciled_at DESC, id DESC LIMIT 1`)
      .bind(plan.tenantId, plan.workspaceId, plan.id, claim.execution_id).first<{ result_json: string }>();
    if (row) {
      if (refusal) throw new Error("execution_outcome_conflict");
      const result = DurableReconciliationSchema.parse(JSON.parse(row.result_json));
      if (result.executionId !== claim.execution_id) throw new Error("receipt_execution_mismatch");
      receipt = receiptSummary(plan, result, claim.claimed_at);
    }
  }
  return { scope: { tenantId: plan.tenantId, workspaceId: plan.workspaceId }, execution_plan_id: plan.id,
    governance_decision_id: decision.id, plan_hash: plan.planHash, ...(plan.workId ? { work_id: plan.workId } : {}),
    decision: latest, history, execution: claim ? { id: claim.execution_id, claimed_at: claim.claimed_at, receipt, ...(refusal ? { refusal } : {}) } : null,
    complete: receipt?.verified === true };
}
