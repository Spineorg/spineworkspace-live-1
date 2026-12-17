/**
 * Promotion Queue lifecycle.
 *
 * The state vocabulary is the one `services/pipeline/src/promotion/promotion-queue.ts`
 * writes into `spine.promotion_queue`. The forward path and the off-path states
 * are kept apart because they mean different things: a candidate on the forward
 * path is still moving toward a Spine asset; an off-path state is a governed
 * decision about it.
 */

export const PROMOTION_FORWARD_PATH = [
  "candidate",
  "triaged",
  "awaiting_evidence",
  "awaiting_review",
  "approved",
  "promoted",
] as const;

export const PROMOTION_OFF_PATH = ["rejected", "deferred", "superseded", "revoked"] as const;

export type PromotionForwardState = (typeof PROMOTION_FORWARD_PATH)[number];
export type PromotionOffPathState = (typeof PROMOTION_OFF_PATH)[number];

const OFF_PATH_MEANING: Record<PromotionOffPathState, string> = {
  rejected: "Declined by review or policy. Never became a Spine asset.",
  deferred: "Held without a decision. Still a live candidate, not a closed one.",
  superseded: "Replaced by a newer promotion. The replacement is named in superseded_by.",
  revoked: "Was promoted, then withdrawn. The asset it created is no longer authoritative.",
};

const FORWARD_MEANING: Record<PromotionForwardState, string> = {
  candidate: "Submitted. Not yet evaluated.",
  triaged: "Evaluated for materiality and routed.",
  awaiting_evidence: "Blocked until supporting evidence is attached.",
  awaiting_review: "Evidence is present. Waiting on the required authority.",
  approved: "Authorised. Not yet committed.",
  promoted: "Committed as a versioned Spine asset.",
};

export interface LifecycleRow {
  stage: string;
  state: string;
  count: number;
  meaning: string;
}

export interface LifecycleReport {
  forward: LifecycleRow[];
  offPath: LifecycleRow[];
  /** States present in the data that this vocabulary does not recognise. */
  unrecognised: LifecycleRow[];
  total: number;
  /** Candidates still waiting on something, i.e. neither promoted nor closed. */
  inFlight: number;
}

const IN_FLIGHT: ReadonlySet<string> = new Set([
  "candidate",
  "triaged",
  "awaiting_evidence",
  "awaiting_review",
  "approved",
  "deferred",
]);

/**
 * Build the lifecycle report from grouped state counts. Every count in the input
 * lands in exactly one bucket, so the buckets always sum to the total. An
 * unknown state is reported, never dropped: it means the writer and the console
 * disagree about the vocabulary.
 */
export function buildLifecycleReport(counts: ReadonlyMap<string, number>): LifecycleReport {
  const known = new Set<string>([...PROMOTION_FORWARD_PATH, ...PROMOTION_OFF_PATH]);

  const forward = PROMOTION_FORWARD_PATH.map<LifecycleRow>((state, index) => ({
    stage: `${index + 1}`,
    state,
    count: counts.get(state) ?? 0,
    meaning: FORWARD_MEANING[state],
  }));

  const offPath = PROMOTION_OFF_PATH.map<LifecycleRow>((state) => ({
    stage: "off-path",
    state,
    count: counts.get(state) ?? 0,
    meaning: OFF_PATH_MEANING[state],
  }));

  const unrecognised = [...counts.entries()]
    .filter(([state]) => !known.has(state))
    .map<LifecycleRow>(([state, count]) => ({
      stage: "unrecognised",
      state,
      count,
      meaning: "Not part of the promotion vocabulary. The writer and this console disagree.",
    }));

  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const inFlight = [...counts.entries()]
    .filter(([state]) => IN_FLIGHT.has(state))
    .reduce((sum, [, count]) => sum + count, 0);

  return { forward, offPath, unrecognised, total, inFlight };
}
