/**
 * Outcome promotion.
 *
 * Promotion Law: canonical Spine mutation happens through the Pipeline
 * promotion path. Hermes never writes canonical truth; it emits a promotion
 * envelope that the Pipeline normalizes and promotes.
 */

import type { ExecutionPlan } from "./execution-plan";
import type { GovernanceDecision } from "./governance";
import type { ReconciliationResult } from "./reconciliation";
import { isPresentableAsComplete } from "./reconciliation";

/** Every identifier needed to reconstruct a continuity chain from one record. */
export interface ContinuityChain {
  readonly correlationId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  readonly workId?: string;
  readonly entityId?: string;
  readonly capabilityId: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;
  readonly executionPlanId: string;
  readonly governanceDecisionId: string;
  readonly executionId: string;
  readonly reconciliationId: string;
}

export interface PromotionEnvelope {
  readonly id: string;
  readonly kind: "execution_outcome";
  readonly chain: ContinuityChain;
  readonly planHash: string;
  readonly approvedBy?: string;
  readonly observedEffects: ReconciliationResult["matches"];
  readonly reconciliationState: ReconciliationResult["state"];
  readonly promotable: boolean;
  readonly createdAt: string;
}

export interface BuildPromotionInput {
  readonly plan: ExecutionPlan;
  readonly decision: GovernanceDecision;
  readonly reconciliation: ReconciliationResult;
  readonly executionId: string;
  readonly approvedBy?: string;
  readonly workId?: string;
  readonly entityId?: string;
  readonly envelopeId?: string;
  readonly now?: Date;
}

/**
 * Build the envelope the Pipeline consumes. `promotable` is false unless the
 * execution actually reconciled — a partially reconciled or failed execution is
 * recorded as evidence but never promoted as canonical truth.
 */
export function buildPromotionEnvelope(input: BuildPromotionInput): PromotionEnvelope {
  const now = input.now ?? new Date();
  return Object.freeze({
    id: input.envelopeId ?? `prm_${crypto.randomUUID()}`,
    kind: "execution_outcome",
    chain: Object.freeze({
      correlationId: input.plan.correlationId,
      tenantId: input.plan.tenantId,
      workspaceId: input.plan.workspaceId,
      actorId: input.plan.actorId,
      workId: input.workId,
      entityId: input.entityId,
      capabilityId: input.plan.capabilityId,
      toolCapabilityId: input.plan.toolCapabilityId,
      connectionId: input.plan.connectionId,
      executionPlanId: input.plan.id,
      governanceDecisionId: input.decision.id,
      executionId: input.executionId,
      reconciliationId: input.reconciliation.id,
    }),
    planHash: input.plan.planHash,
    approvedBy: input.approvedBy,
    observedEffects: input.reconciliation.matches,
    reconciliationState: input.reconciliation.state,
    promotable: isPresentableAsComplete(input.reconciliation.state),
    createdAt: now.toISOString(),
  });
}

/** Projection keys invalidated by a promoted outcome. */
export function projectionInvalidationKeys(envelope: PromotionEnvelope): readonly string[] {
  const keys = new Set<string>();
  const { chain } = envelope;
  keys.add(`projection:${chain.tenantId}:${chain.workspaceId}`);
  if (chain.workId) keys.add(`projection:${chain.tenantId}:work:${chain.workId}`);
  if (chain.entityId) keys.add(`projection:${chain.tenantId}:entity:${chain.entityId}`);
  keys.add(`projection:${chain.tenantId}:capability:${chain.capabilityId}`);
  return [...keys].sort();
}
