/**
 * Operations Domain Schema — cross-functional operational intelligence covering
 * Finance/RevOps, Business Ops, and Internal Operations.
 *
 * 11 tables, ~174 properly-typed fields covering revenue operations, financial
 * summaries, billing, attribution, process management, vendor management,
 * operational risk, internal ops, security posture, and compliance tracking.
 *
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Domain 1: Finance / RevOps
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: RevenueOperations (~30 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Core revenue operations metrics tracking pipeline, forecast, efficiency,
 * and unit economics across segments and time periods.
 */
export interface RevenueOperations {
  /** Unique metric identifier (UUID). */
  metric_id: string;
  /** Human-readable metric name, e.g. "Pipeline Coverage Ratio". */
  metric_name: string;
  /** High-level metric classification. */
  metric_category: "pipeline" | "forecast" | "efficiency" | "economics";
  /** Reporting period label, e.g. "2024-Q3", "2024-08". */
  period: string;
  /** Current measured value for this metric. */
  current_value: number;
  /** Target value set for this metric in the current period. */
  target_value: number;
  /** Percentage of target achieved (current / target × 100). */
  attainment_percent: number;
  /** Value of this metric in the immediately preceding period. */
  previous_value: number;
  /** Percentage change from previous period to current. */
  change_percent: number;
  /** Direction of metric movement over the trailing period. */
  trend: "improving" | "stable" | "declining";
  /** Customer segment this metric applies to. */
  segment: "enterprise" | "mid_market" | "smb";
  /** Geographic region, e.g. "North America", "EMEA". */
  region: string;
  /** Team or department owning this metric. */
  team: string;
  /** Total pipeline value in USD for the period. */
  pipeline_value_usd: number;
  /** Ratio of pipeline value to quota/target (e.g. 3.5× coverage). */
  pipeline_coverage_ratio: number;
  /** Win rate as a percentage of closed-won opportunities. */
  win_rate_percent: number;
  /** Average deal size in USD for closed-won opportunities. */
  average_deal_size_usd: number;
  /** Average sales cycle length in calendar days. */
  sales_cycle_days: number;
  /** Customer acquisition cost in USD. */
  cac_usd: number;
  /** Customer lifetime value in USD. */
  ltv_usd: number;
  /** LTV-to-CAC ratio (e.g. 5.0 means 5× return on acquisition spend). */
  ltv_cac_ratio: number;
  /** Forecast accuracy as a percentage (actual vs. forecast). */
  forecast_accuracy_percent: number;
  /** Quota attainment as a percentage for the team/individual. */
  quota_attainment_percent: number;
  /** SaaS magic number — net new ARR / prior-period sales & marketing spend. */
  magic_number: number;
  /** Net new ARR added in USD during the period. */
  net_new_arr_usd: number;
  /** Expansion ARR from upsells and cross-sells in USD. */
  expansion_arr_usd: number;
  /** Contraction ARR from downgrades in USD. */
  contraction_arr_usd: number;
  /** Churned ARR from lost customers in USD. */
  churn_arr_usd: number;
  /** ISO-8601 date when the metric was measured. */
  measurement_date: string;
  /** Origin system for this data, e.g. "CRM", "BI Platform", "manual". */
  data_source: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: FinancialSummary (22 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Period-level financial summary capturing P&L, cash position, recurring
 * revenue metrics, and budget variance.
 */
export interface FinancialSummary {
  /** Unique summary identifier (UUID). */
  summary_id: string;
  /** Reporting period granularity. */
  period: "monthly" | "quarterly" | "annual";
  /** ISO-8601 start date of the reporting period. */
  period_start: string;
  /** ISO-8601 end date of the reporting period. */
  period_end: string;
  /** Total revenue in USD for the period. */
  revenue_usd: number;
  /** Cost of goods sold in USD. */
  cogs_usd: number;
  /** Gross profit (revenue − COGS) in USD. */
  gross_profit_usd: number;
  /** Gross margin as a percentage of revenue. */
  gross_margin_percent: number;
  /** Total operating expenses in USD. */
  opex_usd: number;
  /** Earnings before interest, taxes, depreciation, and amortization in USD. */
  ebitda_usd: number;
  /** EBITDA margin as a percentage of revenue. */
  ebitda_margin_percent: number;
  /** Cash and cash equivalents on hand in USD. */
  cash_balance_usd: number;
  /** Monthly net cash burn rate in USD (negative = cash generating). */
  burn_rate_usd: number;
  /** Months of runway remaining at current burn rate. */
  runway_months: number;
  /** Annual Recurring Revenue in USD. */
  arr_usd: number;
  /** Monthly Recurring Revenue in USD. */
  mrr_usd: number;
  /** Net Revenue Retention percentage (includes expansion and contraction). */
  nrr_percent: number;
  /** Gross Revenue Retention percentage (excludes expansion). */
  grr_percent: number;
  /** Days Sales Outstanding — average days to collect payment. */
  dso_days: number;
  /** Revenue recognized but not yet billed in USD. */
  deferred_revenue_usd: number;
  /** Variance between budgeted and actual figures as a percentage. */
  budget_vs_actual_variance_percent: number;
  /** User who created this summary record. */
  created_by: string;
  /** ISO-8601 datetime when this record was created. */
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: BillingAndCollections (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Invoice-level billing and collections tracking including payment status,
 * aging, and dunning state.
 */
export interface BillingAndCollections {
  /** Unique invoice identifier (UUID). */
  invoice_id: string;
  /** Account this invoice is associated with. */
  account_id: string;
  /** Human-readable invoice number, e.g. "INV-2024-0042". */
  invoice_number: string;
  /** ISO-8601 date the invoice was issued. */
  invoice_date: string;
  /** ISO-8601 date payment is due. */
  due_date: string;
  /** Total invoice amount in USD. */
  amount_usd: number;
  /** ISO-4217 currency code. */
  currency: string;
  /** Current invoice lifecycle status. */
  status: "draft" | "sent" | "paid" | "overdue" | "cancelled";
  /** ISO-8601 date when payment was received. Paid date is null until paid. */
  paid_date: string | null;
  /** Amount actually paid in USD. Zero until payment received. */
  paid_amount_usd: number;
  /** Remaining unpaid balance in USD. */
  outstanding_amount_usd: number;
  /** Aging classification for collections prioritization. */
  aging_bucket: "current" | "30_day" | "60_day" | "90_day" | "120_plus";
  /** Method of payment, e.g. "ACH", "Wire", "Credit Card". */
  payment_method: string;
  /** Net payment terms in calendar days, e.g. 30, 45, 60. */
  payment_terms_days: number;
  /** Dunning workflow status, e.g. "none", "reminder_sent", "final_notice". */
  dunning_status: string;
  /** Free-form notes from the collections team. */
  collection_notes: string;
  /** Related subscription identifier, if applicable. */
  linked_subscription: string | null;
  /** Related contract identifier, if applicable. */
  linked_contract: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: RevenueAttribution (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Revenue and pipeline attribution records linking deals to marketing
 * channels, campaigns, and touchpoints.
 */
export interface RevenueAttribution {
  /** Unique attribution record identifier (UUID). */
  attribution_id: string;
  /** Account this attribution record is associated with. */
  account_id: string;
  /** Opportunity this attribution record is associated with. */
  opportunity_id: string;
  /** Attribution model used to assign credit. */
  attribution_model: "first_touch" | "last_touch" | "multi_touch" | "linear" | "time_decay";
  /** Marketing channel, e.g. "Paid Search", "Organic", "Referral". */
  channel: string;
  /** Campaign identifier from the marketing platform. */
  campaign_id: string;
  /** Type of touchpoint, e.g. "webinar", "demo_request", "whitepaper_download". */
  touchpoint_type: string;
  /** Revenue in USD attributed to this touchpoint. */
  attributed_revenue_usd: number;
  /** Pipeline value in USD attributed to this touchpoint. */
  attributed_pipeline_usd: number;
  /** Fractional credit weight (0.0–1.0) assigned by the attribution model. */
  attribution_weight: number;
  /** ISO-8601 date of the touchpoint interaction. */
  touchpoint_date: string;
  /** Origin system for this data, e.g. "Marketo", "HubSpot", "manual". */
  source_system: string;
  /** Confidence score (0.0–1.0) for the attribution accuracy. */
  confidence_score: number;
  /** Reporting period label, e.g. "2024-Q3". */
  period: string;
  /** Free-form notes or context. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain 2: Business Ops
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: ProcessRegistry (19 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Registry of all business processes with ownership, automation level,
 * performance metrics, and review cadence.
 */
export interface ProcessRegistry {
  /** Unique process identifier (UUID). */
  process_id: string;
  /** Human-readable process name. */
  process_name: string;
  /** High-level process classification. */
  process_category: "revenue" | "customer" | "product" | "operational" | "compliance";
  /** Free-form description of the process purpose and scope. */
  description: string;
  /** User ID of the process owner. */
  owner_id: string;
  /** Display name of the process owner. */
  owner_name: string;
  /** Current lifecycle status of the process. */
  status: "active" | "deprecated" | "under_review" | "redesigning";
  /** Degree of automation for this process. */
  automation_level: "manual" | "semi_automated" | "fully_automated";
  /** Current average cycle time in hours. */
  cycle_time_hours: number;
  /** Target cycle time in hours. */
  cycle_time_target_hours: number;
  /** Current error rate as a percentage. */
  error_rate_percent: number;
  /** SLA compliance as a percentage. */
  sla_compliance_percent: number;
  /** Systems integrated with or depended upon by this process. */
  linked_systems: string[];
  /** Capability map entries linked to this process. */
  linked_capabilities: string[];
  /** ISO-8601 date of the last formal review. */
  last_review_date: string;
  /** ISO-8601 date of the next scheduled review. */
  next_review_date: string;
  /** Free-form notes on improvement initiatives or observations. */
  improvement_notes: string;
  /** Qualitative risk level for this process. */
  risk_level: "low" | "medium" | "high" | "critical";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: OperationalMetric (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Operational KPIs and metrics with threshold-based health monitoring.
 */
export interface OperationalMetric {
  /** Unique metric identifier (UUID). */
  metric_id: string;
  /** Human-readable metric name. */
  metric_name: string;
  /** Metric classification. */
  metric_category: "efficiency" | "quality" | "throughput" | "cost";
  /** Current measured value. */
  current_value: number;
  /** Target value for this metric. */
  target_value: number;
  /** Unit of measurement, e.g. "hours", "percent", "USD", "count". */
  unit: string;
  /** How often this metric is measured, e.g. "daily", "weekly", "monthly". */
  measurement_frequency: string;
  /** Direction of metric movement over the trailing period. */
  trend: "improving" | "stable" | "declining";
  /** Derived health status based on thresholds. */
  health_status: "healthy" | "warning" | "critical";
  /** Value at which the metric enters warning state. */
  threshold_warning: number;
  /** Value at which the metric enters critical state. */
  threshold_critical: number;
  /** User ID of the metric owner. */
  owner_id: string;
  /** Origin system for this data, e.g. "Datadog", "Manual", "BI Platform". */
  data_source: string;
  /** Narrative statement on how this metric impacts the business. */
  business_impact_statement: string;
  /** ISO-8601 datetime when the metric was last measured. */
  last_measured: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: VendorManagement (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Vendor and supplier relationship tracking with spend, performance,
 * and risk assessment.
 */
export interface VendorManagement {
  /** Unique vendor identifier (UUID). */
  vendor_id: string;
  /** Vendor or supplier company name. */
  vendor_name: string;
  /** Classification of vendor service type. */
  vendor_type: "saas" | "infrastructure" | "service" | "consulting";
  /** ISO-8601 date when the current contract began. */
  contract_start_date: string;
  /** ISO-8601 date when the current contract ends. */
  contract_end_date: string;
  /** ISO-8601 date of the next renewal event. */
  renewal_date: string;
  /** Annual spend in USD with this vendor. */
  annual_spend_usd: number;
  /** Monthly spend in USD with this vendor. */
  monthly_spend_usd: number;
  /** Total contract value in USD over the full term. */
  contract_value_usd: number;
  /** Negotiated discount percentage off list price. */
  discount_percent: number;
  /** SLA compliance as a percentage over the review period. */
  sla_compliance_percent: number;
  /** Vendor performance score on a 1–10 scale. */
  performance_score: number;
  /** Qualitative risk assessment for this vendor. */
  risk_level: "low" | "medium" | "high" | "critical";
  /** Free-form notes supporting the risk assessment. */
  risk_notes: string;
  /** Primary contact at the vendor organization. */
  primary_contact: string;
  /** Account manager assigned by the vendor. */
  account_manager: string;
  /** Current status of the vendor relationship. */
  status: "active" | "evaluating" | "churning" | "churned";
  /** Capabilities this vendor provides to the organization. */
  linked_capabilities: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: OperationalRisk (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Operational risk register entries with severity, likelihood, mitigation
 * tracking, and affected system/process linkages.
 */
export interface OperationalRisk {
  /** Unique risk identifier (UUID). */
  risk_id: string;
  /** Classification of the risk source. */
  risk_category: "process" | "vendor" | "system" | "people" | "compliance";
  /** Short descriptive title for the risk. */
  title: string;
  /** Full description of the risk, its context, and potential impact. */
  description: string;
  /** Severity of impact if the risk materializes. */
  severity: "low" | "medium" | "high" | "critical";
  /** Likelihood of the risk occurring. */
  likelihood: "rare" | "unlikely" | "possible" | "likely" | "almost_certain";
  /** Impact score on a 1–5 scale (5 = catastrophic). */
  impact_score: number;
  /** Composite risk score (typically impact × likelihood). */
  risk_score: number;
  /** Processes affected by this risk. */
  affected_processes: string[];
  /** Systems affected by this risk. */
  affected_systems: string[];
  /** Planned strategy to mitigate or accept the risk. */
  mitigation_strategy: string;
  /** User ID or name responsible for driving mitigation. */
  mitigation_owner: string;
  /** Current status of mitigation efforts. */
  mitigation_status: "not_started" | "in_progress" | "completed" | "accepted";
  /** ISO-8601 date when the risk was first identified. */
  identified_date: string;
  /** ISO-8601 target date for risk resolution. Target date is null if accepted. */
  target_resolution_date: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain 3: Ops (Internal Operations)
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: InternalOperations (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Internal operational systems and services health tracking with uptime,
 * incident history, and review cadence.
 */
export interface InternalOperations {
  /** Unique operation/system identifier (UUID). */
  operation_id: string;
  /** Human-readable name of the operational system or service. */
  operation_name: string;
  /** Classification of the operational area. */
  operation_type: "workspace" | "infrastructure" | "security" | "compliance";
  /** Current operational status. */
  status: "healthy" | "degraded" | "critical" | "maintenance";
  /** User ID of the system owner. */
  owner_id: string;
  /** Display name of the system owner. */
  owner_name: string;
  /** ISO-8601 date of the most recent incident. */
  last_incident_date: string;
  /** Number of incidents in the trailing 30 days. */
  incident_count_30d: number;
  /** Uptime percentage over the trailing 30 days. */
  uptime_percent: number;
  /** Average response time in milliseconds. */
  response_time_ms: number;
  /** External and internal systems this operation connects to. */
  linked_systems: string[];
  /** Capability map entries linked to this operation. */
  linked_capabilities: string[];
  /** Derived health assessment. */
  health_status: "healthy" | "warning" | "critical";
  /** Free-form notes on health observations or recent changes. */
  health_notes: string;
  /** ISO-8601 date of the last formal review. */
  last_review_date: string;
  /** ISO-8601 date of the next scheduled review. */
  next_review_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: SecurityPosture (15 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Security and compliance check registry with pass/fail status, remediation
 * tracking, and framework mapping.
 */
export interface SecurityPosture {
  /** Unique check identifier (UUID). */
  check_id: string;
  /** Security domain classification. */
  check_category: "access" | "data" | "network" | "application" | "compliance";
  /** Human-readable name of the security check. */
  check_name: string;
  /** Full description of what this check validates. */
  description: string;
  /** Current assessment result. */
  status: "pass" | "fail" | "warning" | "not_assessed";
  /** Observed state of the control. */
  current_state: string;
  /** Required state per policy or framework. */
  required_state: string;
  /** Severity if this check is in a failing state. */
  severity: "low" | "medium" | "high" | "critical";
  /** Systems affected by this security check. */
  affected_systems: string[];
  /** Steps required to remediate a failing check. */
  remediation_steps: string;
  /** User ID or name responsible for remediation. */
  remediation_owner: string;
  /** Current status of remediation efforts. */
  remediation_status: "not_started" | "in_progress" | "completed" | "accepted";
  /** ISO-8601 date when this check was last assessed. */
  last_assessed: string;
  /** ISO-8601 date when the next assessment is due. */
  next_assessment_due: string;
  /** Compliance framework this check maps to. */
  compliance_framework: "soc2" | "iso27001" | "gdpr" | "hipaa" | "pci";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 11: ComplianceTracker (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compliance requirement tracking across regulatory frameworks with evidence
 * management and remediation planning.
 */
export interface ComplianceTracker {
  /** Unique requirement identifier (UUID). */
  requirement_id: string;
  /** Regulatory or standards framework. */
  framework: "soc2" | "iso27001" | "gdpr" | "hipaa" | "pci";
  /** Name or code of the specific requirement. */
  requirement_name: string;
  /** Full description of the compliance requirement. */
  description: string;
  /** Current compliance status. */
  status: "compliant" | "non_compliant" | "in_progress" | "not_applicable";
  /** URL to supporting evidence documentation. Evidence URL is null if not yet collected. */
  evidence_url: string | null;
  /** ISO-8601 date when evidence was last collected or verified. */
  evidence_date: string;
  /** User ID of the compliance owner. */
  owner_id: string;
  /** Planned steps to achieve or restore compliance. */
  remediation_plan: string;
  /** Narrative description of business risk if this requirement is not met. */
  risk_if_non_compliant: string;
  /** ISO-8601 date of the next scheduled audit for this requirement. */
  next_audit_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Hub: OperationsDomainHub
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Aggregate hub combining all 11 operations domain tables into a single
 * typed structure for cross-domain queries and summaries.
 */
export interface OperationsDomainHub {
  /** Finance / RevOps */
  revenue_operations: RevenueOperations[];
  financial_summary: FinancialSummary[];
  billing_and_collections: BillingAndCollections[];
  revenue_attribution: RevenueAttribution[];
  /** Business Ops */
  process_registry: ProcessRegistry[];
  operational_metrics: OperationalMetric[];
  vendor_management: VendorManagement[];
  operational_risks: OperationalRisk[];
  /** Internal Ops */
  internal_operations: InternalOperations[];
  security_posture: SecurityPosture[];
  compliance_tracker: ComplianceTracker[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute a composite risk score from impact and likelihood.
 *
 * @param impact - Impact score (1–5)
 * @param likelihood - Likelihood score (1–5)
 * @returns The product of impact × likelihood (1–25)
 */
export function computeOperationsRiskScore(impact: number, likelihood: number): number {
  return impact * likelihood;
}

/**
 * Compute the gap between a target and current operational metric value.
 *
 * @param target - Target value
 * @param current - Current measured value
 * @returns The gap (positive means room to grow, 0 means at target, negative means exceeded)
 */
export function computeMetricGap(target: number, current: number): number {
  return target - current;
}

/**
 * Derive a concise operational health summary from a fully-assembled
 * OperationsDomainHub.
 *
 * Returns financial health, top risks, vendor concentration concerns,
 * and compliance gaps.
 *
 * @param hub - A fully populated OperationsDomainHub
 * @returns Operational health summary
 */
export function getOperationsHealthSummary(hub: OperationsDomainHub): {
  financial_health: { arr: number; runway_months: number; burn_rate: number };
  top_risks: string[];
  vendor_concerns: string[];
  compliance_gaps: string[];
} {
  // Financial health from the most recent summary (last in array)
  const latest_financial =
    hub.financial_summary.length > 0
      ? hub.financial_summary[hub.financial_summary.length - 1]
      : null;

  const financial_health = {
    arr: latest_financial?.arr_usd ?? 0,
    runway_months: latest_financial?.runway_months ?? 0,
    burn_rate: latest_financial?.burn_rate_usd ?? 0,
  };

  // Top operational risks sorted by risk_score descending, take top 3
  const top_risks = [...hub.operational_risks]
    .sort((a, b) => b.risk_score - a.risk_score)
    .slice(0, 3)
    .map((r) => r.title);

  // Vendor concerns: high/critical risk or poor performance
  const vendor_concerns = hub.vendor_management
    .filter(
      (v) => v.risk_level === "high" || v.risk_level === "critical" || v.performance_score <= 5
    )
    .map((v) => `${v.vendor_name} (risk: ${v.risk_level}, perf: ${v.performance_score}/10)`);

  // Compliance gaps: non-compliant or in-progress items
  const compliance_gaps = hub.compliance_tracker
    .filter((c) => c.status === "non_compliant" || c.status === "in_progress")
    .map((c) => `${c.framework}: ${c.requirement_name} (${c.status})`);

  return {
    financial_health,
    top_risks,
    vendor_concerns,
    compliance_gaps,
  };
}
