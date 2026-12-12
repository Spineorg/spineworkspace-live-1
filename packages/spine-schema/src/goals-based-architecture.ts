/**
 * Goals-based organization architecture — logical contracts (v2 §6.2–6.3).
 * Maps to Neon tables in sql-migrations/107_goals_based_organization.sql.
 */

export type OperatingProfileCategory = "product" | "services";

export type GoalLifecycleState =
  | "draft"
  | "active"
  | "paused"
  | "reviewed"
  | "completed"
  | "retired";

export type MeasurementQualityStatus =
  | "valid"
  | "partial"
  | "stale"
  | "conflicted"
  | "unavailable"
  | "provisional";

export type GoalEvaluationResult =
  | "on_track"
  | "at_risk"
  | "breached"
  | "achieved"
  | "unmeasurable"
  | "unknown";

export interface OrganizationOperatingProfile {
  profile_id: string;
  tenant_id: string;
  version: number;
  primary_category: OperatingProfileCategory;
  active_categories: OperatingProfileCategory[];
  industry?: string;
  offering_label?: string;
  commercial_model?: string;
  delivery_model?: string;
  template_version?: string;
  effective_from: string;
  effective_to?: string;
  owner_id: string;
  approved_by?: string;
  approved_at?: string;
  change_reason?: string;
  created_at: string;
  updated_at: string;
}

export interface OrganizationObjective {
  objective_id: string;
  tenant_id: string;
  profile_version: number;
  title: string;
  description?: string;
  owner_id: string;
  scope: "organization" | "customer" | "unit";
  scope_ref?: string;
  time_horizon?: string;
  parent_objective_id?: string;
  lifecycle_state: GoalLifecycleState;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface OrganizationGoal {
  goal_id: string;
  tenant_id: string;
  objective_id: string;
  profile_version: number;
  title: string;
  description?: string;
  owner_id: string;
  account_id?: string;
  entity_refs?: Record<string, string>;
  period_start?: string;
  period_end?: string;
  success_criteria?: string;
  lifecycle_state: GoalLifecycleState;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MetricDefinitionRecord {
  metric_id: string;
  definition_version: number;
  tenant_id: string;
  metric_key: string;
  name: string;
  applicable_operating_profiles: OperatingProfileCategory[];
  entity_type?: string;
  formula_or_aggregation: string;
  output_unit: string;
  direction: "higher_is_better" | "lower_is_better" | "target_range" | "milestone";
  owner_id?: string;
  effective_from: string;
  effective_to?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MetricSourceBinding {
  binding_id: string;
  tenant_id: string;
  metric_id: string;
  definition_version: number;
  binding_version: number;
  canonical_field_paths: string[];
  source_system?: string;
  source_authority_rule?: string;
  filters?: Record<string, unknown>;
  refresh_expectation?: string;
  lifecycle_state: "proposed" | "active" | "revoked";
  created_at: string;
  updated_at: string;
}

export interface GoalMetricTarget {
  target_id: string;
  tenant_id: string;
  goal_id: string;
  goal_version: number;
  metric_id: string;
  definition_version: number;
  baseline_value?: number;
  target_value?: number;
  range_min?: number;
  range_max?: number;
  direction: "higher_is_better" | "lower_is_better" | "target_range" | "milestone";
  evaluation_window?: string;
  due_date?: string;
  required: boolean;
  contribution_weight?: number;
  owner_id: string;
  approver_id?: string;
  effective_version: number;
  change_reason?: string;
  created_at: string;
  updated_at: string;
}

export interface MetricObservation {
  observation_id: string;
  tenant_id: string;
  metric_id: string;
  definition_version: number;
  binding_version: number;
  goal_id?: string;
  account_id?: string;
  scope_refs?: Record<string, string>;
  period_start?: string;
  period_end?: string;
  value?: number;
  numerator?: number;
  denominator?: number;
  unit: string;
  quality_status: MeasurementQualityStatus;
  kpi_record_id?: string;
  source_versions?: Record<string, string>;
  evidence_refs?: string[];
  calculated_at: string;
  supersedes_observation_id?: string;
  trace_id?: string;
}

export interface GoalEvaluation {
  evaluation_id: string;
  tenant_id: string;
  goal_id: string;
  goal_version: number;
  target_id: string;
  target_version: number;
  observation_id?: string;
  result: GoalEvaluationResult;
  progress?: number;
  explanation?: string;
  missing_requirements?: string[];
  evaluated_at: string;
  evaluation_rule_version: string;
  supersedes_evaluation_id?: string;
  trace_id?: string;
}

export interface ContributionLink {
  link_id: string;
  tenant_id: string;
  from_goal_id: string;
  to_ref_type: "goal" | "work" | "initiative" | "commitment";
  to_ref_id: string;
  link_type: "contributes_to" | "measures" | "depends_on" | "correlated_with";
  owner_id?: string;
  rollup_rule?: string;
  created_at: string;
}

export interface OutcomeEvidence {
  evidence_id: string;
  tenant_id: string;
  category: string;
  scope_ref?: string;
  work_id?: string;
  goal_id?: string;
  source_system?: string;
  source_record_id?: string;
  provenance?: Record<string, unknown>;
  recorded_at: string;
}

export interface GoalRemeasurementOutboxEvent {
  event_id: string;
  tenant_id: string;
  goal_id?: string;
  metric_id?: string;
  account_id?: string;
  window_start?: string;
  window_end?: string;
  reason: "reconciliation" | "backfill" | "binding_change" | "manual";
  payload?: Record<string, unknown>;
  created_at: string;
  processed_at?: string;
}

/** Starter template keys aligned with v2 §6.5–6.6 (catalog only). */
export const PRODUCT_STARTER_METRIC_KEYS = [
  "activation_rate",
  "time_to_value",
  "product_adoption",
  "gross_net_recurring_retention",
  "customer_commitment_attainment",
  "technical_reliability",
] as const;

export const SERVICES_STARTER_METRIC_KEYS = [
  "on_time_milestone_acceptance",
  "delivery_cycle_time",
  "billable_utilization",
  "engagement_margin",
  "effort_scope_variance",
  "service_commitment_attainment",
] as const;

export interface StarterKpiDefinition {
  metricKey: string;
  name: string;
  formula: string;
  outputUnit: string;
  direction: "higher_is_better" | "lower_is_better" | "target_range" | "milestone";
  defaultBaseline: number;
  defaultTarget: number;
  goalTitle: string;
  goalDescription: string;
}

export const PRODUCT_OPERATING_PROFILE_METADATA = {
  category: "product" as const,
  operatingFlow: "Discover demand → build/release → acquire → onboard → adopt → retain/expand",
  primaryEntities: [
    "Product",
    "Feature / Release",
    "Account / Customer",
    "Subscription / Entitlement",
    "Usage / Adoption Signal",
    "Renewal / Expansion Opportunity",
    "Technical Onboarding / Blocker",
  ],
  starterKpis: [
    {
      metricKey: "activation_rate",
      name: "Activation rate",
      formula: "canonical_cohort_activation",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.2,
      defaultTarget: 0.6,
      goalTitle: "Increase account activation rate",
      goalDescription: "Improve percentage of onboarded accounts achieving first core value event.",
    },
    {
      metricKey: "time_to_value",
      name: "Time to value",
      formula: "elapsed_days_to_value_milestone",
      outputUnit: "days",
      direction: "lower_is_better",
      defaultBaseline: 60,
      defaultTarget: 14,
      goalTitle: "Reduce time to initial customer value",
      goalDescription: "Compress calendar days between contract start and verified product adoption.",
    },
    {
      metricKey: "product_adoption",
      name: "Product adoption",
      formula: "active_user_ratio_over_entitlement",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.4,
      defaultTarget: 0.8,
      goalTitle: "Drive core feature adoption",
      goalDescription: "Increase active monthly seats relative to provisioned entitlements.",
    },
    {
      metricKey: "gross_net_recurring_retention",
      name: "Gross/net recurring retention",
      formula: "cohort_retention_arr_ratio",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.9,
      defaultTarget: 1.15,
      goalTitle: "Maximize net revenue retention",
      goalDescription: "Sustain expansion and mitigate churn across mature subscription cohorts.",
    },
    {
      metricKey: "customer_commitment_attainment",
      name: "Customer commitment attainment",
      formula: "accepted_commitments_over_due",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.7,
      defaultTarget: 0.95,
      goalTitle: "Fulfill customer commitments on time",
      goalDescription: "Deliver agreed feature, integration, and SLA obligations on schedule.",
    },
    {
      metricKey: "technical_reliability",
      name: "Technical reliability",
      formula: "successful_requests_over_total",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.99,
      defaultTarget: 0.999,
      goalTitle: "Maintain high service availability and SLOs",
      goalDescription: "Ensure platform uptime, low error rates, and rapid incident recovery.",
    },
  ] as StarterKpiDefinition[],
};

export const SERVICES_OPERATING_PROFILE_METADATA = {
  category: "services" as const,
  operatingFlow: "Qualify → scope/propose → contract → staff → deliver → accept → invoice/collect → extend",
  primaryEntities: [
    "Client / Account",
    "Statement of Work / Contract",
    "Engagement / Project",
    "Milestone / Deliverable",
    "Resource / Capacity Plan",
    "Risk / Dependency / Change Request",
    "Acceptance / Billing Event",
  ],
  starterKpis: [
    {
      metricKey: "on_time_milestone_acceptance",
      name: "On-time milestone acceptance",
      formula: "accepted_milestones_over_due",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.75,
      defaultTarget: 0.95,
      goalTitle: "Deliver milestone outcomes on schedule",
      goalDescription: "Secure formal client acceptance for deliverables by contractual target dates.",
    },
    {
      metricKey: "delivery_cycle_time",
      name: "Delivery cycle time",
      formula: "elapsed_days_start_to_acceptance",
      outputUnit: "days",
      direction: "lower_is_better",
      defaultBaseline: 90,
      defaultTarget: 45,
      goalTitle: "Compress engagement delivery cycle time",
      goalDescription: "Accelerate phase completion and milestone sign-off without quality defect.",
    },
    {
      metricKey: "billable_utilization",
      name: "Billable utilization",
      formula: "billable_hours_over_capacity",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.65,
      defaultTarget: 0.82,
      goalTitle: "Optimize team billable utilization",
      goalDescription: "Maintain balanced practitioner utilization against standard working capacity.",
    },
    {
      metricKey: "engagement_margin",
      name: "Engagement margin",
      formula: "recognized_revenue_minus_cost_over_revenue",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.3,
      defaultTarget: 0.5,
      goalTitle: "Maintain healthy engagement gross margins",
      goalDescription: "Ensure realized project revenue covers loaded delivery costs with target margin.",
    },
    {
      metricKey: "effort_scope_variance",
      name: "Effort/scope variance",
      formula: "actual_effort_over_budgeted_baseline",
      outputUnit: "ratio",
      direction: "lower_is_better",
      defaultBaseline: 1.25,
      defaultTarget: 1.05,
      goalTitle: "Minimize effort and scope creep",
      goalDescription: "Keep actual billable hours and expenses within approved statement-of-work baseline.",
    },
    {
      metricKey: "service_commitment_attainment",
      name: "Service commitment attainment",
      formula: "fulfilled_commitments_over_due",
      outputUnit: "ratio",
      direction: "higher_is_better",
      defaultBaseline: 0.8,
      defaultTarget: 0.98,
      goalTitle: "Fulfill SLA and delivery commitments",
      goalDescription: "Meet contractual response, resolution, and quality commitments for consulting accounts.",
    },
  ] as StarterKpiDefinition[],
};
