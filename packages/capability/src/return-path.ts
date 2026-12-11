/**
 * Return-path wiring — the closed loop from provider outcome back to canonical
 * truth and projection refresh (GATE-10 / GATE-11).
 *
 * This module wires the EXISTING contracts (`reconciliation.ts`,
 * `promotion.ts`) into the ingestion path. It introduces no new context
 * objects: an OutcomeEvent is a provider acknowledgement plus independently
 * observed effects; a SyncMutation is the reconciliation fed back through
 * Loader re-ingestion; a PromotionDecision is the envelope's derived outcome.
 *
 * Canonical law: transport success (provider ACK / HTTP 2xx) is dispatch
 * evidence only. Completion is established solely by reconciliation, and
 * canonical writes happen only through the governed promotion path. The
 * outcome resolves to exactly one of PROMOTE / HOLD / REJECT / NO_OP.
 */
import {
  buildPromotionEnvelope,
  projectionInvalidationKeys,
  type ExecutionPlan,
  type GovernanceDecision,
  type PromotionEnvelope,
  type ReconciliationResult,
} from "./index";

/** The provider acknowledgement plus what was independently observed. */
export interface OutcomeEvent {
  readonly executionId: string;
  /** Idempotency key for re-ingestion — redeliveries collapse onto one record. */
  readonly correlationId: string;
  /** Provider ACK / HTTP response. Dispatch evidence only, never completion. */
  readonly providerAck?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

/** The reconciliation fed back through Loader re-ingestion. */
export interface SyncMutation {
  readonly correlationId: string;
  readonly observedEffects: ReadonlyArray<unknown>;
}

/** Exactly one canonical outcome per reconciled execution. */
export type PromotionOutcome = "PROMOTE" | "HOLD" | "REJECT" | "NO_OP";

export interface ReturnPathResult {
  readonly envelope: PromotionEnvelope;
  readonly outcome: PromotionOutcome;
  /** Keys whose projections must rehydrate from Spine after this outcome. */
  readonly projectionInvalidationKeys: readonly string[];
  /** The workbench-facing state — honest about what is and is not verified. */
  readonly workbenchState: "completed" | "verification_pending" | "reconciliation_required";
}

/**
 * Map a reconciled outcome to exactly one canonical promotion decision.
 *
 *   reconciled | promoted  → PROMOTE
 *   partially_reconciled   → HOLD   (record evidence, do not promote)
 *   reconciliation_failed  → REJECT (preserve failure, no canonical write)
 *   no observed effect + no-op intent → NO_OP
 *
 * `promotable` is derived from the reconciliation state via the existing
 * contract — a caller cannot assert its way into a canonical write.
 */
export function resolvePromotionOutcome(reconciliation: ReconciliationResult): PromotionOutcome {
  if (reconciliation.state === "reconciled" || reconciliation.state === "promoted") {
    return "PROMOTE";
  }
  if (reconciliation.state === "partially_reconciled") return "HOLD";
  if (reconciliation.state === "reconciliation_failed") return "REJECT";
  // dispatched / provider_acknowledged / reconciling: nothing verified yet.
  // With no observed effect there is nothing to promote, hold, or reject.
  if (reconciliation.matches.length === 0 && reconciliation.unexpectedEffects.length === 0) {
    return "NO_OP";
  }
  return "HOLD";
}

/**
 * Ingest one outcome through the closed loop. Pure with respect to the
 * contracts: the caller performs the promotion write (services/pipeline →
 * services/spine canonical-store) and the projection invalidation, using the
 * envelope and keys returned here.
 */
export function ingestOutcome(
  evt: OutcomeEvent,
  plan: ExecutionPlan,
  decision: GovernanceDecision,
  reconciliation: ReconciliationResult,
  now: Date = new Date()
): ReturnPathResult {
  // GATE-11: verification is mandatory. A provider ACK alone never advances
  // past verification_pending — the caller must have observed real effects
  // before handing us a reconciled result.
  const envelope = buildPromotionEnvelope({
    plan,
    decision,
    reconciliation,
    executionId: evt.executionId,
    now,
  });

  const outcome = resolvePromotionOutcome(reconciliation);

  // Honest workbench state — completion only when the envelope says promotable.
  const workbenchState: ReturnPathResult["workbenchState"] = envelope.promotable
    ? "completed"
    : reconciliation.state === "reconciliation_failed"
      ? "reconciliation_required"
      : "verification_pending";

  return {
    envelope,
    outcome,
    projectionInvalidationKeys: projectionInvalidationKeys(envelope),
    workbenchState,
  };
}

/** The sync mutation to re-ingest through Loader → Normalizer → promotion. */
export function toSyncMutation(
  evt: OutcomeEvent,
  reconciliation: ReconciliationResult
): SyncMutation {
  return Object.freeze({
    correlationId: evt.correlationId,
    observedEffects: Object.freeze([
      ...reconciliation.matches,
      ...reconciliation.unexpectedEffects,
    ]),
  });
}
