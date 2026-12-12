/**
 * KPI evaluation semantics for projection context (G53).
 *
 * Direction-aware status evaluation — never assumes higher-is-better.
 */

export type KpiEvaluationDirection =
  | "higher_is_better"
  | "lower_is_better"
  | "target_range"
  | "exact_target"
  | "boolean_state";

export type KpiEvaluationStatus =
  | "on_track"
  | "at_risk"
  | "off_track"
  | "achieved"
  | "breached"
  | "unknown";

export function evaluateMetricStatus(params: {
  current: number | null | undefined;
  target: number | null | undefined;
  direction: KpiEvaluationDirection;
  lower_threshold?: number | null;
  upper_threshold?: number | null;
}): KpiEvaluationStatus {
  const { current, target, direction, lower_threshold, upper_threshold } = params;

  if (current === null || current === undefined || !Number.isFinite(current)) {
    return "unknown";
  }
  if (target === null || target === undefined || !Number.isFinite(target)) {
    return "unknown";
  }

  if (direction === "higher_is_better") {
    if (current >= target) return "achieved";
    if (lower_threshold != null && Number.isFinite(lower_threshold) && current < lower_threshold) {
      return "breached";
    }
    if (current < target * 0.9) return "at_risk";
    return "on_track";
  }

  if (direction === "lower_is_better") {
    if (current <= target) return "achieved";
    if (upper_threshold != null && Number.isFinite(upper_threshold) && current > upper_threshold) {
      return "breached";
    }
    if (current > target * 1.1) return "at_risk";
    return "on_track";
  }

  if (direction === "target_range") {
    const min = lower_threshold ?? target * 0.9;
    const max = upper_threshold ?? target * 1.1;
    if (current >= min && current <= max) return "achieved";
    if (current < min * 0.8 || current > max * 1.2) return "breached";
    return "at_risk";
  }

  if (direction === "exact_target") {
    if (current === target) return "achieved";
    const tolerance = Math.abs(target) * 0.05;
    if (Math.abs(current - target) <= tolerance) return "on_track";
    return "at_risk";
  }

  if (direction === "boolean_state") {
    const normalizedCurrent = current >= 1 ? 1 : 0;
    const normalizedTarget = target >= 1 ? 1 : 0;
    return normalizedCurrent === normalizedTarget ? "achieved" : "off_track";
  }

  return "unknown";
}

/** Map spine.kpi_records status strings onto projection evaluation status when present. */
export function mapPersistedKpiStatus(
  raw: string | null | undefined
): KpiEvaluationStatus | undefined {
  if (!raw) return undefined;
  const normalized = raw.toLowerCase().replace(/-/g, "_");
  switch (normalized) {
    case "on_track":
    case "healthy":
      return "on_track";
    case "at_risk":
    case "warning":
      return "at_risk";
    case "off_track":
      return "off_track";
    case "achieved":
    case "met":
      return "achieved";
    case "breached":
    case "critical":
      return "breached";
    default:
      return undefined;
  }
}

export function mapGoalStatus(
  raw: string | null | undefined,
  evaluation: KpiEvaluationStatus
): "on_track" | "at_risk" | "off_track" | "achieved" | "unknown" {
  if (raw) {
    const normalized = raw.toLowerCase().replace(/-/g, "_");
    if (normalized === "on_track" || normalized === "achieved") {
      return normalized === "achieved" ? "achieved" : "on_track";
    }
    if (normalized === "at_risk") return "at_risk";
    if (normalized === "off_track") return "off_track";
  }
  switch (evaluation) {
    case "achieved":
      return "achieved";
    case "at_risk":
    case "breached":
      return "at_risk";
    case "off_track":
      return "off_track";
    case "on_track":
      return "on_track";
    default:
      return "unknown";
  }
}
