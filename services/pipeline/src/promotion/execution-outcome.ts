/**
 * Execution outcome promotion.
 *
 * Promotion Law: canonical Spine mutation happens here, on the Pipeline path,
 * not in Hermes and not in the Workbench. Hermes hands over a promotion
 * envelope describing a reconciled provider outcome; the Pipeline normalizes it
 * and promotes it, then invalidates the projections the outcome affected.
 *
 * An envelope that did not reconcile is recorded as evidence and refused for
 * promotion — a dispatched-but-unverified action never becomes canonical truth.
 */

export interface PromotionEnvelopeInput {
  id?: string;
  kind?: string;
  planHash?: string;
  approvedBy?: string;
  reconciliationState?: string;
  promotable?: boolean;
  createdAt?: string;
  observedEffects?: unknown[];
  chain?: {
    correlationId?: string;
    tenantId?: string;
    workspaceId?: string;
    actorId?: string;
    workId?: string;
    entityId?: string;
    capabilityId?: string;
    toolCapabilityId?: string;
    connectionId?: string;
    executionPlanId?: string;
    governanceDecisionId?: string;
    executionId?: string;
    reconciliationId?: string;
  };
}

export interface PromotionEnv {
  PIPELINE_QUEUE?: Queue;
  CACHE?: KVNamespace;
}

export type PromotionOutcome =
  | { status: "queued"; promotionId: string; invalidated: string[] }
  | { status: "refused"; reason: string; detail?: Record<string, unknown> };

const REQUIRED_CHAIN_KEYS = [
  "correlationId",
  "tenantId",
  "workspaceId",
  "actorId",
  "capabilityId",
  "toolCapabilityId",
  "connectionId",
  "executionPlanId",
  "governanceDecisionId",
  "executionId",
  "reconciliationId",
] as const;

/**
 * Promote a reconciled execution outcome.
 *
 * The full continuity chain is required: an outcome that cannot be traced back
 * to the plan, the decision and the connection that produced it is not
 * promotable evidence, whatever it claims about itself.
 */
export async function promoteExecutionOutcome(
  envelope: PromotionEnvelopeInput,
  invalidationKeys: readonly string[],
  env: PromotionEnv
): Promise<PromotionOutcome> {
  const chain = envelope.chain ?? {};

  const missing = REQUIRED_CHAIN_KEYS.filter((key) => !chain[key]);
  if (missing.length > 0) {
    return { status: "refused", reason: "incomplete_evidence_chain", detail: { missing } };
  }
  if (!envelope.planHash) {
    return { status: "refused", reason: "missing_plan_hash" };
  }
  if (envelope.promotable !== true) {
    return {
      status: "refused",
      reason: "not_reconciled",
      detail: { reconciliation_state: envelope.reconciliationState ?? "unknown" },
    };
  }
  if (!env.PIPELINE_QUEUE) {
    return { status: "refused", reason: "pipeline_queue_unavailable" };
  }

  const promotionId = envelope.id ?? `prm_${crypto.randomUUID()}`;

  await env.PIPELINE_QUEUE.send({
    stage: "normalize",
    tenant_id: chain.tenantId,
    source: "hermes",
    source_type: "execution_outcome",
    payload: {
      promotion_id: promotionId,
      plan_hash: envelope.planHash,
      approved_by: envelope.approvedBy,
      reconciliation_state: envelope.reconciliationState,
      observed_effects: envelope.observedEffects ?? [],
      chain,
    },
    metadata: {
      trace_id: chain.correlationId,
      attempt: 0,
      received_at: new Date().toISOString(),
    },
  });

  const invalidated = await invalidateProjections(invalidationKeys, env);

  return { status: "queued", promotionId, invalidated };
}

/**
 * Projection invalidation. Deleting the cached projection is what makes the
 * Workbench re-compose from the Adaptive Spine on the next read.
 */
async function invalidateProjections(
  keys: readonly string[],
  env: PromotionEnv
): Promise<string[]> {
  if (!env.CACHE || keys.length === 0) return [];

  const invalidated: string[] = [];
  for (const key of keys) {
    try {
      await env.CACHE.delete(key);
      invalidated.push(key);
    } catch {
      // A key we could not clear is reported as not invalidated, so a caller
      // can see that a stale projection may survive rather than assuming not.
    }
  }
  return invalidated;
}
