/**
 * AI-Continuity Grounding Contract (G-10, half two — "the decision that matters")
 *
 * Canon §1A asks not merely *where AI continuity is stored*, but *how AI
 * maintains independent continuity while remaining grounded in, and
 * accountable to, the authoritative Business Context Spine*. Storage is an
 * implementation of grounding, not a substitute for it: a persisted AI memory
 * that has drifted from the Spine is "an AI with a good memory of things the
 * organization no longer believes".
 *
 * This module is the ADDITIVE grounding contract. It lets a continuity item
 * bind itself to the business context it was formed against (objective / goal
 * chain + KPI refs + a context snapshot + a formed-against timestamp), and
 * carries an honest-degradation `GroundingState` that REUSES the exact
 * vocabulary of `BusinessContextAlignment` / `FreshnessSummary` in
 * `@spineworkspace/context-contracts` (freshness, chainComplete, uncertainty).
 *
 * The staleness/invalidation logic here is a PURE function: no I/O, no store,
 * no clock. Given what a continuity item was formed against and the CURRENT
 * business context identity, it decides whether the item is now STALE (the
 * context moved) — so callers can mark it and refuse to treat it as fresh.
 *
 * FROZEN INVARIANT: AI continuity is a SEPARATE plane from canonical org truth.
 * Grounding binds a continuity item TO business context; it never merges the
 * item INTO canonical org truth. Every field here is OPTIONAL / additive.
 */

/**
 * Freshness vocabulary, mirroring `FreshnessSource.status` /
 * `BusinessKpiAlignment` freshness in `@spineworkspace/context-contracts`.
 * `unknown` is included so a continuity item whose grounding was never assessed
 * can say so honestly rather than defaulting to `live`.
 */
export type GroundingFreshness = "live" | "recent" | "stale" | "historical" | "unknown";

/**
 * What a continuity item was formed against in the Business Context Spine.
 *
 * Mirrors the identity fields of `BusinessContextAlignment` (objectiveId,
 * goalId, KPIs) plus the snapshot/version markers needed to detect movement.
 * All fields optional/additive: an item formed before the chain reached the
 * surface can bind against entity identity alone and stay honest via
 * `chainComplete: false` in its `GroundingState`.
 */
export interface BusinessContextRef {
  /** The objective the item was formed against, if known. */
  readonly objectiveId?: string;
  /** The goal beneath that objective, if known. */
  readonly goalId?: string;
  /** Canonical KPI references the item was formed against. */
  readonly kpiRefs?: string[];
  /**
   * Identifier of the business-context snapshot the item was formed against.
   * When the current context reports a different snapshot id, the binding is
   * stale. Analogous to a `contextId` on `ActiveContextBundle`.
   */
  readonly contextSnapshotId?: string;
  /**
   * Optional monotonic version/marker of the business context at formation
   * time. If the current context's marker is greater, the context has moved.
   */
  readonly contextVersion?: number;
  /** ISO-8601 timestamp of when the item was formed against this context. */
  readonly formedAgainstAt: string;
}

/**
 * The current identity of a piece of business context, used to test whether a
 * continuity item's `BusinessContextRef` still holds. This is IDENTITY, not the
 * full bundle — the pure invalidation function needs only enough to detect
 * movement of the objective/goal chain, KPI set, or snapshot/version.
 */
export interface CurrentBusinessContext {
  readonly objectiveId?: string;
  readonly goalId?: string;
  readonly kpiRefs?: string[];
  readonly contextSnapshotId?: string;
  readonly contextVersion?: number;
  /**
   * True when the full Mission → Objectives → Goals → KPIs chain is populated
   * for the current context (mirrors `BusinessContextAlignment.chainComplete`).
   * Defaults to the same honesty: unset is treated as `false`.
   */
  readonly chainComplete?: boolean;
  /**
   * How fresh the current business context itself is. When provided, it caps
   * the freshness the grounding state can honestly claim.
   */
  readonly freshness?: GroundingFreshness;
}

/**
 * Honest-degradation grounding state carried by a continuity item. Reuses the
 * `freshness` / `chainComplete` / `uncertainty` vocabulary rather than
 * inventing a parallel one, so a consumer that already understands
 * `BusinessContextAlignment` understands this too.
 */
export interface GroundingState {
  /** How fresh the item's grounding is relative to current business context. */
  readonly freshness: GroundingFreshness;
  /** False until the full objective→goal→KPI chain it binds against is populated. */
  readonly chainComplete: boolean;
  /** True when the referenced business context has moved (item is out of date). */
  readonly stale: boolean;
  /** Human-readable markers explaining WHY it is degraded/stale (never silence). */
  readonly uncertainty?: string[];
}

/**
 * Result of assessing a continuity item's grounding against current context.
 * `state` is the honest `GroundingState`; `reasons` enumerates every detected
 * movement so callers can log/emit them (e.g. into a Fortress trace summary).
 */
export interface GroundingAssessment {
  readonly state: GroundingState;
  /** Machine-readable list of the reasons the item is stale (empty if fresh). */
  readonly reasons: GroundingStaleReason[];
}

/** Discrete reasons a continuity item's grounding can go stale. */
export type GroundingStaleReason =
  | "objective_changed"
  | "goal_changed"
  | "kpi_set_changed"
  | "snapshot_changed"
  | "context_version_advanced";

function arraysEqualAsSets(a?: readonly string[], b?: readonly string[]): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  const set = new Set(left);
  for (const v of right) {
    if (!set.has(v)) return false;
  }
  return true;
}

/**
 * Pure staleness/invalidation logic. No I/O.
 *
 * Given the business context a continuity item was formed against (`ref`) and
 * the CURRENT business context identity (`current`), decide whether the item is
 * now stale (the context moved) and return an honest `GroundingState`.
 *
 * Movement is detected on any of: objective id, goal id, KPI set, snapshot id,
 * or an advanced context version. Only fields present on BOTH sides are
 * compared, so a partially-known ref does not spuriously invalidate. When
 * nothing moved, the item keeps the current context's freshness (capped) and
 * mirrors the current chain completeness honestly.
 */
export function assessGrounding(
  ref: BusinessContextRef,
  current: CurrentBusinessContext
): GroundingAssessment {
  const reasons: GroundingStaleReason[] = [];

  if (
    ref.objectiveId !== undefined &&
    current.objectiveId !== undefined &&
    ref.objectiveId !== current.objectiveId
  ) {
    reasons.push("objective_changed");
  }
  if (ref.goalId !== undefined && current.goalId !== undefined && ref.goalId !== current.goalId) {
    reasons.push("goal_changed");
  }
  if (
    ref.kpiRefs !== undefined &&
    current.kpiRefs !== undefined &&
    !arraysEqualAsSets(ref.kpiRefs, current.kpiRefs)
  ) {
    reasons.push("kpi_set_changed");
  }
  if (
    ref.contextSnapshotId !== undefined &&
    current.contextSnapshotId !== undefined &&
    ref.contextSnapshotId !== current.contextSnapshotId
  ) {
    reasons.push("snapshot_changed");
  }
  if (
    ref.contextVersion !== undefined &&
    current.contextVersion !== undefined &&
    current.contextVersion > ref.contextVersion
  ) {
    reasons.push("context_version_advanced");
  }

  const stale = reasons.length > 0;
  const chainComplete = current.chainComplete === true;

  const uncertainty: string[] = [];
  if (stale) {
    uncertainty.push(`Grounding stale: business context moved (${reasons.join(", ")}).`);
  }
  if (!chainComplete) {
    uncertainty.push(
      "Objective→goal→KPI chain is not fully populated for current context (chainComplete=false)."
    );
  }

  // A stale item is at best `historical`; otherwise it inherits the current
  // context's freshness, defaulting to `unknown` when not asserted (never
  // silently `live`).
  const freshness: GroundingFreshness = stale ? "historical" : (current.freshness ?? "unknown");

  return {
    state: {
      freshness,
      chainComplete,
      stale,
      uncertainty: uncertainty.length > 0 ? uncertainty : undefined,
    },
    reasons,
  };
}

/**
 * Convenience predicate: is a continuity item's grounding stale against the
 * current business context? Thin wrapper over {@link assessGrounding}.
 */
export function isGroundingStale(
  ref: BusinessContextRef,
  current: CurrentBusinessContext
): boolean {
  return assessGrounding(ref, current).state.stale;
}
