/**
 * First-Class Signal Contract & KPI → Signal Bridge
 *
 * Implements Canon 6.1 §9 (Signal Contract) and resolves Gap G-19:
 * "KPI and Signal are not first-class business objects".
 *
 * Signals are derived operational observations with source, severity, baseline,
 * delta, impact, evidence, and recommended Work. Together with KPI and Work, they
 * form the traceable KPI → Signal → Work chain.
 */

import type { KPI } from "./kpi.js";

export type SignalSeverity = "critical" | "high" | "medium" | "low" | "info";

export type SignalPriority = "urgent" | "high" | "medium" | "low";

export type SignalDirection = "spiked" | "dropped" | "deviated" | "stalled" | "breached";

export type SignalStatus =
  | "active"
  | "acknowledged"
  | "investigating"
  | "work_created"
  | "resolved"
  | "dismissed";

/**
 * Authority tier of a signal: derived observations stay context until their
 * evidence is verified and their chain is reconciled.
 */
export type SignalAuthorityLevel = "derived" | "verified" | "reconciled";

/**
 * Standard Operational Signal Types across domains (Canon 6.1 §9)
 */
export const OPERATIONAL_SIGNAL_TYPES = [
  "renewal_risk",
  "pipeline_drop",
  "support_spike",
  "sla_breach",
  "cash_runway_change",
  "usage_decline",
  "deployment_regression",
  "campaign_underperformance",
  "contract_renewal_due",
  "security_or_compliance_exception",
  "deal_stalled",
  "quota_at_risk",
  "customer_health_drop",
  "champion_departure",
  "unusual_burn",
] as const;

export type OperationalSignalType = (typeof OPERATIONAL_SIGNAL_TYPES)[number] | (string & {});

/**
 * Canon 6.1 §9 First-Class Signal Contract (26 canonical fields)
 */
export interface Signal {
  /** Unique Signal instance ID */
  signal_id: string;
  /** Signal type identifier (e.g. "renewal_risk", "sla_breach") */
  signal_type: OperationalSignalType;
  /** Business domain */
  domain: string;
  /** Associated entity type (e.g. "Account", "Opportunity", "Ticket") */
  entity_type?: string;
  /** Associated entity instance ID */
  entity_id?: string;
  /** Severity level */
  severity: SignalSeverity;
  /** Routing/attention priority */
  priority: SignalPriority;
  /** Timestamp when event was observed in source (ISO-8601) */
  observed_at: string;
  /** Timestamp when signal was detected by system (ISO-8601) */
  detected_at: string;
  /** Contributing metric / KPI identifiers */
  metric_refs: string[];
  /** Underlying source references */
  source_refs: string[];
  /** Evidence records supporting this signal */
  evidence_refs: string[];
  /** Historical baseline value */
  baseline: number;
  /** Value at detection */
  current_value: number;
  /** Absolute difference (current_value - baseline) */
  delta: number;
  /** Percentage difference from baseline */
  delta_percent: number;
  /** Breach threshold triggering this signal */
  threshold?: number;
  /** Direction of movement */
  direction: SignalDirection;
  /** Detection confidence (0.0 - 1.0) */
  confidence: number;
  /** Estimated business impact description */
  impact: string;
  /** Description or template ID of recommended Work */
  recommended_work: string;
  /** Capabilities relevant for remediating or acting on this signal */
  capability_refs: string[];
  /** Accountable owner or assignee ID */
  owner_id?: string;
  /** Current signal lifecycle status */
  status: SignalStatus;
  /** Principal who acknowledged this signal */
  acknowledged_by?: string;
  /** Timestamp of resolution (ISO-8601 / undefined) */
  resolved_at?: string;
  /** Authority tier; derived signals are context, not canonical truth. */
  authority_level?: SignalAuthorityLevel;
  /** Truth/context role; signals are derived_signal until reconciled. */
  role?: "derived_signal" | "reconciliation_result";
}

/**
 * Creates a canonical Signal from a breached or at-risk KPI.
 * Establishes the KPI → Signal link in the traceable chain.
 */
export function createSignalFromKPI(params: {
  kpi: KPI;
  signal_id: string;
  signal_type: OperationalSignalType;
  severity: SignalSeverity;
  impact: string;
  recommended_work: string;
  baseline?: number;
  capability_refs?: string[];
}): Signal {
  const { kpi, signal_id, signal_type, severity, impact, recommended_work, capability_refs } =
    params;
  const now = new Date().toISOString();
  const baseline = params.baseline ?? kpi.target;
  const delta = kpi.value - baseline;
  const delta_percent =
    baseline === 0 ? 0 : Number(((delta / Math.abs(baseline)) * 100).toFixed(2));

  const priority: SignalPriority =
    severity === "critical"
      ? "urgent"
      : severity === "high"
        ? "high"
        : severity === "medium"
          ? "medium"
          : "low";

  const direction: SignalDirection =
    kpi.trend === "up" ? "spiked" : kpi.trend === "down" ? "dropped" : "deviated";

  return {
    signal_id,
    signal_type,
    domain: kpi.domain,
    entity_type: kpi.entity_type,
    entity_id: kpi.entity_id,
    severity,
    priority,
    observed_at: kpi.freshness_at,
    detected_at: now,
    metric_refs: [kpi.kpi_id, kpi.metric_key],
    source_refs: kpi.source_record_refs.map((r) => `${r.source_system}:${r.source_record_id}`),
    evidence_refs: [...kpi.evidence_refs],
    baseline,
    current_value: kpi.value,
    delta,
    delta_percent,
    threshold: kpi.threshold ?? kpi.lower_threshold ?? kpi.upper_threshold,
    direction,
    confidence: kpi.confidence,
    impact,
    recommended_work,
    capability_refs: capability_refs ?? [],
    owner_id: kpi.owner_id,
    status: "active",
  };
}
