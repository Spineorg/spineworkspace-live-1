/**
 * KPI → Signal Evaluator — G-19 (FEAT-003)
 *
 * Threshold/trend evaluation that AUTO-GENERATES a canonical Signal from a
 * breaching canonical KPI record. Implements the KPI → Signal step of the
 * KPI → Signal → Work chain (Canon 6.1 §6, §9).
 *
 * FROZEN INVARIANT — degraded != empty (honest degradation):
 *   If a KPI carries NO thresholds (no warning_threshold, no critical_threshold),
 *   we DO NOT fabricate a breach. The evaluator returns { breached: false } and
 *   emits NO signal. Silence is only produced when there is genuinely nothing to
 *   evaluate; we never invent a breach to fill the gap.
 *
 * The evaluator is pure (no I/O). Orchestration (writing the KPI, persisting the
 * generated Signal, and recording the KPI→Signal link) lives in
 * KpiSignalChainService, which composes this evaluator with the existing
 * KPICanonicalWriter / SignalCanonicalWriter / KPISignalChainWriter.
 */

import type { CanonicalKPIRecord, CanonicalSignalRecord } from "./kpi-signal-writer";

// ─── Types ──────────────────────────────────────────────────────────────────

export type KpiBreachSeverity = "critical" | "warning";

export interface KpiEvaluationResult {
  /** True when the KPI value crosses a defined threshold. */
  breached: boolean;
  /** Severity of the breach when breached; undefined otherwise. */
  severity?: KpiBreachSeverity;
  /**
   * Honest-degradation reason when NOT breached. Lets callers distinguish
   * "evaluated, healthy" from "could not evaluate (no thresholds)".
   */
  reason?: "no_thresholds" | "within_thresholds" | "no_direction";
  /** The canonical Signal to write, present only when breached. */
  signal?: CanonicalSignalRecord;
  /** The current value vs the breached threshold, for diagnostics. */
  crossedThreshold?: number;
}

export interface KpiEvaluationOptions {
  /**
   * Deterministic Signal ID (tests inject; production may let the evaluator
   * derive a stable ID from the KPI so re-evaluation upserts the same Signal).
   */
  signalId?: string;
  /** Signal type label. Defaults to `${metric_key}_breach`. */
  signalType?: string;
  /** ISO timestamp for the evidence observed_at. Defaults to now. */
  observedAt?: string;
}

// ─── Evaluation ───────────────────────────────────────────────────────────────

/**
 * Decide whether `direction` treats a lower value as worse.
 * Only two directions produce a threshold breach; `target_range` and unknown
 * directions require both bounds so we treat them conservatively as
 * lower_is_better against warning/critical thresholds (which are floors).
 */
function isLowerWorse(direction?: string): boolean | null {
  switch (direction) {
    case "higher_is_better":
      return true; // lower value = worse
    case "lower_is_better":
      return false; // higher value = worse
    default:
      return null;
  }
}

/**
 * Evaluate a canonical KPI record for a threshold breach and, when breached,
 * produce the canonical Signal describing it.
 *
 * Semantics:
 *  - higher_is_better: value AT OR BELOW warning_threshold is a warning;
 *    value AT OR BELOW critical_threshold is critical.
 *  - lower_is_better: value AT OR ABOVE warning_threshold is a warning;
 *    value AT OR ABOVE critical_threshold is critical.
 *  - Absent thresholds are skipped. If BOTH thresholds are absent, no signal.
 */
export function evaluateKpiForSignal(
  kpi: CanonicalKPIRecord,
  options: KpiEvaluationOptions = {}
): KpiEvaluationResult {
  const hasWarning = typeof kpi.warning_threshold === "number";
  const hasCritical = typeof kpi.critical_threshold === "number";

  // Honest degradation: no thresholds -> nothing to evaluate, emit no signal.
  if (!hasWarning && !hasCritical) {
    return { breached: false, reason: "no_thresholds" };
  }

  const lowerWorse = isLowerWorse(kpi.direction);
  if (lowerWorse === null) {
    // Without a clear direction we cannot say a single threshold is a breach
    // without fabricating an assumption. Degrade honestly.
    return { breached: false, reason: "no_direction" };
  }

  const value = kpi.value;

  const crosses = (threshold: number | undefined): boolean => {
    if (typeof threshold !== "number") return false;
    return lowerWorse ? value <= threshold : value >= threshold;
  };

  let severity: KpiBreachSeverity | undefined;
  let crossedThreshold: number | undefined;

  if (hasCritical && crosses(kpi.critical_threshold)) {
    severity = "critical";
    crossedThreshold = kpi.critical_threshold;
  } else if (hasWarning && crosses(kpi.warning_threshold)) {
    severity = "warning";
    crossedThreshold = kpi.warning_threshold;
  }

  if (!severity) {
    return { breached: false, reason: "within_thresholds" };
  }

  const signal = buildSignalFromKpi(kpi, severity, options);

  return {
    breached: true,
    severity,
    crossedThreshold,
    signal,
  };
}

/**
 * Map a breach severity to a canonical Signal severity vocabulary
 * (critical | high | medium | low | info). A KPI "warning" breach maps to
 * "high" so it is actionable but distinct from a "critical" breach.
 */
function toSignalSeverity(breach: KpiBreachSeverity): string {
  return breach === "critical" ? "critical" : "high";
}

/**
 * Direction the metric moved relative to its previous value. Uses the
 * canonical Signal direction vocabulary (dropped | spiked | breached | deviated).
 */
function deriveSignalDirection(kpi: CanonicalKPIRecord): string {
  if (typeof kpi.previous_value === "number") {
    if (kpi.value < kpi.previous_value) return "dropped";
    if (kpi.value > kpi.previous_value) return "spiked";
  }
  return "breached";
}

/**
 * Build the CanonicalSignalRecord for a breaching KPI. All values are derived
 * from the KPI's own fields; nothing is invented.
 */
export function buildSignalFromKpi(
  kpi: CanonicalKPIRecord,
  breach: KpiBreachSeverity,
  options: KpiEvaluationOptions = {}
): CanonicalSignalRecord {
  const baseline = typeof kpi.previous_value === "number" ? kpi.previous_value : kpi.target_value;
  const current = kpi.value;

  let delta: number | undefined;
  let deltaPercent: number | undefined;
  if (typeof baseline === "number") {
    delta = current - baseline;
    if (baseline !== 0) {
      deltaPercent = Number(((delta / Math.abs(baseline)) * 100).toFixed(4));
    }
  }

  const observedAt = options.observedAt ?? new Date().toISOString();
  const signalType = options.signalType ?? `${kpi.metric_key}_breach`;

  const evidence: NonNullable<CanonicalSignalRecord["evidence"]> = [
    {
      source: "kpi_record",
      record_id: kpi.kpi_id,
      observed_at: observedAt,
    },
  ];

  const signal: CanonicalSignalRecord = {
    // Stable, KPI-derived ID unless caller injects one (re-evaluation upserts).
    signal_id: options.signalId ?? `sig_${kpi.kpi_id}_${breach}`,
    tenant_id: kpi.tenant_id,
    workspace_id: kpi.workspace_id,
    signal_type: signalType,
    domain: kpi.domain,
    entity_type: kpi.entity_type,
    entity_id: kpi.entity_id,
    severity: toSignalSeverity(breach),
    priority: breach === "critical" ? "urgent" : "high",
    direction: deriveSignalDirection(kpi),
    status: "active",
    baseline_value: typeof baseline === "number" ? baseline : undefined,
    current_value: current,
    delta,
    delta_percent: deltaPercent,
    // source_kpi_id ties the Signal back to the KPI that generated it.
    source_kpi_id: kpi.kpi_id,
    evidence,
    recommended_work: {
      work_type: "kpi_investigation",
      description: `Investigate ${kpi.metric_name} ${
        breach === "critical" ? "critical" : "warning"
      } threshold breach (value ${current}${kpi.unit ? ` ${kpi.unit}` : ""}).`,
      priority: breach === "critical" ? "high" : "medium",
    },
    source_system: kpi.source_system,
    source_service: "pipeline:kpi-signal-evaluator",
    source_record_id: kpi.source_record_id,
    metadata: {
      generated_from_kpi: true,
      kpi_metric_key: kpi.metric_key,
      breach_severity: breach,
    },
  };

  return signal;
}
