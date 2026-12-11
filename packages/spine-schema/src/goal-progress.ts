/**
 * Deterministic goal progress (Goals-Based Architecture v2 §6.4).
 * Pure functions — no model inference.
 */

export type GoalDirection = "higher_is_better" | "lower_is_better" | "target_range" | "milestone";

export interface BaselineProgressInput {
  direction: GoalDirection;
  baseline?: number | null;
  target?: number | null;
  range_min?: number | null;
  range_max?: number | null;
  observed?: number | null;
}

export interface BaselineProgressResult {
  progress: number | null;
  raw_observed: number | null;
  reason?: string;
}

function clamp01(n: number): number {
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

/**
 * Continuous increasing/decreasing progress from baseline B, target T, observed x.
 */
export function computeBaselineProgress(input: BaselineProgressInput): BaselineProgressResult {
  const { direction, baseline, target, observed } = input;
  const x = observed ?? null;
  if (x === null || Number.isNaN(x)) {
    return { progress: null, raw_observed: null, reason: "missing_observation" };
  }

  if (direction === "milestone") {
    return {
      progress: x >= 1 ? 1 : 0,
      raw_observed: x,
      reason: x >= 1 ? undefined : "milestone_not_met",
    };
  }

  if (direction === "target_range") {
    const min = input.range_min ?? input.baseline ?? null;
    const max = input.range_max ?? target ?? null;
    if (min == null || max == null) {
      return { progress: null, raw_observed: x, reason: "range_bounds_required" };
    }
    if (min > max) {
      return { progress: null, raw_observed: x, reason: "invalid_range" };
    }
    if (x >= min && x <= max) return { progress: 1, raw_observed: x };
    if (x < min) {
      const span = max - min;
      return span > 0
        ? { progress: clamp01(1 - (min - x) / span), raw_observed: x }
        : { progress: null, raw_observed: x, reason: "zero_range_span" };
    }
    const span = max - min;
    return span > 0
      ? { progress: clamp01(1 - (x - max) / span), raw_observed: x }
      : { progress: null, raw_observed: x, reason: "zero_range_span" };
  }

  const B = baseline ?? null;
  const T = target ?? null;
  if (B == null || T == null) {
    return { progress: null, raw_observed: x, reason: "missing_baseline_or_target" };
  }

  if (direction === "higher_is_better") {
    if (T <= B) return { progress: null, raw_observed: x, reason: "invalid_direction_bounds" };
    const progress = clamp01((x - B) / (T - B));
    return { progress, raw_observed: x };
  }

  if (direction === "lower_is_better") {
    if (B <= T) return { progress: null, raw_observed: x, reason: "invalid_direction_bounds" };
    const progress = clamp01((B - x) / (B - T));
    return { progress, raw_observed: x };
  }

  return { progress: null, raw_observed: x, reason: "unsupported_direction" };
}

export function mapProgressToEvaluationResult(
  progress: number | null,
  quality: "valid" | "partial" | "stale" | "conflicted" | "unavailable" | "provisional"
): "on_track" | "at_risk" | "breached" | "achieved" | "unmeasurable" | "unknown" {
  if (quality === "unavailable" || quality === "conflicted") return "unmeasurable";
  if (progress === null) return "unknown";
  if (progress >= 1) return "achieved";
  if (progress >= 0.7) return "on_track";
  if (progress >= 0.4) return "at_risk";
  return "breached";
}
