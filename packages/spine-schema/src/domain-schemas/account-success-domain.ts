/**
 * Account Success & Technical Account Success Domain Schemas
 *
 * Two complementary domains covering the post-sale customer lifecycle:
 *
 * **Domain 1 — Account Success (Customer Success Management)**
 * CustomerHealthProfile → RenewalTracker → ExpansionOpportunity →
 * CustomerJourneyMilestone → SuccessPlaybook → EscalationLog
 *
 * **Domain 2 — Technical Account Success (Solutions Architecture / TAM)**
 * TechnicalAccountProfile → IntegrationLandscape → SolutionArchitecture →
 * TechnicalHealthCheck → TechnicalDebtItem → ProofOfConcept
 *
 * 12 tables, ~220 properly-typed fields.
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// =============================================================================
// DOMAIN 1: ACCOUNT SUCCESS (Customer Success Management)
// =============================================================================

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: CustomerHealthProfile (34 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Composite health profile for a customer account.
 * Aggregates usage, sentiment, engagement, commercial, and support signals
 * into a single view for the CSM. One row per account.
 */
export interface CustomerHealthProfile {
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Composite health score (0–100) derived from weighted signals. */
  health_score: number;
  /** Direction of health score movement over time. */
  health_trend: "improving" | "stable" | "declining";
  /** Absolute change in health score over the trailing 30 days. */
  health_change_30d: number;
  /** Absolute change in health score over the trailing 7 days. */
  health_change_7d: number;
  /** ISO-8601 date of the next renewal event. */
  renewal_date: string;
  /** Calendar days remaining until the next renewal date. */
  days_to_renewal: number;
  /** Qualitative renewal risk based on health and commercial signals. */
  renewal_risk_level: "low" | "medium" | "high" | "critical";
  /** Current status of the renewal process. */
  renewal_status: "not_started" | "in_progress" | "at_risk" | "closed_won" | "closed_lost";
  /** Net Revenue Retention as a percentage (includes expansion and contraction). */
  nrr_percent: number;
  /** Gross Revenue Retention as a percentage (excludes expansion). */
  grr_percent: number;
  /** Expansion revenue in USD added in the current period. */
  expansion_revenue: number;
  /** Revenue lost to downsell / contraction in USD. */
  contraction_revenue: number;
  /** Revenue lost to churn in USD. */
  churned_revenue: number;
  /** ISO-8601 date of the last Quarterly Business Review. */
  last_qbr_date: string;
  /** ISO-8601 date of the next scheduled Quarterly Business Review. */
  next_qbr_date: string;
  /** Status of the QBR cycle. */
  qbr_status: "scheduled" | "completed" | "overdue" | "not_scheduled";
  /** Customer-side executive sponsor (C-level or VP). */
  executive_sponsor_customer: string;
  /** SpineWorkspace-side executive sponsor. */
  executive_sponsor_partner: string;
  /** CSM's unique identifier. */
  csm_id: string;
  /** CSM's full name. */
  csm_name: string;
  /** Current onboarding status. */
  onboarding_status: "not_started" | "in_progress" | "completed" | "stalled";
  /** Onboarding completion percentage (0–100). */
  onboarding_progress_percent: number;
  /** Calendar days from contract start to first value realization. */
  time_to_value_days: number;
  /** Customer Satisfaction score (1–5 scale). */
  csat_score: number;
  /** Net Promoter Score (−100 to 100). */
  nps_score: number;
  /** Customer Effort Score (1–7 scale, lower is better). */
  ces_score: number;
  /** Average number of days between customer touchpoints. */
  engagement_frequency_days: number;
  /** ISO-8601 date of the last meaningful touch. */
  last_touch_date: string;
  /** ISO-8601 date of the next scheduled touch. */
  next_touch_date: string;
  /** Overall product adoption as a percentage of licensed features used. */
  product_adoption_percent: number;
  /** Rate of new feature adoption (features adopted per month). */
  feature_adoption_rate: number;
  /** Average number of days between user logins. */
  login_frequency_days: number;
  /** Count of support tickets opened in the trailing 90 days. */
  support_ticket_count_90d: number;
  /** Count of escalated support tickets in the trailing 90 days. */
  escalated_ticket_count: number;
  /** Count of SLA breaches in the trailing 90 days. */
  sla_breach_count: number;
  /** Number of open risks on the account. */
  open_risks_count: number;
  /** Number of critical-severity open risks on the account. */
  critical_risks_count: number;
  /** Origin system for this data, e.g. "CS Platform", "CRM", "manual". */
  data_source: string;
  /** ISO-8601 datetime of the most recent data refresh. */
  last_updated: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: RenewalTracker (25 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tracks a single renewal event for an account.
 * One active renewal per account at a time; historical renewals are retained.
 */
export interface RenewalTracker {
  /** Unique renewal identifier. */
  renewal_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** ISO-8601 date when the current contract period ends and renewal is due. */
  renewal_date: string;
  /** Type of renewal arrangement. */
  renewal_type: "standard" | "early" | "late" | "co_term";
  /** Current Annual Recurring Revenue in USD before this renewal. */
  current_arr: number;
  /** Proposed ARR in the renewal proposal in USD. */
  proposed_arr: number;
  /** Expansion ARR included in the renewal proposal in USD. */
  expansion_arr: number;
  /** Net change in ARR from this renewal (proposed_arr − current_arr). */
  net_arr_change: number;
  /** Current status of the renewal process. */
  renewal_status:
    | "not_started"
    | "engaged"
    | "proposal_sent"
    | "negotiating"
    | "closed_won"
    | "closed_lost";
  /** Composite renewal risk score (0–100). */
  renewal_risk_score: number;
  /** Known risk factors threatening this renewal. */
  risk_factors: string;
  /** Actions being taken to mitigate renewal risk. */
  mitigation_actions: string;
  /** ID of the customer-side champion supporting this renewal. */
  champion_id: string;
  /** ID of the customer-side decision maker. */
  decision_maker_id: string;
  /** ID of the customer-side economic buyer who approves budget. */
  economic_buyer_id: string;
  /** ISO-8601 date when the renewal proposal was sent. */
  proposal_sent_date: string;
  /** Dollar amount on the renewal proposal. */
  proposal_amount: number;
  /** Discount percentage offered in the renewal proposal. */
  discount_percent: number;
  /** Length of the renewed contract in months. */
  contract_length_months: number;
  /** Whether the contract has an auto-renew clause. */
  auto_renew: boolean;
  /** ISO-8601 date by which the customer must provide opt-out notice. */
  opt_out_notice_date: string;
  /** Whether a competitor has been mentioned during renewal discussions. */
  competitor_mentioned: boolean;
  /** Names of competitors and nature of the competitive threat. */
  competitive_threats: string;
  /** Reason for winning the renewal (populated after closed_won). */
  win_reason: string;
  /** Reason for losing the renewal (populated after closed_lost). */
  loss_reason: string;
  /** ISO-8601 date when the renewal was closed. */
  closed_date: string;
  /** Person who closed the renewal. */
  closed_by: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: ExpansionOpportunity (20 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An identified expansion opportunity within an existing account.
 * Multiple expansion opportunities per account.
 */
export interface ExpansionOpportunity {
  /** Unique expansion opportunity identifier. */
  expansion_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Type of expansion. */
  expansion_type: "upsell" | "cross_sell" | "new_use_case" | "seats";
  /** Description of the customer's current state before expansion. */
  current_state: string;
  /** Description of the desired state after expansion. */
  desired_state: string;
  /** Description of the gap between current and desired state. */
  gap_description: string;
  /** Estimated revenue value of this expansion in USD. */
  estimated_value_usd: number;
  /** Probability of closing (0–100). */
  probability_percent: number;
  /** ISO-8601 date when the expansion is expected to close. */
  expected_close_date: string;
  /** ID of the customer-side champion driving this expansion. */
  champion_id: string;
  /** ID of the executive sponsor supporting this expansion. */
  sponsor_id: string;
  /** Known blockers preventing progress on this expansion. */
  blocker_description: string;
  /** IDs of strategic initiatives this expansion supports. */
  linked_initiatives: string[];
  /** IDs of platform capabilities this expansion would enable. */
  linked_capabilities: string[];
  /** Current status of the expansion opportunity. */
  status: "identified" | "qualified" | "proposal" | "negotiating" | "closed_won" | "closed_lost";
  /** ISO-8601 date when the expansion was first identified. */
  discovery_date: string;
  /** ISO-8601 date of the most recent activity on this opportunity. */
  last_activity_date: string;
  /** ID of the person who owns this expansion opportunity. */
  owner_id: string;
  /** Free-form notes about the expansion opportunity. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: CustomerJourneyMilestone (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single milestone in the customer's lifecycle journey.
 * Tracks progression from onboarding through expansion and renewal.
 * Multiple milestones per account.
 */
export interface CustomerJourneyMilestone {
  /** Unique milestone identifier. */
  milestone_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Phase of the customer journey this milestone belongs to. */
  milestone_type: "onboarding" | "adoption" | "expansion" | "renewal" | "escalation";
  /** Short name for the milestone. */
  milestone_name: string;
  /** Detailed description of what this milestone represents. */
  description: string;
  /** ISO-8601 date by which this milestone should be achieved. */
  target_date: string;
  /** ISO-8601 date when this milestone was actually achieved, or null if not yet completed. */
  actual_date: string | null;
  /** Current status of the milestone. */
  status: "pending" | "in_progress" | "completed" | "missed" | "skipped";
  /** ID of the person responsible for achieving this milestone. */
  owner_id: string;
  /** Defined criteria that must be met for the milestone to be considered complete. */
  success_criteria: string;
  /** Evidence or documentation that the milestone was completed. */
  completion_evidence: string;
  /** Number of calendar days from start to completion (or current elapsed days). */
  days_to_complete: number;
  /** Whether this milestone is past its target date without being completed. */
  is_overdue: boolean;
  /** ID of the value stream this milestone is linked to. */
  linked_value_stream: string;
  /** ID of the stakeholder outcome this milestone contributes to. */
  linked_outcome: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: SuccessPlaybook (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A reusable playbook that defines a sequence of actions for a specific
 * customer scenario (e.g. onboarding, risk mitigation, expansion).
 * Playbooks are triggered by conditions and applied across accounts.
 */
export interface SuccessPlaybook {
  /** Unique playbook identifier. */
  playbook_id: string;
  /** Human-readable playbook name. */
  playbook_name: string;
  /** Condition that triggers this playbook, e.g. "health_score < 40". */
  trigger_condition: string;
  /** The persona this playbook targets, e.g. "CTO", "VP of Engineering". */
  target_persona: string;
  /** Description of the playbook's purpose and when to use it. */
  description: string;
  /** Ordered list of steps to execute as part of this playbook. */
  steps: string[];
  /** Estimated number of days to complete the playbook from trigger to resolution. */
  estimated_duration_days: number;
  /** Health score range where this playbook applies, e.g. "critical:0-40". */
  applicable_health_range: string;
  /** Customer lifecycle stage where this playbook applies, e.g. "onboarding", "renewal". */
  applicable_lifecycle_stage: string;
  /** Metrics that indicate the playbook is working, e.g. ["health_score_improvement", "nps_increase"]. */
  success_metrics: string[];
  /** Tools or systems required to execute this playbook, e.g. ["CS Platform", "CRM", "Slack"]. */
  tools_required: string[];
  /** Whether this playbook is currently active and available for use. */
  is_active: boolean;
  /** ISO-8601 datetime of the most recent update. */
  last_updated: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: EscalationLog (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A record of a customer escalation. Tracks the full lifecycle from
 * report through resolution. Multiple escalations per account.
 */
export interface EscalationLog {
  /** Unique escalation identifier. */
  escalation_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Category of the escalation. */
  escalation_type: "technical" | "commercial" | "relationship" | "executive";
  /** Severity level (P1 = highest). */
  severity: "p1" | "p2" | "p3" | "p4";
  /** Short title summarizing the escalation. */
  title: string;
  /** Detailed description of the escalation and its context. */
  description: string;
  /** Name or ID of the person who reported the escalation. */
  reported_by: string;
  /** ISO-8601 date when the escalation was reported. */
  reported_date: string;
  /** Name or ID of the person assigned to resolve the escalation. */
  assigned_to: string;
  /** Identified root cause of the issue. */
  root_cause: string;
  /** Description of the resolution or remediation applied. */
  resolution_description: string;
  /** ISO-8601 date when the escalation was resolved, or null if still open. */
  resolution_date: string | null;
  /** Current status of the escalation. */
  status: "open" | "investigating" | "escalated" | "resolved" | "closed";
  /** Description of the impact on the customer's business operations. */
  business_impact: string;
  /** Description of the impact on the customer's end users or customers. */
  customer_impact: string;
  /** ID of the linked support ticket in the ticketing system. */
  linked_ticket: string;
  /** ID of the linked risk register entry (if any). */
  linked_risk: string;
}

// =============================================================================
// DOMAIN 2: TECHNICAL ACCOUNT SUCCESS (Solutions Architecture / TAM)
// =============================================================================

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: TechnicalAccountProfile (24 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Technical profile for a customer account, capturing their architecture,
 * technology stack, and technical maturity. One row per account.
 */
export interface TechnicalAccountProfile {
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Technical maturity level on a 1–5 scale (1 = ad hoc, 5 = optimized). */
  technical_maturity_level: number;
  /** Integration complexity score (1 = simple, 10 = extremely complex). */
  integration_complexity_score: number;
  /** Primary technology stack, e.g. "Java, Spring Boot, PostgreSQL". */
  primary_technology_stack: string;
  /** Secondary technology stack, e.g. "Python, Node.js, MongoDB". */
  secondary_technology_stack: string;
  /** Primary cloud provider, e.g. "AWS", "Azure", "GCP", "On-Prem". */
  cloud_provider: string;
  /** Cloud adoption strategy. */
  cloud_strategy: "on_prem" | "hybrid" | "cloud_first" | "multi_cloud";
  /** API management platform in use, e.g. "MuleSoft", "Apigee", "Kong". */
  api_management_platform: string;
  /** Integration platform in use, e.g. "SpineWorkspace", "Workato", "Boomi". */
  integration_platform: string;
  /** How the platform is deployed. */
  deployment_model: "saas" | "on_prem" | "hybrid";
  /** Number of distinct environments (dev, staging, prod, etc.). */
  environment_count: number;
  /** Total number of APIs in the customer's portfolio. */
  total_apis: number;
  /** Total number of integrations across all systems. */
  total_integrations: number;
  /** Total number of distinct data sources connected. */
  total_data_sources: number;
  /** Technical debt score (1 = minimal, 10 = severe). */
  technical_debt_score: number;
  /** Security posture score (1 = weak, 10 = excellent). */
  security_posture_score: number;
  /** Compliance frameworks the customer must adhere to, e.g. ["SOC2", "HIPAA", "GDPR"]. */
  compliance_requirements: string[];
  /** Data residency requirements, e.g. "EU-only", "US-only", "None". */
  data_residency_requirements: string;
  /** ID or name of the primary customer-side technical contact. */
  primary_technical_contact: string;
  /** ID or name of the secondary customer-side technical contact. */
  secondary_technical_contact: string;
  /** ID of the assigned SpineWorkspace Solutions Architect. */
  solutions_architect_id: string;
  /** Full name of the assigned Solutions Architect. */
  solutions_architect_name: string;
  /** ISO-8601 date of the last architecture review. */
  last_architecture_review_date: string;
  /** ISO-8601 date of the next scheduled architecture review. */
  next_architecture_review_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: IntegrationLandscape (25 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single integration in the customer's integration landscape.
 * Captures the technical and business context of a point-to-point or
 * platform-managed integration. Multiple integrations per account.
 */
export interface IntegrationLandscape {
  /** Unique integration identifier. */
  integration_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Human-readable integration name. */
  integration_name: string;
  /** Source system name, e.g. "Salesforce", "SAP", "NetSuite". */
  source_system: string;
  /** Target system name, e.g. "Snowflake", "Workday", "HubSpot". */
  target_system: string;
  /** Integration pattern. */
  integration_pattern: "real_time" | "batch" | "event" | "hybrid";
  /** Communication protocol. */
  protocol: "rest" | "soap" | "graphql" | "grpc" | "mq" | "file";
  /** Data flow direction. */
  direction: "inbound" | "outbound" | "bidirectional";
  /** Average number of transactions per month. */
  monthly_volume: number;
  /** Average end-to-end latency in milliseconds. */
  avg_latency_ms: number;
  /** Error rate as a percentage of total transactions. */
  error_rate_percent: number;
  /** Uptime as a percentage over the trailing 30 days. */
  uptime_percent: number;
  /** Business process this integration supports, e.g. "Order-to-Cash". */
  business_process_supported: string;
  /** Business criticality of this integration. */
  business_criticality: "critical" | "high" | "medium" | "low";
  /** Data classification level of the data flowing through this integration. */
  data_classification: "public" | "internal" | "confidential" | "restricted";
  /** Customer-side owner of this integration. */
  owner_customer: string;
  /** SpineWorkspace-side owner of this integration. */
  owner_partner: string;
  /** Current operational status. */
  status: "active" | "deprecated" | "migrating" | "planned";
  /** ISO-8601 date of the most recent incident affecting this integration. */
  last_incident_date: string;
  /** Number of incidents in the trailing 90 days. */
  incident_count_90d: number;
  /** Completeness of the integration's documentation. */
  documentation_status: "complete" | "partial" | "missing";
  /** Percentage of the integration covered by automated tests. */
  test_coverage_percent: number;
  /** Whether monitoring and alerting is enabled for this integration. */
  monitoring_enabled: boolean;
  /** ISO-8601 datetime of the most recent metadata sync. */
  last_sync: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: SolutionArchitecture (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A solution architecture document for an account, representing either
 * the current state, a target state, or a transition plan.
 * Multiple architecture documents per account.
 */
export interface SolutionArchitecture {
  /** Unique architecture identifier. */
  architecture_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Human-readable architecture name. */
  architecture_name: string;
  /** What this architecture represents. */
  architecture_type: "current" | "target" | "transition";
  /** Detailed description of the architecture. */
  description: string;
  /** IDs of strategic objectives this architecture supports. */
  linked_strategic_objectives: string[];
  /** IDs of value streams enabled by this architecture. */
  linked_value_streams: string[];
  /** Major components in the architecture, e.g. ["API Gateway", "ESB", "Event Bus"]. */
  components: string[];
  /** Architectural patterns used, e.g. ["event_sourcing", "cqrs", "microservices"]. */
  patterns_used: string[];
  /** Key strengths of this architecture. */
  strengths: string;
  /** Known weaknesses or gaps in this architecture. */
  weaknesses: string;
  /** Known risks associated with this architecture. */
  risks: string;
  /** Maturity assessment summary, e.g. "Level 2 — Developing". */
  maturity_assessment: string;
  /** Recommended improvements ranked by priority. */
  recommended_improvements: string;
  /** Estimated effort in months to implement recommended improvements. */
  estimated_effort_months: number;
  /** Estimated cost in USD to implement recommended improvements. */
  estimated_cost_usd: number;
  /** Current status of this architecture document. */
  status: "draft" | "approved" | "implementing" | "completed";
  /** Person who reviewed this architecture document. */
  reviewed_by: string;
  /** ISO-8601 date when this architecture was reviewed. */
  review_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: TechnicalHealthCheck (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single technical health check measurement for an account.
 * Covers performance, reliability, security, scalability, and governance.
 * Multiple health checks per account.
 */
export interface TechnicalHealthCheck {
  /** Unique health check identifier. */
  check_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Category of the health check. */
  check_category: "performance" | "reliability" | "security" | "scalability" | "governance";
  /** Short name of the health check. */
  check_name: string;
  /** Detailed description of what this check measures. */
  description: string;
  /** Most recent measured value. */
  current_value: string;
  /** Desired target value. */
  target_value: string;
  /** Value at which a warning is triggered. */
  threshold_warning: string;
  /** Value at which a critical alert is triggered. */
  threshold_critical: string;
  /** Derived health status based on current value vs. thresholds. */
  health_status: "healthy" | "warning" | "critical" | "not_assessed";
  /** ISO-8601 date when this check was last measured. */
  measurement_date: string;
  /** How the measurement was obtained, e.g. "Automated scan", "Manual review". */
  measurement_method: string;
  /** Statement of business impact if this check fails. */
  business_impact: string;
  /** Recommended action to improve the check result. */
  recommended_action: string;
  /** ID of the platform capability this check is associated with. */
  linked_capability: string;
  /** ID of the API this check is associated with (if any). */
  linked_api: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 11: TechnicalDebtItem (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single technical debt item identified at a customer account.
 * Tracks the type, severity, impact, and remediation plan.
 * Multiple debt items per account.
 */
export interface TechnicalDebtItem {
  /** Unique debt item identifier. */
  debt_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Category of technical debt. */
  debt_type: "code" | "configuration" | "infrastructure" | "process" | "documentation";
  /** Short title of the debt item. */
  title: string;
  /** Detailed description of the technical debt and its context. */
  description: string;
  /** Severity of the debt item. */
  severity: "low" | "medium" | "high" | "critical";
  /** Systems affected by this debt, e.g. ["CRM", "ERP", "Data Warehouse"]. */
  affected_systems: string[];
  /** APIs affected by this debt. */
  affected_apis: string[];
  /** Integrations affected by this debt. */
  affected_integrations: string[];
  /** Estimated effort in person-days to remediate. */
  estimated_effort_days: number;
  /** Estimated cost in USD to remediate. */
  estimated_cost_usd: number;
  /** Description of the business impact of this debt. */
  business_impact: string;
  /** Description of the risk if this debt is not addressed. */
  risk_if_not_addressed: string;
  /** Recommended approach to remediate this debt. */
  recommended_remediation: string;
  /** ID of the initiative that could address this debt. */
  linked_initiative: string;
  /** Current status of the debt item. */
  status: "identified" | "accepted" | "remediating" | "resolved";
  /** ISO-8601 date when this debt was first identified. */
  identified_date: string;
  /** ISO-8601 date by which this debt should be resolved. */
  target_resolution_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 12: ProofOfConcept (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A proof-of-concept (PoC) engagement at a customer account.
 * Used to validate technical approaches before full implementation.
 * Multiple PoCs per account.
 */
export interface ProofOfConcept {
  /** Unique PoC identifier. */
  poc_id: string;
  /** Foreign key to AccountMaster. */
  account_id: string;
  /** Human-readable PoC name. */
  poc_name: string;
  /** Detailed description of what the PoC will demonstrate. */
  description: string;
  /** The business objective the PoC aims to validate. */
  business_objective: string;
  /** Defined criteria for what constitutes a successful PoC. */
  success_criteria: string;
  /** ID of the strategic objective this PoC supports. */
  linked_strategic_objective: string;
  /** ID of the value stream this PoC is tied to. */
  linked_value_stream: string;
  /** Estimated duration of the PoC in weeks. */
  estimated_duration_weeks: number;
  /** Estimated cost in USD to run the PoC. */
  estimated_cost_usd: number;
  /** High-level description of the technical approach. */
  technical_approach: string;
  /** Technologies used in the PoC, e.g. ["Kafka", "Snowflake", "dbt"]. */
  technologies_used: string[];
  /** Current status of the PoC. */
  status: "proposed" | "approved" | "in_progress" | "completed" | "cancelled";
  /** Summary of the PoC outcome (populated after completion). */
  outcome_summary: string;
  /** Key lessons learned from the PoC. */
  lessons_learned: string;
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Compute net revenue retention from its component parts.
 *
 * @param beginning_arr - ARR at the start of the period
 * @param expansion - Revenue gained from upsell / cross-sell
 * @param contraction - Revenue lost to downsell
 * @param churn - Revenue lost to churn
 * @returns NRR as a percentage. Returns 0 if beginning_arr is 0.
 */
export function computeNRR(
  beginning_arr: number,
  expansion: number,
  contraction: number,
  churn: number
): number {
  if (beginning_arr === 0) return 0;
  return ((beginning_arr + expansion - contraction - churn) / beginning_arr) * 100;
}

/**
 * Compute gross revenue retention (excludes expansion).
 *
 * @param beginning_arr - ARR at the start of the period
 * @param contraction - Revenue lost to downsell
 * @param churn - Revenue lost to churn
 * @returns GRR as a percentage. Returns 0 if beginning_arr is 0.
 */
export function computeGRR(beginning_arr: number, contraction: number, churn: number): number {
  if (beginning_arr === 0) return 0;
  return ((beginning_arr - contraction - churn) / beginning_arr) * 100;
}

/**
 * Derive a concise technical health summary from a TechnicalAccountProfile.
 *
 * @param profile - A fully populated TechnicalAccountProfile
 * @returns Technical health summary object
 */
export function getTechnicalHealthSummary(profile: TechnicalAccountProfile): {
  maturity_level: number;
  complexity_score: number;
  debt_score: number;
  security_score: number;
  risk_areas: string[];
} {
  const risk_areas: string[] = [];

  if (profile.technical_debt_score >= 7) {
    risk_areas.push("High technical debt");
  }
  if (profile.security_posture_score <= 4) {
    risk_areas.push("Weak security posture");
  }
  if (profile.integration_complexity_score >= 8) {
    risk_areas.push("High integration complexity");
  }
  if (profile.technical_maturity_level <= 2) {
    risk_areas.push("Low technical maturity");
  }

  return {
    maturity_level: profile.technical_maturity_level,
    complexity_score: profile.integration_complexity_score,
    debt_score: profile.technical_debt_score,
    security_score: profile.security_posture_score,
    risk_areas,
  };
}
