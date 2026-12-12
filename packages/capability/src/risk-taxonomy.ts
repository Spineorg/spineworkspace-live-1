/**
 * Risk taxonomy reconciliation (09 §4).
 *
 * The fabric carries TWO risk vocabularies that must be reconciled by an
 * explicit mapping rather than duplicated or silently merged:
 *
 *   - {@link RiskClass} = `read | low | medium | high | critical` — the
 *     load-bearing SEVERITY-MAGNITUDE taxonomy. It drives resolution ordering
 *     (`RISK_ORDER` in `registry.ts`) and governance thresholds. It is FROZEN:
 *     its values and `RISK_CLASSES` ordering must not change.
 *
 *   - {@link FederatedRiskClass} = `read | draft | internal_write | external_write`
 *     — the 09 §4 WRITE-BLAST-RADIUS taxonomy used at the federation boundary to
 *     express "draft vs internal write vs external write" (the distinction
 *     §5 step 4 default-deny and §8 rule 5 key on).
 *
 * The two share only `read` verbatim; the others do not map one-to-one, so the
 * reconciliation is intentionally asymmetric and one direction is lossy.
 */

import type { FederatedRiskClass, RiskClass } from "./contracts";

/**
 * FederatedRiskClass → RiskClass. TOTAL and NON-LOSSY in this direction: every
 * federated class has a single well-defined severity-magnitude image.
 *
 *   read           → read      (a pure read carries no write blast radius)
 *   draft          → low       (staged/unsent change, easily discarded)
 *   internal_write → medium    (a committed write inside our own boundary)
 *   external_write → high      (a committed write that leaves our boundary)
 *
 * `critical` is intentionally NOT a target: it is reserved on the severity axis
 * for magnitude beyond what the write-blast-radius axis expresses, so mapping
 * never manufactures a `critical` from a federated class.
 */
const FEDERATED_TO_RISK: Readonly<Record<FederatedRiskClass, RiskClass>> = {
  read: "read",
  draft: "low",
  internal_write: "medium",
  external_write: "high",
};

/**
 * RiskClass → FederatedRiskClass. TOTAL but LOSSY: the severity axis has five
 * members and the federated axis four, and `critical` has no distinct federated
 * meaning, so `high` and `critical` both collapse to `external_write`. Treat
 * this direction as a best-effort classification, not a bijection.
 *
 *   read     → read
 *   low      → draft
 *   medium   → internal_write
 *   high     → external_write
 *   critical → external_write   (LOSSY: high and critical are not distinguished)
 */
const RISK_TO_FEDERATED: Readonly<Record<RiskClass, FederatedRiskClass>> = {
  read: "read",
  low: "draft",
  medium: "internal_write",
  high: "external_write",
  critical: "external_write",
};

/** Map a federated (write-blast-radius) class to the severity-magnitude class. */
export function federatedToRiskClass(federated: FederatedRiskClass): RiskClass {
  return FEDERATED_TO_RISK[federated];
}

/**
 * Map a severity-magnitude class to the federated class. LOSSY: `high` and
 * `critical` both map to `external_write` — see {@link RISK_TO_FEDERATED}.
 */
export function riskClassToFederated(risk: RiskClass): FederatedRiskClass {
  return RISK_TO_FEDERATED[risk];
}

/** The federated classes that denote a write (anything other than `read`). */
export function isFederatedWriteClass(federated: FederatedRiskClass): boolean {
  return federated !== "read";
}

/**
 * Whether a severity-magnitude class denotes a write for default-deny purposes:
 * anything above `read`. `read` is the only non-write severity class.
 */
export function isWriteRiskClass(risk: RiskClass): boolean {
  return risk !== "read";
}
