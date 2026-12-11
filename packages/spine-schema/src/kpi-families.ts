/**
 * KPI Families — Domain-Grouped KPI Contracts
 *
 * Implements Canon 6.1 §46.1 (KPI Families).
 *
 * KPI Families group related KPIs by business domain. Each family defines:
 * - Its member KPI metric keys (referencing ENTERPRISE_KPI_CATALOG)
 * - The entity types it primarily applies to
 * - The signal types it can generate
 * - The work templates it can trigger
 * - Family-level health scoring rules
 * - Cross-family dependencies
 *
 * The KPI Family is the bridge between raw KPI measurements and the
 * Signal → Work execution chain.
 */

import type { KPIDomain } from "./kpi.js";
import type { OperationalSignalType } from "./signal.js";

// ─────────────────────────────────────────────────────────────────────────────
// Family Types
// ─────────────────────────────────────────────────────────────────────────────

export type FamilyHealthRule =
  | "all_achieved" // Family is healthy if ALL member KPIs are achieved
  | "weighted_average" // Family health = weighted average of member KPI statuses
  | "any_breach" // Family is unhealthy if ANY member KPI is breached
  | "critical_path"; // Only critical-path KPIs determine family health

export interface KPIFamilyMember {
  /** Metric key from ENTERPRISE_KPI_CATALOG */
  metric_key: string;
  /** Weight for family-level aggregation (0.0 - 1.0) */
  weight: number;
  /** Whether this KPI is on the critical path for family health */
  critical_path: boolean;
  /** Role this KPI plays in the family */
  role: "leading" | "lagging" | "concurrent";
}

export interface SignalTrigger {
  /** Signal type that can be generated */
  signal_type: OperationalSignalType;
  /** Condition that triggers this signal */
  trigger_condition: string;
  /** Which metric keys contribute to this signal */
  contributing_metrics: string[];
  /** Default severity when triggered */
  default_severity: "critical" | "high" | "medium" | "low";
}

export interface WorkTemplate {
  /** Work type identifier */
  work_type: string;
  /** Human-readable work template name */
  name: string;
  /** Description of when this work template is triggered */
  trigger_description: string;
  /** Signal types that can trigger this work */
  triggering_signals: OperationalSignalType[];
  /** Default priority */
  default_priority: "urgent" | "high" | "medium" | "low";
}

export interface FamilyDependency {
  /** Dependent family key */
  family_key: string;
  /** Nature of the dependency */
  dependency_type: "feeds" | "blocks" | "correlates" | "inversely_correlates";
  /** Description of the dependency */
  description: string;
}

export interface KPIFamilyRegistration {
  /** Unique family key */
  family_key: string;
  /** Family display name */
  name: string;
  /** Business domain */
  domain: KPIDomain;
  /** Family description */
  description: string;
  /** Member KPIs with weights */
  members: KPIFamilyMember[];
  /** Signal types this family can generate */
  signal_triggers: SignalTrigger[];
  /** Work templates this family can trigger */
  work_templates: WorkTemplate[];
  /** Health scoring rule */
  health_rule: FamilyHealthRule;
  /** Cross-family dependencies */
  dependencies: FamilyDependency[];
  /** Primary entity types this family applies to */
  primary_entity_types: string[];
  /** Workbench sections where this family appears */
  workbench_sections: string[];
  /** Default audience for family-level reporting */
  audience: "board" | "executive" | "management" | "operational" | "team";
}

// ─────────────────────────────────────────────────────────────────────────────
// KPI Family Registry
// ─────────────────────────────────────────────────────────────────────────────

export const KPI_FAMILY_REGISTRY: Record<string, KPIFamilyRegistration> = {
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. Executive Family
  // ═══════════════════════════════════════════════════════════════════════════
  executive: {
    family_key: "executive",
    name: "Executive Financial Health",
    domain: "Executive",
    description: "Board-level financial metrics measuring overall business health and efficiency.",
    members: [
      { metric_key: "arr", weight: 0.25, critical_path: true, role: "lagging" },
      { metric_key: "mrr", weight: 0.15, critical_path: true, role: "concurrent" },
      { metric_key: "nrr", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "grr", weight: 0.1, critical_path: true, role: "lagging" },
      { metric_key: "burn_rate", weight: 0.1, critical_path: false, role: "concurrent" },
      { metric_key: "runway", weight: 0.1, critical_path: true, role: "leading" },
      { metric_key: "ebitda_margin", weight: 0.05, critical_path: false, role: "lagging" },
      { metric_key: "magic_number", weight: 0.03, critical_path: false, role: "lagging" },
      { metric_key: "rule_of_40", weight: 0.02, critical_path: false, role: "lagging" },
    ],
    signal_triggers: [
      {
        signal_type: "cash_runway_change",
        trigger_condition: "runway < 6 months",
        contributing_metrics: ["runway", "burn_rate"],
        default_severity: "critical",
      },
      {
        signal_type: "unusual_burn",
        trigger_condition: "burn_rate > 120% of plan",
        contributing_metrics: ["burn_rate"],
        default_severity: "high",
      },
    ],
    work_templates: [
      {
        work_type: "financial_review",
        name: "Financial Health Review",
        trigger_description: "When runway drops below threshold",
        triggering_signals: ["cash_runway_change", "unusual_burn"],
        default_priority: "urgent",
      },
    ],
    health_rule: "critical_path",
    dependencies: [
      {
        family_key: "revenue",
        dependency_type: "feeds",
        description: "Revenue family feeds ARR/MRR into Executive",
      },
      {
        family_key: "customer_success",
        dependency_type: "correlates",
        description: "CS health directly impacts NRR/GRR",
      },
      {
        family_key: "finance",
        dependency_type: "feeds",
        description: "Finance provides burn/runway data",
      },
    ],
    primary_entity_types: ["Organization", "Account"],
    workbench_sections: ["financial_overview", "executive_dashboard", "board_deck"],
    audience: "board",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. Revenue (Sales) Family
  // ═══════════════════════════════════════════════════════════════════════════
  revenue: {
    family_key: "revenue",
    name: "Revenue & Pipeline",
    domain: "Sales",
    description: "Pipeline health, deal velocity, and revenue generation metrics.",
    members: [
      { metric_key: "pipeline_value", weight: 0.2, critical_path: true, role: "leading" },
      { metric_key: "win_rate", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "sales_cycle_days", weight: 0.1, critical_path: false, role: "concurrent" },
      { metric_key: "quota_attainment", weight: 0.15, critical_path: true, role: "lagging" },
      { metric_key: "average_deal_size", weight: 0.1, critical_path: false, role: "lagging" },
      { metric_key: "deal_slippage_rate", weight: 0.1, critical_path: false, role: "leading" },
      { metric_key: "expansion_pipeline", weight: 0.05, critical_path: false, role: "leading" },
      { metric_key: "pipeline_velocity", weight: 0.1, critical_path: true, role: "leading" },
    ],
    signal_triggers: [
      {
        signal_type: "deal_stalled",
        trigger_condition: "deal in stage > 2x average cycle",
        contributing_metrics: ["sales_cycle_days", "pipeline_velocity"],
        default_severity: "high",
      },
      {
        signal_type: "pipeline_drop",
        trigger_condition: "pipeline_value < 80% of target",
        contributing_metrics: ["pipeline_value", "pipeline_velocity"],
        default_severity: "high",
      },
      {
        signal_type: "quota_at_risk",
        trigger_condition: "quota_attainment < 70% at mid-quarter",
        contributing_metrics: ["quota_attainment", "win_rate"],
        default_severity: "critical",
      },
    ],
    work_templates: [
      {
        work_type: "deal_review",
        name: "Deal Review",
        trigger_description: "When deal stalls or is at risk",
        triggering_signals: ["deal_stalled"],
        default_priority: "high",
      },
      {
        work_type: "pipeline_remediation",
        name: "Pipeline Remediation",
        trigger_description: "When pipeline drops below target",
        triggering_signals: ["pipeline_drop", "quota_at_risk"],
        default_priority: "urgent",
      },
    ],
    health_rule: "weighted_average",
    dependencies: [
      {
        family_key: "executive",
        dependency_type: "feeds",
        description: "Revenue feeds ARR/MRR to Executive",
      },
      {
        family_key: "marketing",
        dependency_type: "feeds",
        description: "Marketing feeds pipeline with MQLs/SQLs",
      },
      {
        family_key: "revops",
        dependency_type: "correlates",
        description: "RevOps optimizes revenue efficiency",
      },
    ],
    primary_entity_types: ["Opportunity", "Account", "Lead"],
    workbench_sections: ["pipeline_view", "forecast", "deal_room"],
    audience: "executive",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. RevOps Family
  // ═══════════════════════════════════════════════════════════════════════════
  revops: {
    family_key: "revops",
    name: "Revenue Operations",
    domain: "RevOps",
    description: "Revenue efficiency, forecasting accuracy, and operational leverage.",
    members: [
      { metric_key: "pipeline_coverage", weight: 0.25, critical_path: true, role: "leading" },
      { metric_key: "cac", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "ltv_to_cac", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "forecast_accuracy", weight: 0.15, critical_path: false, role: "lagging" },
      {
        metric_key: "lead_to_opportunity_conversion_rate",
        weight: 0.1,
        critical_path: false,
        role: "leading",
      },
      {
        metric_key: "sales_capacity_utilization",
        weight: 0.1,
        critical_path: false,
        role: "concurrent",
      },
    ],
    signal_triggers: [],
    work_templates: [
      {
        work_type: "forecast_review",
        name: "Forecast Accuracy Review",
        trigger_description: "When forecast accuracy drops",
        triggering_signals: [],
        default_priority: "medium",
      },
    ],
    health_rule: "weighted_average",
    dependencies: [
      {
        family_key: "revenue",
        dependency_type: "feeds",
        description: "Revenue data feeds RevOps metrics",
      },
      {
        family_key: "marketing",
        dependency_type: "feeds",
        description: "Marketing CAC feeds into RevOps",
      },
    ],
    primary_entity_types: ["Opportunity", "Account"],
    workbench_sections: ["forecast", "pipeline_view", "efficiency_dashboard"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. Customer Success Family
  // ═══════════════════════════════════════════════════════════════════════════
  customer_success: {
    family_key: "customer_success",
    name: "Customer Success & Retention",
    domain: "CustomerSuccess",
    description: "Customer health, adoption, renewal risk, and retention metrics.",
    members: [
      {
        metric_key: "customer_health_score",
        weight: 0.25,
        critical_path: true,
        role: "concurrent",
      },
      { metric_key: "renewal_rate", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "time_to_value", weight: 0.15, critical_path: true, role: "leading" },
      { metric_key: "gross_churn_rate", weight: 0.15, critical_path: true, role: "lagging" },
      { metric_key: "net_churn_rate", weight: 0.1, critical_path: true, role: "lagging" },
      { metric_key: "logo_retention_rate", weight: 0.05, critical_path: false, role: "lagging" },
      { metric_key: "csat_score", weight: 0.05, critical_path: false, role: "concurrent" },
      {
        metric_key: "time_to_first_onboarding_milestone",
        weight: 0.05,
        critical_path: false,
        role: "leading",
      },
    ],
    signal_triggers: [
      {
        signal_type: "renewal_risk",
        trigger_condition: "renewal_date < 90d AND health_score < 60",
        contributing_metrics: ["customer_health_score", "renewal_rate"],
        default_severity: "critical",
      },
      {
        signal_type: "customer_health_drop",
        trigger_condition: "health_score dropped > 15 points in 30d",
        contributing_metrics: ["customer_health_score"],
        default_severity: "high",
      },
      {
        signal_type: "usage_decline",
        trigger_condition: "DAU/MAU dropped > 20% in 30d",
        contributing_metrics: ["customer_health_score"],
        default_severity: "medium",
      },
      {
        signal_type: "champion_departure",
        trigger_condition: "champion contact marked inactive",
        contributing_metrics: ["customer_health_score"],
        default_severity: "high",
      },
    ],
    work_templates: [
      {
        work_type: "renewal_intervention",
        name: "Renewal Intervention",
        trigger_description: "When renewal risk signal fires",
        triggering_signals: ["renewal_risk"],
        default_priority: "urgent",
      },
      {
        work_type: "health_recovery",
        name: "Account Health Recovery",
        trigger_description: "When health drops significantly",
        triggering_signals: ["customer_health_drop", "champion_departure"],
        default_priority: "high",
      },
      {
        work_type: "adoption_campaign",
        name: "Adoption Campaign",
        trigger_description: "When usage declines",
        triggering_signals: ["usage_decline"],
        default_priority: "medium",
      },
    ],
    health_rule: "any_breach",
    dependencies: [
      {
        family_key: "executive",
        dependency_type: "feeds",
        description: "CS health feeds NRR/GRR to Executive",
      },
      {
        family_key: "support",
        dependency_type: "correlates",
        description: "Support issues impact CS health",
      },
      {
        family_key: "product",
        dependency_type: "correlates",
        description: "Product adoption drives CS health",
      },
    ],
    primary_entity_types: ["Account", "Subscription"],
    workbench_sections: ["health_dashboard", "renewal_tracker", "account_360"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. Support Family
  // ═══════════════════════════════════════════════════════════════════════════
  support: {
    family_key: "support",
    name: "Customer Support",
    domain: "Support",
    description: "Support efficiency, SLA compliance, and customer effort metrics.",
    members: [
      { metric_key: "sla_compliance", weight: 0.25, critical_path: true, role: "concurrent" },
      { metric_key: "first_response_time_mins", weight: 0.2, critical_path: true, role: "leading" },
      {
        metric_key: "ticket_resolution_time_hrs",
        weight: 0.2,
        critical_path: true,
        role: "concurrent",
      },
      { metric_key: "customer_effort_score", weight: 0.1, critical_path: false, role: "lagging" },
      {
        metric_key: "first_contact_resolution_rate",
        weight: 0.1,
        critical_path: false,
        role: "lagging",
      },
      { metric_key: "backlog_growth_rate", weight: 0.1, critical_path: false, role: "leading" },
      { metric_key: "ticket_reopen_rate", weight: 0.05, critical_path: false, role: "lagging" },
    ],
    signal_triggers: [
      {
        signal_type: "sla_breach",
        trigger_condition: "ticket SLA breached",
        contributing_metrics: ["sla_compliance", "first_response_time_mins"],
        default_severity: "critical",
      },
      {
        signal_type: "support_spike",
        trigger_condition: "ticket volume > 150% of baseline",
        contributing_metrics: ["backlog_growth_rate"],
        default_severity: "high",
      },
    ],
    work_templates: [
      {
        work_type: "incident_remediation",
        name: "Incident Remediation",
        trigger_description: "When SLA breach or support spike detected",
        triggering_signals: ["sla_breach", "support_spike"],
        default_priority: "urgent",
      },
    ],
    health_rule: "any_breach",
    dependencies: [
      {
        family_key: "customer_success",
        dependency_type: "correlates",
        description: "Support quality impacts CS health",
      },
      {
        family_key: "engineering",
        dependency_type: "feeds",
        description: "Engineering resolves underlying issues",
      },
    ],
    primary_entity_types: ["Ticket", "Account"],
    workbench_sections: ["ticket_queue", "sla_dashboard", "support_analytics"],
    audience: "operational",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. Marketing Family
  // ═══════════════════════════════════════════════════════════════════════════
  marketing: {
    family_key: "marketing",
    name: "Marketing & Demand Generation",
    domain: "Marketing",
    description: "Demand generation, campaign performance, and marketing efficiency.",
    members: [
      { metric_key: "mql", weight: 0.2, critical_path: true, role: "leading" },
      { metric_key: "pipeline_generated", weight: 0.25, critical_path: true, role: "leading" },
      { metric_key: "roas", weight: 0.2, critical_path: true, role: "lagging" },
      { metric_key: "cac_payback_months", weight: 0.15, critical_path: false, role: "lagging" },
      {
        metric_key: "sql_to_opportunity_rate",
        weight: 0.1,
        critical_path: false,
        role: "concurrent",
      },
      { metric_key: "cost_per_mql", weight: 0.1, critical_path: false, role: "concurrent" },
    ],
    signal_triggers: [
      {
        signal_type: "campaign_underperformance",
        trigger_condition: "campaign ROI < 50% of target",
        contributing_metrics: ["roas", "pipeline_generated"],
        default_severity: "medium",
      },
    ],
    work_templates: [
      {
        work_type: "campaign_optimization",
        name: "Campaign Optimization",
        trigger_description: "When campaign underperforms",
        triggering_signals: ["campaign_underperformance"],
        default_priority: "medium",
      },
    ],
    health_rule: "weighted_average",
    dependencies: [
      {
        family_key: "revenue",
        dependency_type: "feeds",
        description: "Marketing feeds pipeline to Revenue",
      },
      {
        family_key: "revops",
        dependency_type: "feeds",
        description: "Marketing CAC feeds into RevOps",
      },
    ],
    primary_entity_types: ["Campaign", "Lead"],
    workbench_sections: ["campaign_dashboard", "demand_gen", "attribution"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. Finance Family
  // ═══════════════════════════════════════════════════════════════════════════
  finance: {
    family_key: "finance",
    name: "Finance & Billing",
    domain: "Finance",
    description: "Cash management, collections, margins, and financial operations.",
    members: [
      { metric_key: "dso", weight: 0.25, critical_path: true, role: "lagging" },
      { metric_key: "gross_margin", weight: 0.25, critical_path: true, role: "lagging" },
      { metric_key: "quick_ratio", weight: 0.15, critical_path: true, role: "concurrent" },
      { metric_key: "deferred_revenue", weight: 0.15, critical_path: false, role: "concurrent" },
      { metric_key: "bad_debt_expense_rate", weight: 0.1, critical_path: false, role: "lagging" },
      { metric_key: "gross_churn_rate", weight: 0.1, critical_path: false, role: "lagging" },
    ],
    signal_triggers: [],
    work_templates: [
      {
        work_type: "collections_follow_up",
        name: "Collections Follow-Up",
        trigger_description: "When DSO exceeds target",
        triggering_signals: [],
        default_priority: "high",
      },
    ],
    health_rule: "critical_path",
    dependencies: [
      {
        family_key: "executive",
        dependency_type: "feeds",
        description: "Finance feeds burn/runway to Executive",
      },
      {
        family_key: "customer_success",
        dependency_type: "correlates",
        description: "Churn impacts finance metrics",
      },
    ],
    primary_entity_types: ["Invoice", "Subscription", "Account"],
    workbench_sections: ["billing_dashboard", "collections", "financial_overview"],
    audience: "executive",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. Operations Family
  // ═══════════════════════════════════════════════════════════════════════════
  operations: {
    family_key: "operations",
    name: "Operational Efficiency",
    domain: "Operations",
    description: "Process efficiency, automation, and operational throughput.",
    members: [
      { metric_key: "cycle_time", weight: 0.35, critical_path: true, role: "concurrent" },
      { metric_key: "automation_rate", weight: 0.35, critical_path: false, role: "lagging" },
      {
        metric_key: "reconciliation_match_rate",
        weight: 0.15,
        critical_path: false,
        role: "concurrent",
      },
      {
        metric_key: "context_freshness_seconds",
        weight: 0.15,
        critical_path: true,
        role: "leading",
      },
    ],
    signal_triggers: [],
    work_templates: [],
    health_rule: "weighted_average",
    dependencies: [],
    primary_entity_types: ["Process", "Work", "Task"],
    workbench_sections: ["operations_dashboard", "process_view"],
    audience: "operational",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. Product Family
  // ═══════════════════════════════════════════════════════════════════════════
  product: {
    family_key: "product",
    name: "Product & Adoption",
    domain: "Product",
    description: "Feature adoption, roadmap execution, and product engagement.",
    members: [
      { metric_key: "feature_adoption", weight: 0.3, critical_path: true, role: "concurrent" },
      { metric_key: "roadmap_attainment", weight: 0.25, critical_path: true, role: "lagging" },
      { metric_key: "dau_to_mau_stickiness", weight: 0.2, critical_path: true, role: "concurrent" },
      {
        metric_key: "license_seat_utilization",
        weight: 0.15,
        critical_path: false,
        role: "concurrent",
      },
      {
        metric_key: "time_to_adopt_new_feature_days",
        weight: 0.1,
        critical_path: false,
        role: "leading",
      },
    ],
    signal_triggers: [
      {
        signal_type: "usage_decline",
        trigger_condition: "stickiness ratio dropped > 15%",
        contributing_metrics: ["dau_to_mau_stickiness", "feature_adoption"],
        default_severity: "medium",
      },
    ],
    work_templates: [],
    health_rule: "weighted_average",
    dependencies: [
      {
        family_key: "customer_success",
        dependency_type: "correlates",
        description: "Product adoption drives CS health",
      },
      {
        family_key: "engineering",
        dependency_type: "feeds",
        description: "Engineering delivers product features",
      },
    ],
    primary_entity_types: ["Product", "Feature"],
    workbench_sections: ["product_dashboard", "adoption_tracker", "roadmap"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 10. Engineering Family
  // ═══════════════════════════════════════════════════════════════════════════
  engineering: {
    family_key: "engineering",
    name: "Engineering & Delivery",
    domain: "Engineering",
    description: "DORA metrics, delivery velocity, and engineering quality.",
    members: [
      { metric_key: "deployment_frequency", weight: 0.25, critical_path: true, role: "leading" },
      { metric_key: "change_failure_rate", weight: 0.25, critical_path: true, role: "lagging" },
      { metric_key: "mttr_hours", weight: 0.25, critical_path: true, role: "concurrent" },
      { metric_key: "cycle_time", weight: 0.25, critical_path: true, role: "concurrent" },
    ],
    signal_triggers: [
      {
        signal_type: "deployment_regression",
        trigger_condition: "change_failure_rate > 15% OR MTTR > 4hrs",
        contributing_metrics: ["change_failure_rate", "mttr_hours"],
        default_severity: "critical",
      },
    ],
    work_templates: [
      {
        work_type: "incident_response",
        name: "Incident Response",
        trigger_description: "When deployment regression detected",
        triggering_signals: ["deployment_regression"],
        default_priority: "urgent",
      },
    ],
    health_rule: "any_breach",
    dependencies: [
      {
        family_key: "support",
        dependency_type: "feeds",
        description: "Support escalations drive engineering work",
      },
      {
        family_key: "product",
        dependency_type: "feeds",
        description: "Product roadmap drives engineering priorities",
      },
    ],
    primary_entity_types: ["EngineeringIssue", "Release"],
    workbench_sections: ["engineering_dashboard", "dora_metrics", "release_tracker"],
    audience: "team",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 11. People Family
  // ═══════════════════════════════════════════════════════════════════════════
  people: {
    family_key: "people",
    name: "People & Talent",
    domain: "People",
    description: "Headcount, hiring velocity, and employee retention.",
    members: [
      { metric_key: "headcount", weight: 0.3, critical_path: false, role: "concurrent" },
      { metric_key: "time_to_hire_days", weight: 0.35, critical_path: true, role: "leading" },
      { metric_key: "employee_turnover_rate", weight: 0.35, critical_path: true, role: "lagging" },
    ],
    signal_triggers: [],
    work_templates: [],
    health_rule: "weighted_average",
    dependencies: [],
    primary_entity_types: ["Employee", "Person"],
    workbench_sections: ["people_dashboard", "hiring_tracker"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 12. Legal Family
  // ═══════════════════════════════════════════════════════════════════════════
  legal: {
    family_key: "legal",
    name: "Legal & Compliance",
    domain: "Legal",
    description: "Contract lifecycle, compliance, and legal operations.",
    members: [
      {
        metric_key: "contract_cycle_time_days",
        weight: 0.4,
        critical_path: true,
        role: "concurrent",
      },
      { metric_key: "redline_turnaround_days", weight: 0.3, critical_path: false, role: "leading" },
      {
        metric_key: "ai_proposal_acceptance_rate",
        weight: 0.3,
        critical_path: false,
        role: "lagging",
      },
    ],
    signal_triggers: [
      {
        signal_type: "contract_renewal_due",
        trigger_condition: "contract renewal < 60 days",
        contributing_metrics: ["contract_cycle_time_days"],
        default_severity: "medium",
      },
      {
        signal_type: "security_or_compliance_exception",
        trigger_condition: "compliance status != compliant",
        contributing_metrics: [],
        default_severity: "high",
      },
    ],
    work_templates: [
      {
        work_type: "contract_review",
        name: "Contract Review",
        trigger_description: "When renewal is due",
        triggering_signals: ["contract_renewal_due"],
        default_priority: "medium",
      },
    ],
    health_rule: "weighted_average",
    dependencies: [
      {
        family_key: "revenue",
        dependency_type: "feeds",
        description: "Revenue deals generate contracts",
      },
    ],
    primary_entity_types: ["Contract"],
    workbench_sections: ["contract_tracker", "compliance_dashboard"],
    audience: "management",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // 13. Platform Family
  // ═══════════════════════════════════════════════════════════════════════════
  platform: {
    family_key: "platform",
    name: "Platform & Infrastructure",
    domain: "Platform",
    description: "Connector health, sync reliability, and platform capabilities.",
    members: [
      { metric_key: "sync_success_rate", weight: 0.35, critical_path: true, role: "concurrent" },
      {
        metric_key: "capability_availability",
        weight: 0.35,
        critical_path: true,
        role: "concurrent",
      },
      {
        metric_key: "context_freshness_seconds",
        weight: 0.15,
        critical_path: true,
        role: "leading",
      },
      {
        metric_key: "unresolved_signal_backlog",
        weight: 0.15,
        critical_path: false,
        role: "lagging",
      },
    ],
    signal_triggers: [],
    work_templates: [],
    health_rule: "any_breach",
    dependencies: [],
    primary_entity_types: ["Workspace"],
    workbench_sections: ["platform_console", "connector_health"],
    audience: "operational",
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────────────────────────────────────────────

/** Get all KPI families for a given domain */
export function getFamiliesByDomain(domain: KPIDomain): KPIFamilyRegistration[] {
  return Object.values(KPI_FAMILY_REGISTRY).filter((f) => f.domain === domain);
}

/** Get the family that owns a given metric key */
export function getFamilyForMetric(metricKey: string): KPIFamilyRegistration | undefined {
  return Object.values(KPI_FAMILY_REGISTRY).find((f) =>
    f.members.some((m) => m.metric_key === metricKey)
  );
}

/** Get all signal types a family can generate */
export function getFamilySignalTypes(familyKey: string): string[] {
  const family = KPI_FAMILY_REGISTRY[familyKey];
  if (!family) return [];
  return family.signal_triggers.map((t) => t.signal_type);
}

/** Get all work templates triggered by a family's signals */
export function getFamilyWorkTemplates(familyKey: string): WorkTemplate[] {
  const family = KPI_FAMILY_REGISTRY[familyKey];
  if (!family) return [];
  return family.work_templates;
}

/** Get all metric keys across all families (deduplicated) */
export function getAllFamilyMetricKeys(): string[] {
  const keys = new Set<string>();
  for (const family of Object.values(KPI_FAMILY_REGISTRY)) {
    for (const member of family.members) {
      keys.add(member.metric_key);
    }
  }
  return Array.from(keys);
}

/** Get critical-path metric keys for a family */
export function getCriticalPathMetrics(familyKey: string): string[] {
  const family = KPI_FAMILY_REGISTRY[familyKey];
  if (!family) return [];
  return family.members.filter((m) => m.critical_path).map((m) => m.metric_key);
}
