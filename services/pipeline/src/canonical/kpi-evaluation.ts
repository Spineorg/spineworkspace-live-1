/**
 * KPI Threshold / Trend Evaluation — G-19
 *
 * Evaluates a first-class KPI record against its governed thresholds
 * (warning_threshold, critical_threshold, target_value) and its direction /
 * trend, and — when a breach or degrading-trend condition holds — proposes a
 * canonical Signal record that the pipeline auto-generates and links back to
 * the KPI via the KPI → Signal → Work chain (Canon 6.1 §6, §9).
 *
 * The semantics are grounded strictly in the existing kpi.ts contract fields
 * carried on `CanonicalKPIRecord` (see spine-schema/src/kpi.ts):
 *   - direction: "higher_is_better" | "lower_is_better" | "target_range"
 *   - warning_threshold / critical_threshold: governed breach boundaries
 *   - target_value: the governed target
 *   - trend: "up" | "down" | "flat" | "improving" | "degrading"
 * No new KPI fields are introduced.
 */

import type { CanonicalKPIRecord, CanonicalSignalRecord } from "./kpi-signal-writer";

export type KPIBreachSeverity = "critical" | "high" | "medium";

export interface KPIEvaluationResult {
  /** Whether a signal-worthy condition (breach or degrading trend) was found. */
  breached: boolean;
  /** Severity of the condition, when breached. */
  severity?: KPIBreachSeverity;
  /** Which condition triggered: threshold breach or degrading trend. */
  reason?: "critical_threshold" | "warning_threshold" | "degrading_trend";
  /** The proposed canonical Signal record when breached. */
  signal?: CanonicalSignalRecord;
}

export interface KPIEvaluationOptions {
  /**
   * Optional deterministic signal id (primarily for tests). When omitted a
   * stable id derived from the KPI id + period is used so repeated writes of
   * the same KPI period upsert the same Signal rather than duplicating it.
   */
  signalId?: string;
  /** Now, injectable for tests. */
  now?: string;
}

/**
 * Determine whether `value` breaches `threshold` given the KPI direction.
 *
 * higher_is_better  → breach when value < threshold (falling below a floor)
 * lower_is_better   → breach when value > threshold (rising above a ceiling)
 * target_range      → treated as lower_is_better-style ceiling breach when a
 *                     threshold is provided (thresholds for range KPIs encode
 *                     the outer bound that should not be crossed)
 */
function crossesThreshold(value: number, threshold: number, direction: string): boolean {
  if (direction === "lower_is_better") {
    return value > threshold;
  }
  // higher_is_better and target_range both treat the threshold as a floor the
  // value must stay at or above.
  return value < threshold;
}

/**
 * Map a KPI's canonical `metric_key`/`domain` to a reasonable Signal type.
 * Falls back to a generic "kpi_breach" type. Grounded only in existing data.
 */
function deriveSignalType(kpi: CanonicalKPIRecord): string {
  const key = (kpi.metric_key || "").toLowerCase();
  if (key.includes("nrr") || key.includes("grr") || key.includes("renewal")) {
    return "renewal_risk";
  }
  if (key.includes("runway")) return "cash_runway_change";
  if (key.includes("burn")) return "unusual_burn";
  if (key.includes("pipeline") || key.includes("win_rate")) return "pipeline_drop";
  if (key.includes("sla")) return "sla_breach";
  if (key.includes("health")) return "customer_health_drop";
  if (key.includes("quota")) return "quota_at_risk";
  return "kpi_breach";
}

/**
 * The direction a Signal moved, derived from the KPI trend + direction.
 */
function deriveSignalDirection(kpi: CanonicalKPIRecord): string {
  const trend = (kpi.trend || "flat").toLowerCase();
  if (trend === "up" || trend === "improving") return "spiked";
  if (trend === "down" || trend === "degrading") return "dropped";
  return "deviated";
}

/**
 * Whether a KPI trend is degrading relative to its preferred direction.
 * A degrading trend is signal-worthy even before a hard threshold is crossed.
 */
function isDegradingTrend(kpi: CanonicalKPIRecord): boolean {
  const trend = (kpi.trend || "flat").toLowerCase();
  if (trend === "degrading") return true;
  const direction = kpi.direction || "target_range";
  if (direction === "higher_is_better" && trend === "down") return true;
  if (direction === "lower_is_better" && trend === "up") return true;
  return false;
}

/**
 * Evaluate a KPI record against its thresholds and trend.
 *
 * Returns a breach result carrying a proposed CanonicalSignalRecord when the
 * KPI has crossed its critical or warning threshold, or when its trend is
 * degrading against its preferred direction. Returns `{ breached: false }`
 * for healthy KPIs.
 */
export function evaluateKPI(
  kpi: CanonicalKPIRecord,
  options: KPIEvaluationOptions = {}
): KPIEvaluationResult {
  const direction = kpi.direction || "target_range";
  const value = kpi.value;

  let severity: KPIBreachSeverity | undefined;
  let reason: KPIEvaluationResult["reason"];

  // 1. Critical threshold breach (highest precedence).
  if (
    typeof kpi.critical_threshold === "number" &&
    crossesThreshold(value, kpi.critical_threshold, direction)
  ) {
    severity = "critical";
    reason = "critical_threshold";
  } else if (
    // 2. Warning threshold breach.
    typeof kpi.warning_threshold === "number" &&
    crossesThreshold(value, kpi.warning_threshold, direction)
  ) {
    severity = "high";
    reason = "warning_threshold";
  } else if (isDegradingTrend(kpi)) {
    // 3. Degrading trend even without a hard threshold breach.
    severity = "medium";
    reason = "degrading_trend";
  }

  if (!severity || !reason) {
    return { breached: false };
  }

  const now = options.now ?? new Date().toISOString();
  const signalId = options.signalId ?? `sig-${kpi.kpi_id}-${kpi.period ?? "period"}`;

  const baseline =
    typeof kpi.previous_value === "number"
      ? kpi.previous_value
      : typeof kpi.target_value === "number"
        ? kpi.target_value
        : value;
  const delta = value - baseline;
  const deltaPercent = baseline === 0 ? 0 : Number(((delta / Math.abs(baseline)) * 100).toFixed(2));

  const priority = severity === "critical" ? "urgent" : severity === "high" ? "high" : "medium";

  const signal: CanonicalSignalRecord = {
    signal_id: signalId,
    tenant_id: kpi.tenant_id,
    workspace_id: kpi.workspace_id,
    signal_type: deriveSignalType(kpi),
    domain: kpi.domain,
    entity_type: kpi.entity_type,
    entity_id: kpi.entity_id,
    severity,
    priority,
    direction: deriveSignalDirection(kpi),
    status: "active",
    baseline_value: baseline,
    current_value: value,
    delta,
    delta_percent: deltaPercent,
    impact: {
      metric_name: kpi.metric_name,
      metric_key: kpi.metric_key,
      reason,
      target_value: kpi.target_value ?? null,
      warning_threshold: kpi.warning_threshold ?? null,
      critical_threshold: kpi.critical_threshold ?? null,
    },
    affected_entities: kpi.entity_id ? [kpi.entity_id] : [],
    evidence: [
      {
        source: "kpi_record",
        record_id: kpi.kpi_id,
        observed_at: kpi.freshness_at ?? now,
      },
    ],
    source_kpi_id: kpi.kpi_id,
    recommended_work: {
      work_type: "kpi_review",
      description: `Investigate ${kpi.metric_name} (${reason.replace("_", " ")}): value ${value}${kpi.unit ?? ""}`,
      priority,
    },
    owner_id: kpi.owner_id,
    source_system: kpi.source_system,
    source_service: "pipeline",
    source_record_id: kpi.source_record_id,
    metadata: { generated_by: "kpi-evaluation", reason },
  };

  return { breached: true, severity, reason, signal };
}
