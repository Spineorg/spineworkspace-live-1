/**
 * Account Intelligence Schema — the real business context schema for
 * managing customer accounts end-to-end.
 *
 * 14 tables, 233 properly-typed fields covering the full lifecycle:
 * AccountMaster → People → Business Context → Strategy → Capabilities →
 * Value Streams → APIs → Platform Health → Initiatives → Risks →
 * Stakeholder Outcomes → Engagements → Success Plans → Tasks.
 *
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: AccountMaster (37 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical record for a customer account. One row per account.
 * Combines commercial, health, relationship, and operational data.
 */
export interface AccountMaster {
  /** Unique account identifier (UUID or CRM ID). */
  account_id: string;
  /** Official customer name as it appears in the CRM. */
  account_name: string;
  /** CSM's free-form narrative capturing the current state of the account. */
  csm_narrative: string;
  /** Primary industry vertical, e.g. "Financial Services", "Healthcare". */
  industry_vertical: string;
  /** Narrower sector within the vertical, e.g. "P&C Insurance", "Retail Banking". */
  industry_sub_sector: string;
  /** Contract arrangement type, e.g. "Subscription", "Enterprise Agreement". */
  contract_type: string;
  /** ISO-8601 date when the current contract period began. */
  contract_start_date: string;
  /** ISO-8601 date when the current contract period ends. */
  contract_end_date: string;
  /** ISO-8601 date of the next renewal event. */
  renewal_date: string;
  /** Calendar days remaining until the next renewal date. */
  days_to_renewal: number;
  /** Qualitative renewal risk based on health, engagement, and commercial signals. */
  renewal_risk_level: "low" | "medium" | "high" | "critical";
  /** Annual Recurring Revenue in USD. */
  arr: number;
  /** Annual Contract Value in USD (may differ from ARR for multi-year deals). */
  acv: number;
  /** Name of the assigned Customer Success Manager. */
  customer_success_manager: string;
  /** Name of the assigned Account Executive (new business / expansion). */
  account_executive: string;
  /** Name of the assigned Solutions Architect. */
  solutions_architect: string;
  /** Customer-side executive sponsor (C-level or VP). */
  executive_sponsor_customer: string;
  /** SpineWorkspace-side executive sponsor. */
  executive_sponsor_spineworkspace: string;
  /** Composite health score (0–100) derived from usage, sentiment, and engagement. */
  health_score: number;
  /** Direction of health score movement over the trailing 30 days. */
  health_score_trend_30d: "improving" | "stable" | "declining";
  /** Quick flag for whether the score moved up, down, or stayed flat since last period. */
  health_score_change_flag: "up" | "down" | "flat" | "new";
  /** S&P credit rating or equivalent financial stability indicator. */
  sp_rating: string;
  /** Customer's publicly reported annual revenue in USD. */
  customer_annual_revenue: number;
  /** Total employee count at the customer organization. */
  employee_count: number;
  /** Primary operating geography, e.g. "North America", "EMEA". */
  geography: string;
  /** Country of the customer's headquarters. */
  country: string;
  /** Name of the day-to-day primary contact at the customer. */
  primary_contact_name: string;
  /** Email address of the primary contact. */
  primary_contact_email: string;
  /** Role / title of the primary contact. */
  primary_contact_role: string;
  /** Current lifecycle status of the account. */
  account_status: "active" | "inactive" | "churned" | "suspended" | "prospect";
  /** ISO-8601 date of the most recent meaningful engagement. */
  last_engagement_date: string;
  /** ISO-8601 date by which the next engagement should occur. */
  next_engagement_due: string;
  /** Target number of days between engagements for this account tier. */
  engagement_cadence_days: number;
  /** ISO-8601 datetime when this record was first created. */
  created_date: string;
  /** ISO-8601 datetime of the most recent update. */
  last_modified: string;
  /** User or system that last modified this record. */
  modified_by: string;
  /** Origin system for this data, e.g. "CRM", "CS Platform", "manual". */
  data_source: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: PeopleTeam (13 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Internal team members (CSMs, AEs, SAs) who are assigned to accounts.
 * One row per person.
 */
export interface PeopleTeam {
  /** Unique person identifier. */
  person_id: string;
  /** Full name of the team member. */
  full_name: string;
  /** Corporate email address. */
  email: string;
  /** Functional role, e.g. "Customer Success Manager", "Account Executive". */
  role: string;
  /** Organizational department. */
  department: string;
  /** Geographic region the person covers. */
  region: string;
  /** Slack user ID for automation integrations. */
  slack_user_id: string;
  /** Whether the person is currently active in the system. */
  active_status: "active" | "inactive";
  /** List of account IDs this person is assigned to. */
  accounts_assigned: string[];
  /** Count of currently assigned accounts. */
  account_count: number;
  /** Sum of ARR across all assigned accounts. */
  total_arr_managed: number;
  /** Average health score across all assigned accounts. */
  avg_health_score: number;
  /** Number of assigned accounts with a health score below the at-risk threshold. */
  at_risk_account_count: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: BusinessContext (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Deep business context for a single account — how they make money,
 * where they compete, and what their technology landscape looks like.
 * One row per account.
 */
export interface BusinessContext {
  /** Unique context record identifier. */
  context_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** How the customer generates revenue, e.g. "B2B SaaS subscription". */
  business_model: string;
  /** Where the customer sits relative to competitors in their market. */
  market_position: string;
  /** Regulatory, geographic, or competitive context the customer operates in. */
  operating_environment: string;
  /** The most pressing business challenges the customer is facing. */
  key_business_challenges: string;
  /** The customer's stated strategic priorities for the current fiscal year. */
  strategic_priorities_current_year: string;
  /** CMM-style digital maturity assessment of the customer's organization. */
  digital_maturity: "initial" | "developing" | "defined" | "managed" | "optimized";
  /** Composite IT complexity score (1 = simple, 10 = extremely complex). */
  it_complexity_score: number;
  /** Number of legacy systems the customer is still running. */
  legacy_system_count: number;
  /** The customer's stated cloud adoption strategy. */
  cloud_strategy: "on_prem" | "hybrid" | "cloud_first" | "multi_cloud" | "cloud_native";
  /** Highest data classification level handled by integrations. */
  data_classification: "public" | "internal" | "confidential" | "restricted";
  /** ISO-8601 datetime of the last update to this context record. */
  last_updated: string;
  /** User who last updated this context record. */
  updated_by: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: StrategicObjectives (19 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A strategic objective the customer is pursuing that is relevant to
 * SpineWorkspace. Multiple objectives per account.
 */
export interface StrategicObjectives {
  /** Unique objective identifier. */
  objective_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** High-level strategic pillar, e.g. "Digital Transformation", "Cost Optimization". */
  strategic_pillar: string;
  /** Short name for the objective. */
  objective_name: string;
  /** Full description of the objective and what success looks like. */
  description: string;
  /** The underlying business driver, e.g. "Regulatory compliance", "Market expansion". */
  business_driver: string;
  /** Quantified success criterion, e.g. "Reduce claims processing time by 40%". */
  quantified_goal: string;
  /** ISO-8601 date by which the objective should be achieved. */
  target_date: string;
  /** Customer-side business owner responsible for this objective. */
  business_owner: string;
  /** Estimated business value in USD if the objective is achieved. */
  business_value_usd: number;
  /** How relevant the SpineWorkspace platform is to achieving this objective. */
  spineworkspace_relevance: "high" | "medium" | "low";
  /** Current status of the objective. */
  status: "not_started" | "in_progress" | "achieved" | "at_risk" | "cancelled";
  /** Completion percentage (0–100). */
  progress_percent: number;
  /** RAG status indicator. */
  health_indicator: "green" | "yellow" | "red";
  /** ISO-8601 date of the last formal review. */
  last_review_date: string;
  /** Free-form notes and observations. */
  notes: string;
  /** IDs of capabilities that enable this objective. */
  linked_capabilities: string[];
  /** IDs of value streams that contribute to this objective. */
  linked_value_streams: string[];
  /** IDs of initiatives that advance this objective. */
  linked_initiatives: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: Capabilities (19 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A maturity assessment of a specific platform or integration capability
 * at a customer. Multiple capabilities per account.
 */
export interface CapabilityAssessment {
  /** Unique capability identifier. */
  capability_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** High-level domain, e.g. "Integration", "API Management", "Data". */
  capability_domain: string;
  /** Specific capability name, e.g. "Real-time Event Processing". */
  capability_name: string;
  /** Description of what this capability covers. */
  description: string;
  /** Current CMM-style maturity level. */
  current_maturity: "initial" | "developing" | "defined" | "managed" | "optimized";
  /** Numeric maturity score (1–5) for calculations. */
  current_maturity_numeric: number;
  /** Desired maturity level. */
  target_maturity: "initial" | "developing" | "defined" | "managed" | "optimized";
  /** Numeric target maturity score (1–5). */
  target_maturity_numeric: number;
  /** Gap between target and current maturity (target − current). */
  maturity_gap: number;
  /** Whether the gap is closing, holding steady, or widening. */
  gap_status: "closing" | "stable" | "widening";
  /** IDs of strategic objectives this capability supports. */
  linked_strategic_objectives: string[];
  /** IDs of value streams that depend on this capability. */
  supporting_value_streams: string[];
  /** Estimated investment in USD required to reach target maturity. */
  investment_required_usd: number;
  /** Priority for closing the maturity gap. */
  priority: "critical" | "high" | "medium" | "low";
  /** Current implementation status. */
  implementation_status: "not_started" | "planning" | "implementing" | "completed";
  /** Statement of the business impact of improving this capability. */
  business_impact_statement: string;
  /** Customer-side technical owner for this capability. */
  technical_owner_customer: string;
  /** ISO-8601 date of the last maturity assessment. */
  last_assessment_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: ValueStreams (17 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A business value stream at the customer that is enabled or improved by
 * SpineWorkspace integrations. Multiple value streams per account.
 */
export interface ValueStream {
  /** Unique value stream identifier. */
  stream_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Name of the value stream, e.g. "Claims Processing", "Order-to-Cash". */
  value_stream_name: string;
  /** The end-to-end business process this stream represents. */
  business_process: string;
  /** Customer-side process owner. */
  process_owner: string;
  /** IDs of strategic objectives this stream contributes to. */
  linked_strategic_objectives: string[];
  /** IDs of capabilities that enable this stream. */
  enabled_capabilities: string[];
  /** Endpoint systems participating in this value stream. */
  integration_endpoints: string[];
  /** APIs consumed by this value stream. */
  apis_consumed: string[];
  /** Total annual transactions flowing through this stream. */
  annual_transaction_volume: number;
  /** Baseline cycle time in hours before optimization. */
  cycle_time_baseline_hours: number;
  /** Current cycle time in hours. */
  cycle_time_current_hours: number;
  /** Target cycle time in hours. */
  cycle_time_target_hours: number;
  /** Percentage reduction from baseline to current cycle time. */
  cycle_time_reduction_percent: number;
  /** Annualized business value in USD attributable to this stream. */
  total_business_value_usd: number;
  /** Customer satisfaction score for this value stream (CSAT, 1–5 or NPS). */
  customer_satisfaction_score: number;
  /** Operational risk level if this stream fails. */
  operational_risk_level: "low" | "medium" | "high" | "critical";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: APIPortfolio (20 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An individual API in the customer's integration portfolio.
 * Multiple APIs per account.
 */
export interface APIPortfolio {
  /** Unique API identifier. */
  api_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Human-readable API name. */
  api_name: string;
  /** Protocol / style of the API. */
  api_type: "REST" | "SOAP" | "GraphQL" | "gRPC" | "webhook" | "event";
  /** Semantic version string, e.g. "2.1.0". */
  api_version: string;
  /** The business capability this API serves. */
  business_capability: string;
  /** IDs of value streams that consume this API. */
  linked_value_streams: string[];
  /** IDs of strategic objectives this API supports. */
  linked_strategic_objectives: string[];
  /** Deployment environment. */
  environment: "production" | "staging" | "development" | "sandbox";
  /** Average monthly transaction count. */
  monthly_transactions: number;
  /** Average response time in milliseconds. */
  avg_response_time_ms: number;
  /** SLA target response time in milliseconds. */
  sla_target_ms: number;
  /** Percentage of requests meeting the SLA target. */
  sla_compliance_percent: number;
  /** Error rate as a percentage of total requests. */
  error_rate_percent: number;
  /** Uptime as a percentage over the trailing 30 days. */
  uptime_percent: number;
  /** List of downstream applications consuming this API. */
  consuming_applications: string[];
  /** Business criticality of this API. */
  business_criticality: "critical" | "high" | "medium" | "low";
  /** Current health status based on error rate, latency, and uptime. */
  health_status: "healthy" | "degraded" | "critical" | "down";
  /** Team or individual that owns this API. */
  owner_team: string;
  /** ISO-8601 datetime of the last metadata sync from the monitoring system. */
  last_sync: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: PlatformHealthMetrics (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single platform health metric tracked for an account.
 * Multiple metrics per account, typically dozens.
 */
export interface PlatformHealthMetric {
  /** Unique metric identifier. */
  metric_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** High-level category, e.g. "Performance", "Reliability", "Security". */
  metric_category: string;
  /** Specific metric name, e.g. "API Error Rate", "P95 Latency". */
  metric_name: string;
  /** How the metric behaves over time. */
  metric_type: "counter" | "gauge" | "histogram" | "rate";
  /** Most recent measured value. */
  current_value: number;
  /** Desired target value. */
  target_value: number;
  /** Value at which a warning is triggered. */
  threshold_warning: number;
  /** Value at which a critical alert is triggered. */
  threshold_critical: number;
  /** Unit of measurement, e.g. "ms", "%", "count", "USD". */
  unit: string;
  /** How often this metric is measured. */
  measurement_frequency: "realtime" | "hourly" | "daily" | "weekly" | "monthly";
  /** Derived health status based on current value vs. thresholds. */
  health_status: "healthy" | "warning" | "critical";
  /** Numeric health score (0–100) for aggregation. */
  health_status_numeric: number;
  /** True if the current trend direction is positive (e.g. latency decreasing). */
  trend_is_good: boolean;
  /** ISO-8601 datetime when the metric was last measured. */
  last_measured: string;
  /** ID of the capability this metric is associated with. */
  linked_capability: string;
  /** System or tool that produced this metric, e.g. "Datadog", "CloudWatch". */
  data_source: string;
  /** Statement of business impact if this metric degrades. */
  business_impact_statement: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: Initiatives (24 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A discrete initiative or project at a customer account — implementation,
 * optimization, migration, expansion, or innovation.
 */
export interface Initiative {
  /** Unique initiative identifier. */
  initiative_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Short name for the initiative. */
  initiative_name: string;
  /** Classification of the initiative type. */
  initiative_type: "implementation" | "optimization" | "migration" | "expansion" | "innovation";
  /** IDs of strategic objectives this initiative advances. */
  linked_strategic_objectives: string[];
  /** IDs of capabilities this initiative builds or improves. */
  linked_capabilities: string[];
  /** The business driver behind this initiative. */
  business_driver: string;
  /** Person or team that proposed this initiative. */
  proposed_by: string;
  /** Priority level. */
  priority: "critical" | "high" | "medium" | "low";
  /** Current phase of the initiative lifecycle. */
  phase: "discovery" | "planning" | "execution" | "closure" | "complete";
  /** Current status. */
  status: "not_started" | "in_progress" | "on_hold" | "completed" | "cancelled";
  /** ISO-8601 date when work began. */
  start_date: string;
  /** ISO-8601 date by which the initiative should be completed. */
  target_completion_date: string;
  /** ISO-8601 date when the initiative actually completed, or null if ongoing. */
  actual_completion_date: string | null;
  /** Number of days past the target completion date (0 if on time). */
  days_overdue: number;
  /** Total investment amount in USD. */
  investment_amount_usd: number;
  /** Partner / professional services spend in USD. */
  services_usd: number;
  /** Expected annualized benefit in USD once complete. */
  expected_annual_benefit_usd: number;
  /** Expected payback period in months. */
  expected_payback_months: number;
  /** Actual annualized benefit realized so far in USD. */
  realized_annual_benefit_usd: number;
  /** Defined success criteria for the initiative. */
  success_criteria: string;
  /** SpineWorkspace / platform owner of this initiative. */
  owner_partner: string;
  /** Customer-side owner of this initiative. */
  owner_customer: string;
  /** Known blockers preventing progress. */
  blockers: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: RiskRegister (20 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single risk identified for an account. Multiple risks per account.
 */
export interface RiskRegisterEntry {
  /** Unique risk identifier. */
  risk_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Category of risk. */
  risk_category:
    | "technical"
    | "business"
    | "operational"
    | "financial"
    | "compliance"
    | "relationship";
  /** Short title of the risk. */
  risk_title: string;
  /** Detailed description of the risk and its context. */
  description: string;
  /** The capability affected by this risk. */
  affected_capability: string;
  /** IDs of APIs affected by this risk. */
  affected_apis: string[];
  /** ID of the strategic objective most at risk. */
  linked_strategic_objective_at_risk: string;
  /** Description of the impact if the risk materializes. */
  impact: string;
  /** Impact severity score (1 = negligible, 5 = catastrophic). */
  impact_score: number;
  /** Description of the likelihood of the risk occurring. */
  probability: string;
  /** Probability score (1 = very unlikely, 5 = almost certain). */
  probability_score: number;
  /** Composite risk score: impact_score × probability_score. */
  risk_score: number;
  /** Derived risk level based on the composite score. */
  risk_level: "low" | "medium" | "high" | "critical";
  /** Plan for mitigating or reducing the risk. */
  mitigation_strategy: string;
  /** ID of the initiative created to mitigate this risk. */
  mitigation_initiative: string;
  /** Person responsible for executing the mitigation plan. */
  mitigation_owner: string;
  /** ISO-8601 date by which the risk should be resolved. */
  target_resolution_date: string;
  /** Current status of the risk. */
  status: "identified" | "mitigating" | "accepted" | "resolved" | "escalated";
  /** ISO-8601 date when the risk was first identified. */
  date_identified: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 11: StakeholderOutcomes (15 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A desired outcome for a specific stakeholder at the customer.
 * Tracks baseline → current → target progress.
 */
export interface StakeholderOutcome {
  /** Unique outcome identifier. */
  outcome_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Type of stakeholder this outcome belongs to. */
  stakeholder_type: "executive" | "technical" | "business" | "end_user" | "partner";
  /** Name of the specific stakeholder. */
  stakeholder_name: string;
  /** Plain-language statement of the desired outcome. */
  outcome_statement: string;
  /** ID of the strategic objective this outcome supports. */
  linked_strategic_objective: string;
  /** ID of the value stream this outcome is tied to. */
  linked_value_stream: string;
  /** Name of the success metric being tracked. */
  success_metric_name: string;
  /** Starting value of the metric before any intervention. */
  baseline_value: number;
  /** Most recent measured value. */
  current_value: number;
  /** Desired target value. */
  target_value: number;
  /** Unit of measurement for the metric. */
  unit: string;
  /** Percentage of the way from baseline to target ((current − baseline) / (target − baseline) × 100). */
  target_achievement_percent: number;
  /** How the metric is measured, e.g. "Monthly API call volume from analytics platform". */
  measurement_method: string;
  /** Current status of the outcome. */
  status: "not_started" | "in_progress" | "achieved" | "at_risk" | "missed";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 12: EngagementLog (13 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A record of a single engagement (meeting, QBR, workshop, etc.) with
 * the customer. Multiple engagements per account.
 */
export interface EngagementLog {
  /** Unique engagement identifier. */
  engagement_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** ISO-8601 date of the engagement. */
  engagement_date: string;
  /** Type of engagement. */
  engagement_type:
    | "qbr"
    | "ebc"
    | "executive_review"
    | "technical_review"
    | "check_in"
    | "renewal_meeting"
    | "escalation"
    | "workshop"
    | "demo";
  /** Names of SpineWorkspace attendees. */
  attendees_partner: string[];
  /** Names of customer attendees. */
  attendees_customer: string[];
  /** Highest seniority level among customer attendees. */
  customer_seniority: "c_level" | "vp" | "director" | "manager" | "individual_contributor";
  /** Summary of topics discussed. */
  topics_discussed: string;
  /** Action items arising from the engagement. */
  action_items: string;
  /** Overall customer sentiment observed during the engagement. */
  sentiment: "very_positive" | "positive" | "neutral" | "negative" | "very_negative";
  /** Depth of relationship score (1 = transactional, 10 = deep partnership). */
  relationship_depth_score: number;
  /** Agreed-upon next steps. */
  next_steps: string;
  /** ISO-8601 date of the next scheduled engagement. */
  next_engagement_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 13: SuccessPlan (13 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A success plan for an account covering a defined planning period.
 * Typically one active plan per account at a time.
 */
export interface SuccessPlan {
  /** Unique success plan identifier. */
  success_plan_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Executive summary of the plan's goals and approach. */
  executive_summary: string;
  /** The planning period, e.g. "Q3 2026", "H2 2026". */
  plan_period: string;
  /** Current status of the plan. */
  plan_status: "draft" | "active" | "completed" | "archived";
  /** ISO-8601 date when the plan was created. */
  creation_date: string;
  /** ISO-8601 date of the most recent update. */
  last_updated: string;
  /** IDs of strategic objectives this plan addresses. */
  strategic_objectives_addressed: string[];
  /** IDs of key initiatives included in the plan. */
  key_initiatives: string[];
  /** IDs of the top risks the plan must mitigate. */
  top_3_risks: string[];
  /** Customer-side executive sponsor for this plan. */
  executive_sponsor_customer: string;
  /** SpineWorkspace-side executive sponsor for this plan. */
  executive_sponsor_partner: string;
  /** ISO-8601 date of the next QBR where this plan will be reviewed. */
  next_qbr_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 14: TaskManager (11 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A discrete task or action item tied to an account.
 * Tasks are created from engagements, QBRs, risk reviews, or success plans.
 */
export interface AccountTask {
  /** Unique task identifier. */
  task_id: string;
  /** Short name / title of the task. */
  task_name: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Person responsible for completing the task. */
  owner: string;
  /** ISO-8601 date by which the task should be completed. */
  due_date: string;
  /** Current status. */
  status: "todo" | "in_progress" | "blocked" | "done" | "cancelled";
  /** Priority level. */
  priority: "urgent" | "high" | "medium" | "low";
  /** ID of the risk this task mitigates (if any). */
  linked_risk: string;
  /** ID of the initiative this task belongs to (if any). */
  linked_initiative: string;
  /** How this task was created. */
  source: "engagement" | "qbr" | "risk_review" | "success_plan" | "manual";
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified Account Intelligence Hub
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Aggregates all 14 tables into a single account-level view.
 * This is the primary read model for account intelligence consumers.
 */
export interface AccountIntelligenceHub {
  /** Core account record. */
  account: AccountMaster;
  /** Internal team members assigned to this account. */
  people_team: PeopleTeam[];
  /** Deep business context for the account. */
  business_context: BusinessContext;
  /** Strategic objectives the customer is pursuing. */
  strategic_objectives: StrategicObjectives[];
  /** Capability maturity assessments. */
  capabilities: CapabilityAssessment[];
  /** Business value streams enabled by integrations. */
  value_streams: ValueStream[];
  /** APIs in the customer's integration portfolio. */
  api_portfolio: APIPortfolio[];
  /** Platform health metrics. */
  platform_health: PlatformHealthMetric[];
  /** Active and completed initiatives. */
  initiatives: Initiative[];
  /** Identified risks and mitigation plans. */
  risks: RiskRegisterEntry[];
  /** Stakeholder outcome tracking. */
  stakeholder_outcomes: StakeholderOutcome[];
  /** Engagement history. */
  engagements: EngagementLog[];
  /** Active success plan, or null if none exists. */
  success_plan: SuccessPlan | null;
  /** Open and completed tasks. */
  tasks: AccountTask[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute a composite risk score from impact and probability.
 *
 * @param impact - Impact severity (1–5)
 * @param probability - Probability of occurrence (1–5)
 * @returns The product of impact × probability (1–25)
 */
export function computeRiskScore(impact: number, probability: number): number {
  return impact * probability;
}

/**
 * Compute the gap between target and current maturity.
 *
 * @param target - Target maturity level (1–5)
 * @param current - Current maturity level (1–5)
 * @returns The gap (positive means room to grow, 0 means at target, negative means exceeded)
 */
export function computeMaturityGap(target: number, current: number): number {
  return target - current;
}

/**
 * Compute cycle time reduction as a percentage.
 *
 * @param baseline - Original cycle time in hours
 * @param current - Current cycle time in hours
 * @returns Percentage reduction from baseline (0–100+). Returns 0 if baseline is 0.
 */
export function computeCycleTimeReduction(baseline: number, current: number): number {
  if (baseline === 0) return 0;
  return ((baseline - current) / baseline) * 100;
}

/**
 * Compute target achievement as a percentage of the way from baseline to target.
 *
 * @param current - Current measured value
 * @param baseline - Starting value before intervention
 * @param target - Desired target value
 * @returns Percentage achieved (0–100+). Returns 0 if baseline equals target.
 */
export function computeTargetAchievement(
  current: number,
  baseline: number,
  target: number
): number {
  const range = target - baseline;
  if (range === 0) return 0;
  return ((current - baseline) / range) * 100;
}

/**
 * Derive a concise health summary from a fully-assembled AccountIntelligenceHub.
 *
 * Returns the account's health score and trend, the top risks by risk score,
 * and the next recommended actions based on overdue tasks and upcoming renewals.
 *
 * @param hub - A fully populated AccountIntelligenceHub
 * @returns Health summary object
 */
export function getAccountHealthSummary(hub: AccountIntelligenceHub): {
  score: number;
  trend: string;
  top_risks: string[];
  next_actions: string[];
} {
  const { account, risks, tasks } = hub;

  // Top risks: sorted descending by risk_score, take top 3
  const top_risks = [...risks]
    .sort((a, b) => b.risk_score - a.risk_score)
    .slice(0, 3)
    .map((r) => r.risk_title);

  // Next actions: overdue tasks + urgent/high open tasks + renewal reminder
  const next_actions: string[] = [];

  // Overdue or urgent tasks
  const urgentTasks = tasks
    .filter(
      (t) =>
        t.status !== "done" &&
        t.status !== "cancelled" &&
        (t.priority === "urgent" || new Date(t.due_date) < new Date())
    )
    .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())
    .slice(0, 3);

  for (const task of urgentTasks) {
    next_actions.push(`Task: ${task.task_name} (due ${task.due_date})`);
  }

  // Renewal reminder if within 90 days
  if (account.days_to_renewal <= 90 && account.days_to_renewal > 0) {
    next_actions.push(
      `Renewal approaching in ${account.days_to_renewal} days (${account.renewal_date})`
    );
  }

  return {
    score: account.health_score,
    trend: account.health_score_trend_30d,
    top_risks,
    next_actions,
  };
}
