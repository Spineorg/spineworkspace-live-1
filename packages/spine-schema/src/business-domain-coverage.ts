/**
 * Business Domain Coverage Registry
 *
 * Implements Canon 6.1 §D (Business Domain Coverage, Section 20).
 *
 * Each of the 13 business domains is registered as a runtime object that
 * describes:
 * - Which canonical objects the domain owns
 * - Which KPI families the domain uses
 * - Which signal types the domain generates
 * - Which workbench sections the domain populates
 * - Which capabilities the domain requires
 * - The domain's read/write precedence for shared fields
 *
 * This registry drives:
 * - Projection engine (which fields to project per domain lens)
 * - Workbench configuration (which sections to show per role)
 * - Connector mapping (which fields each connector provides per domain)
 * - Authority resolution (who can write which fields)
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type DomainKey =
  | "Executive"
  | "Sales"
  | "RevOps"
  | "CustomerSuccess"
  | "Support"
  | "Marketing"
  | "Finance"
  | "Operations"
  | "Product"
  | "Engineering"
  | "People"
  | "Legal"
  | "Platform";

export type DomainAuthority = "read" | "write" | "read_write" | "none";

export interface DomainObjectOwnership {
  /** Canonical object type */
  object_type: string;
  /** Domain's authority over this object */
  authority: DomainAuthority;
  /** Fields this domain owns (can write) */
  owned_fields: string[];
  /** Fields this domain reads but cannot write */
  read_only_fields: string[];
}

export interface DomainKPIMapping {
  /** KPI family key */
  family_key: string;
  /** Metric keys this domain consumes */
  consumed_metrics: string[];
  /** Metric keys this domain produces */
  produced_metrics: string[];
}

export interface DomainSignalMapping {
  /** Signal type */
  signal_type: string;
  /** Whether this domain generates this signal */
  generates: boolean;
  /** Whether this domain consumes (acts on) this signal */
  consumes: boolean;
}

export interface DomainCapability {
  /** Capability identifier */
  capability_id: string;
  /** Capability name */
  name: string;
  /** Description */
  description: string;
  /** Whether this capability requires human approval */
  requires_approval: boolean;
}

export interface DomainWorkbenchSection {
  /** Section identifier */
  section_id: string;
  /** Section display name */
  name: string;
  /** Section type */
  section_type: "dashboard" | "list" | "detail" | "form" | "chart" | "timeline";
  /** Primary object types displayed in this section */
  primary_objects: string[];
  /** KPI metrics displayed in this section */
  displayed_kpis: string[];
}

export interface DomainConnectorRequirement {
  /** Connector type that provides data for this domain */
  connector_type: string;
  /** Fields this connector provides */
  provided_fields: string[];
  /** Whether this connector is required for the domain to function */
  required: boolean;
}

export interface DomainCoverageRegistration {
  /** Domain key */
  domain_key: DomainKey;
  /** Human-readable domain name */
  name: string;
  /** Domain description */
  description: string;
  /** Primary business owner role */
  owner_role: string;
  /** Canonical objects this domain owns or operates on */
  object_ownerships: DomainObjectOwnership[];
  /** KPI mappings */
  kpi_mappings: DomainKPIMapping[];
  /** Signal mappings */
  signal_mappings: DomainSignalMapping[];
  /** Capabilities this domain requires */
  capabilities: DomainCapability[];
  /** Workbench sections this domain populates */
  workbench_sections: DomainWorkbenchSection[];
  /** Connector requirements */
  connector_requirements: DomainConnectorRequirement[];
  /** Other domains this domain depends on */
  depends_on: DomainKey[];
  /** Other domains that depend on this domain */
  depended_by: DomainKey[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain Coverage Registry
// ─────────────────────────────────────────────────────────────────────────────

export const DOMAIN_COVERAGE_REGISTRY: Record<DomainKey, DomainCoverageRegistration> = {
  // ═══════════════════════════════════════════════════════════════════════════
  // Executive
  // ═══════════════════════════════════════════════════════════════════════════
  Executive: {
    domain_key: "Executive",
    name: "Executive & Strategy",
    description: "Board-level strategic metrics, OKRs, and cross-functional health.",
    owner_role: "CEO/CRO/CFO",
    object_ownerships: [
      {
        object_type: "Organization",
        authority: "read_write",
        owned_fields: ["legal_name", "annual_revenue", "employee_count"],
        read_only_fields: [],
      },
      {
        object_type: "Objective",
        authority: "read_write",
        owned_fields: ["objective_name", "target", "strategic_priority", "deadline"],
        read_only_fields: ["actual", "variance"],
      },
      {
        object_type: "Outcome",
        authority: "read",
        owned_fields: [],
        read_only_fields: ["outcome_name", "measured_value", "verification_state"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "executive",
        consumed_metrics: [
          "arr",
          "mrr",
          "nrr",
          "grr",
          "burn_rate",
          "runway",
          "ebitda_margin",
          "magic_number",
          "rule_of_40",
        ],
        produced_metrics: [],
      },
    ],
    signal_mappings: [
      { signal_type: "cash_runway_change", generates: false, consumes: true },
      { signal_type: "unusual_burn", generates: false, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "exec_view_board_deck",
        name: "View Board Deck",
        description: "Access board-level summary",
        requires_approval: false,
      },
      {
        capability_id: "exec_approve_budget",
        name: "Approve Budget",
        description: "Authorize budget changes",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "executive_dashboard",
        name: "Executive Dashboard",
        section_type: "dashboard",
        primary_objects: ["Organization", "Objective"],
        displayed_kpis: ["arr", "nrr", "runway", "rule_of_40"],
      },
      {
        section_id: "board_deck",
        name: "Board Deck",
        section_type: "chart",
        primary_objects: ["Organization"],
        displayed_kpis: ["arr", "mrr", "nrr", "burn_rate", "runway"],
      },
    ],
    connector_requirements: [],
    depends_on: ["Sales", "Finance", "CustomerSuccess"],
    depended_by: [],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Sales
  // ═══════════════════════════════════════════════════════════════════════════
  Sales: {
    domain_key: "Sales",
    name: "Sales & Pipeline",
    description: "Pipeline management, deal execution, and revenue generation.",
    owner_role: "VP Sales / AE",
    object_ownerships: [
      {
        object_type: "Opportunity",
        authority: "read_write",
        owned_fields: [
          "opportunity_name",
          "amount",
          "stage",
          "probability",
          "expected_close_date",
          "next_step",
          "competitor",
          "loss_reason",
        ],
        read_only_fields: [],
      },
      {
        object_type: "Lead",
        authority: "read_write",
        owned_fields: [
          "lead_name",
          "lead_source",
          "lead_status",
          "qualification_status",
          "owner_id",
        ],
        read_only_fields: ["score"],
      },
      {
        object_type: "Account",
        authority: "read_write",
        owned_fields: ["account_name", "account_type", "segment", "owner_id"],
        read_only_fields: ["health_score", "arr", "mrr"],
      },
      {
        object_type: "Contact",
        authority: "read_write",
        owned_fields: ["first_name", "last_name", "email", "title", "is_decision_maker"],
        read_only_fields: [],
      },
      {
        object_type: "Interaction",
        authority: "read_write",
        owned_fields: ["interaction_type", "subject", "direction", "summary"],
        read_only_fields: ["sentiment_score"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "revenue",
        consumed_metrics: [
          "pipeline_value",
          "win_rate",
          "sales_cycle_days",
          "quota_attainment",
          "average_deal_size",
          "deal_slippage_rate",
          "expansion_pipeline",
          "pipeline_velocity",
        ],
        produced_metrics: [
          "pipeline_value",
          "win_rate",
          "sales_cycle_days",
          "quota_attainment",
          "average_deal_size",
        ],
      },
    ],
    signal_mappings: [
      { signal_type: "deal_stalled", generates: true, consumes: true },
      { signal_type: "pipeline_drop", generates: true, consumes: true },
      { signal_type: "quota_at_risk", generates: true, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "sales_create_opportunity",
        name: "Create Opportunity",
        description: "Create a new deal",
        requires_approval: false,
      },
      {
        capability_id: "sales_update_stage",
        name: "Update Deal Stage",
        description: "Move deal through pipeline",
        requires_approval: false,
      },
      {
        capability_id: "sales_send_proposal",
        name: "Send Proposal",
        description: "Generate and send proposal",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "pipeline_view",
        name: "Pipeline View",
        section_type: "list",
        primary_objects: ["Opportunity"],
        displayed_kpis: ["pipeline_value", "win_rate", "pipeline_velocity"],
      },
      {
        section_id: "forecast",
        name: "Forecast",
        section_type: "chart",
        primary_objects: ["Opportunity"],
        displayed_kpis: ["pipeline_value", "quota_attainment", "forecast_accuracy"],
      },
      {
        section_id: "deal_room",
        name: "Deal Room",
        section_type: "detail",
        primary_objects: ["Opportunity", "Contact", "Interaction"],
        displayed_kpis: ["sales_cycle_days", "win_rate"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "crm",
        provided_fields: [
          "opportunity_name",
          "amount",
          "stage",
          "probability",
          "close_date",
          "account_name",
        ],
        required: true,
      },
    ],
    depends_on: ["Marketing"],
    depended_by: ["Executive", "RevOps", "Finance"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // RevOps
  // ═══════════════════════════════════════════════════════════════════════════
  RevOps: {
    domain_key: "RevOps",
    name: "Revenue Operations",
    description: "Revenue efficiency, forecasting accuracy, and operational leverage.",
    owner_role: "VP RevOps",
    object_ownerships: [
      {
        object_type: "Opportunity",
        authority: "read",
        owned_fields: [],
        read_only_fields: ["amount", "stage", "probability", "forecast_category"],
      },
      {
        object_type: "Account",
        authority: "read",
        owned_fields: [],
        read_only_fields: ["arr", "mrr", "segment"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "revops",
        consumed_metrics: [
          "pipeline_coverage",
          "cac",
          "ltv_to_cac",
          "forecast_accuracy",
          "lead_to_opportunity_conversion_rate",
          "sales_capacity_utilization",
        ],
        produced_metrics: ["pipeline_coverage", "forecast_accuracy"],
      },
    ],
    signal_mappings: [],
    capabilities: [
      {
        capability_id: "revops_adjust_forecast",
        name: "Adjust Forecast",
        description: "Override forecast category",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "efficiency_dashboard",
        name: "Efficiency Dashboard",
        section_type: "dashboard",
        primary_objects: ["Opportunity", "Account"],
        displayed_kpis: ["pipeline_coverage", "cac", "ltv_to_cac", "forecast_accuracy"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "crm",
        provided_fields: ["forecast_category", "pipeline_value"],
        required: true,
      },
    ],
    depends_on: ["Sales", "Marketing"],
    depended_by: ["Executive"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CustomerSuccess
  // ═══════════════════════════════════════════════════════════════════════════
  CustomerSuccess: {
    domain_key: "CustomerSuccess",
    name: "Customer Success",
    description: "Customer health, adoption, renewal management, and retention.",
    owner_role: "VP CS / CSM",
    object_ownerships: [
      {
        object_type: "Account",
        authority: "read_write",
        owned_fields: [
          "health_score",
          "health_category",
          "churn_risk_score",
          "csm_id",
          "executive_sponsor_id",
          "renewal_date",
        ],
        read_only_fields: ["arr", "mrr"],
      },
      {
        object_type: "Subscription",
        authority: "read",
        owned_fields: [],
        read_only_fields: ["mrr", "arr", "status", "current_period_end"],
      },
      {
        object_type: "Interaction",
        authority: "read_write",
        owned_fields: ["sentiment_score", "summary"],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "customer_success",
        consumed_metrics: [
          "customer_health_score",
          "renewal_rate",
          "time_to_value",
          "gross_churn_rate",
          "net_churn_rate",
          "logo_retention_rate",
          "csat_score",
          "time_to_first_onboarding_milestone",
        ],
        produced_metrics: ["customer_health_score", "time_to_value", "csat_score"],
      },
    ],
    signal_mappings: [
      { signal_type: "renewal_risk", generates: true, consumes: true },
      { signal_type: "customer_health_drop", generates: true, consumes: true },
      { signal_type: "usage_decline", generates: true, consumes: true },
      { signal_type: "champion_departure", generates: true, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "cs_update_health",
        name: "Update Health Score",
        description: "Manually adjust health score",
        requires_approval: false,
      },
      {
        capability_id: "cs_schedule_qbr",
        name: "Schedule QBR",
        description: "Schedule quarterly business review",
        requires_approval: false,
      },
      {
        capability_id: "cs_create_success_plan",
        name: "Create Success Plan",
        description: "Create account success plan",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "health_dashboard",
        name: "Health Dashboard",
        section_type: "dashboard",
        primary_objects: ["Account"],
        displayed_kpis: ["customer_health_score", "renewal_rate", "gross_churn_rate"],
      },
      {
        section_id: "renewal_tracker",
        name: "Renewal Tracker",
        section_type: "list",
        primary_objects: ["Account", "Subscription"],
        displayed_kpis: ["renewal_rate", "nrr", "grr"],
      },
      {
        section_id: "account_360",
        name: "Account 360",
        section_type: "detail",
        primary_objects: ["Account", "Opportunity", "Ticket", "Interaction"],
        displayed_kpis: ["customer_health_score", "csat_score", "time_to_value"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "crm",
        provided_fields: ["health_score", "renewal_date", "csm_id"],
        required: true,
      },
      {
        connector_type: "product_analytics",
        provided_fields: ["active_users_30d", "dau_to_mau_ratio", "feature_adoption_rate"],
        required: false,
      },
    ],
    depends_on: ["Sales", "Support", "Product"],
    depended_by: ["Executive"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Support
  // ═══════════════════════════════════════════════════════════════════════════
  Support: {
    domain_key: "Support",
    name: "Customer Support",
    description: "Ticket management, SLA compliance, and incident response.",
    owner_role: "VP Support / Support Lead",
    object_ownerships: [
      {
        object_type: "Ticket",
        authority: "read_write",
        owned_fields: [
          "subject",
          "status",
          "priority",
          "severity",
          "category",
          "assignee_id",
          "sla_status",
          "sentiment",
          "escalation_status",
          "root_cause",
        ],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "support",
        consumed_metrics: [
          "sla_compliance",
          "first_response_time_mins",
          "ticket_resolution_time_hrs",
          "customer_effort_score",
          "first_contact_resolution_rate",
          "backlog_growth_rate",
          "ticket_reopen_rate",
        ],
        produced_metrics: [
          "sla_compliance",
          "first_response_time_mins",
          "ticket_resolution_time_hrs",
          "first_contact_resolution_rate",
        ],
      },
    ],
    signal_mappings: [
      { signal_type: "sla_breach", generates: true, consumes: true },
      { signal_type: "support_spike", generates: true, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "support_escalate",
        name: "Escalate Ticket",
        description: "Escalate to higher tier",
        requires_approval: false,
      },
      {
        capability_id: "support_create_ticket",
        name: "Create Ticket",
        description: "Create support ticket",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "ticket_queue",
        name: "Ticket Queue",
        section_type: "list",
        primary_objects: ["Ticket"],
        displayed_kpis: ["sla_compliance", "backlog_growth_rate"],
      },
      {
        section_id: "sla_dashboard",
        name: "SLA Dashboard",
        section_type: "dashboard",
        primary_objects: ["Ticket"],
        displayed_kpis: [
          "sla_compliance",
          "first_response_time_mins",
          "ticket_resolution_time_hrs",
        ],
      },
    ],
    connector_requirements: [
      {
        connector_type: "support",
        provided_fields: ["ticket_number", "subject", "status", "priority", "sla_due_at"],
        required: true,
      },
    ],
    depends_on: [],
    depended_by: ["CustomerSuccess", "Engineering"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Marketing
  // ═══════════════════════════════════════════════════════════════════════════
  Marketing: {
    domain_key: "Marketing",
    name: "Marketing & Demand Generation",
    description: "Campaign management, lead generation, and marketing attribution.",
    owner_role: "VP Marketing / CMO",
    object_ownerships: [
      {
        object_type: "Campaign",
        authority: "read_write",
        owned_fields: [
          "campaign_name",
          "campaign_type",
          "status",
          "budget",
          "spend",
          "start_date",
          "end_date",
        ],
        read_only_fields: [
          "leads_generated",
          "mql_generated",
          "pipeline_generated",
          "revenue_attributed",
        ],
      },
      {
        object_type: "Lead",
        authority: "read_write",
        owned_fields: ["lead_name", "lead_source", "lead_status", "score", "campaign_id"],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "marketing",
        consumed_metrics: [
          "mql",
          "pipeline_generated",
          "roas",
          "cac_payback_months",
          "sql_to_opportunity_rate",
          "cost_per_mql",
        ],
        produced_metrics: ["mql", "pipeline_generated", "roas", "cost_per_mql"],
      },
    ],
    signal_mappings: [
      { signal_type: "campaign_underperformance", generates: true, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "mkt_launch_campaign",
        name: "Launch Campaign",
        description: "Launch marketing campaign",
        requires_approval: true,
      },
      {
        capability_id: "mkt_adjust_budget",
        name: "Adjust Budget",
        description: "Reallocate campaign budget",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "campaign_dashboard",
        name: "Campaign Dashboard",
        section_type: "dashboard",
        primary_objects: ["Campaign"],
        displayed_kpis: ["mql", "pipeline_generated", "roas"],
      },
      {
        section_id: "demand_gen",
        name: "Demand Generation",
        section_type: "chart",
        primary_objects: ["Lead", "Campaign"],
        displayed_kpis: ["mql", "cost_per_mql", "sql_to_opportunity_rate"],
      },
      {
        section_id: "attribution",
        name: "Attribution",
        section_type: "chart",
        primary_objects: ["Campaign", "Opportunity"],
        displayed_kpis: ["pipeline_generated", "revenue_attributed", "roas"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "marketing_automation",
        provided_fields: ["campaign_name", "leads_generated", "mql", "spend"],
        required: true,
      },
    ],
    depends_on: [],
    depended_by: ["Sales", "RevOps"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Finance
  // ═══════════════════════════════════════════════════════════════════════════
  Finance: {
    domain_key: "Finance",
    name: "Finance & Billing",
    description: "Cash management, invoicing, collections, and financial reporting.",
    owner_role: "CFO / Finance Lead",
    object_ownerships: [
      {
        object_type: "Invoice",
        authority: "read_write",
        owned_fields: ["invoice_number", "status", "amount", "invoice_date", "due_date", "paid_at"],
        read_only_fields: [],
      },
      {
        object_type: "Subscription",
        authority: "read_write",
        owned_fields: ["mrr", "arr", "status", "billing_interval"],
        read_only_fields: [],
      },
      {
        object_type: "Order",
        authority: "read_write",
        owned_fields: ["order_number", "status", "total_amount", "order_date"],
        read_only_fields: [],
      },
      {
        object_type: "Account",
        authority: "read",
        owned_fields: [],
        read_only_fields: ["arr", "mrr", "payment_status"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "finance",
        consumed_metrics: [
          "dso",
          "gross_margin",
          "quick_ratio",
          "deferred_revenue",
          "bad_debt_expense_rate",
          "gross_churn_rate",
        ],
        produced_metrics: ["dso", "gross_margin", "deferred_revenue", "bad_debt_expense_rate"],
      },
    ],
    signal_mappings: [],
    capabilities: [
      {
        capability_id: "finance_send_invoice",
        name: "Send Invoice",
        description: "Issue invoice",
        requires_approval: false,
      },
      {
        capability_id: "finance_send_dunning",
        name: "Send Dunning",
        description: "Send payment reminder",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "billing_dashboard",
        name: "Billing Dashboard",
        section_type: "dashboard",
        primary_objects: ["Invoice", "Subscription"],
        displayed_kpis: ["dso", "gross_margin", "deferred_revenue"],
      },
      {
        section_id: "collections",
        name: "Collections",
        section_type: "list",
        primary_objects: ["Invoice", "Account"],
        displayed_kpis: ["dso", "bad_debt_expense_rate"],
      },
      {
        section_id: "financial_overview",
        name: "Financial Overview",
        section_type: "dashboard",
        primary_objects: ["Invoice", "Subscription", "Account"],
        displayed_kpis: ["dso", "gross_margin", "quick_ratio"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "billing",
        provided_fields: ["invoice_number", "amount", "status", "due_date", "paid_at"],
        required: true,
      },
    ],
    depends_on: ["Sales"],
    depended_by: ["Executive"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Operations
  // ═══════════════════════════════════════════════════════════════════════════
  Operations: {
    domain_key: "Operations",
    name: "Operations & Process",
    description: "Process management, workflow optimization, and operational efficiency.",
    owner_role: "COO / Operations Lead",
    object_ownerships: [
      {
        object_type: "Process",
        authority: "read_write",
        owned_fields: ["process_name", "description", "owner_id", "status", "automation_rate"],
        read_only_fields: [],
      },
      {
        object_type: "Work",
        authority: "read_write",
        owned_fields: ["title", "objective", "status", "priority", "owner_id", "next_action"],
        read_only_fields: [],
      },
      {
        object_type: "Task",
        authority: "read_write",
        owned_fields: ["title", "status", "priority", "assignee_id", "due_at"],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "operations",
        consumed_metrics: [
          "cycle_time",
          "automation_rate",
          "reconciliation_match_rate",
          "context_freshness_seconds",
        ],
        produced_metrics: ["cycle_time", "automation_rate"],
      },
    ],
    signal_mappings: [],
    capabilities: [
      {
        capability_id: "ops_create_work",
        name: "Create Work",
        description: "Create work coordination unit",
        requires_approval: false,
      },
      {
        capability_id: "ops_assign_task",
        name: "Assign Task",
        description: "Assign task to person",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "operations_dashboard",
        name: "Operations Dashboard",
        section_type: "dashboard",
        primary_objects: ["Process", "Work", "Task"],
        displayed_kpis: ["cycle_time", "automation_rate"],
      },
      {
        section_id: "process_view",
        name: "Process View",
        section_type: "list",
        primary_objects: ["Process"],
        displayed_kpis: ["cycle_time", "automation_rate"],
      },
    ],
    connector_requirements: [],
    depends_on: [],
    depended_by: [],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Product
  // ═══════════════════════════════════════════════════════════════════════════
  Product: {
    domain_key: "Product",
    name: "Product & Adoption",
    description: "Feature management, roadmap execution, and product analytics.",
    owner_role: "VP Product / PM",
    object_ownerships: [
      {
        object_type: "Product",
        authority: "read_write",
        owned_fields: ["product_name", "description", "status", "product_family", "list_price"],
        read_only_fields: ["feature_adoption_rate", "monthly_active_users"],
      },
      {
        object_type: "Feature",
        authority: "read_write",
        owned_fields: [
          "feature_name",
          "description",
          "status",
          "priority",
          "adoption_rate",
          "target_date",
        ],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "product",
        consumed_metrics: [
          "feature_adoption",
          "roadmap_attainment",
          "dau_to_mau_stickiness",
          "license_seat_utilization",
          "time_to_adopt_new_feature_days",
        ],
        produced_metrics: ["feature_adoption", "roadmap_attainment", "dau_to_mau_stickiness"],
      },
    ],
    signal_mappings: [{ signal_type: "usage_decline", generates: true, consumes: true }],
    capabilities: [
      {
        capability_id: "product_create_feature",
        name: "Create Feature",
        description: "Create feature request",
        requires_approval: false,
      },
      {
        capability_id: "product_update_roadmap",
        name: "Update Roadmap",
        description: "Modify roadmap priorities",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "product_dashboard",
        name: "Product Dashboard",
        section_type: "dashboard",
        primary_objects: ["Product", "Feature"],
        displayed_kpis: ["feature_adoption", "roadmap_attainment", "dau_to_mau_stickiness"],
      },
      {
        section_id: "adoption_tracker",
        name: "Adoption Tracker",
        section_type: "chart",
        primary_objects: ["Feature"],
        displayed_kpis: ["feature_adoption", "time_to_adopt_new_feature_days"],
      },
      {
        section_id: "roadmap",
        name: "Roadmap",
        section_type: "timeline",
        primary_objects: ["Feature"],
        displayed_kpis: ["roadmap_attainment"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "product_analytics",
        provided_fields: ["monthly_active_users", "dau_to_mau_ratio", "feature_adoption_rate"],
        required: true,
      },
    ],
    depends_on: ["Engineering"],
    depended_by: ["CustomerSuccess"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Engineering
  // ═══════════════════════════════════════════════════════════════════════════
  Engineering: {
    domain_key: "Engineering",
    name: "Engineering & Delivery",
    description: "Software delivery, DORA metrics, and engineering quality.",
    owner_role: "VP Engineering / Tech Lead",
    object_ownerships: [
      {
        object_type: "EngineeringIssue",
        authority: "read_write",
        owned_fields: [
          "title",
          "description",
          "issue_type",
          "status",
          "severity",
          "priority",
          "assignee_id",
          "environment",
        ],
        read_only_fields: [],
      },
      {
        object_type: "Release",
        authority: "read_write",
        owned_fields: [
          "version",
          "release_name",
          "status",
          "environment",
          "planned_date",
          "released_at",
        ],
        read_only_fields: ["deployment_health"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "engineering",
        consumed_metrics: [
          "deployment_frequency",
          "change_failure_rate",
          "mttr_hours",
          "cycle_time",
        ],
        produced_metrics: ["deployment_frequency", "change_failure_rate", "mttr_hours"],
      },
    ],
    signal_mappings: [{ signal_type: "deployment_regression", generates: true, consumes: true }],
    capabilities: [
      {
        capability_id: "eng_create_issue",
        name: "Create Issue",
        description: "Create engineering issue",
        requires_approval: false,
      },
      {
        capability_id: "eng_deploy_release",
        name: "Deploy Release",
        description: "Deploy to environment",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "engineering_dashboard",
        name: "Engineering Dashboard",
        section_type: "dashboard",
        primary_objects: ["EngineeringIssue", "Release"],
        displayed_kpis: ["deployment_frequency", "change_failure_rate", "mttr_hours"],
      },
      {
        section_id: "dora_metrics",
        name: "DORA Metrics",
        section_type: "chart",
        primary_objects: ["EngineeringIssue", "Release"],
        displayed_kpis: ["deployment_frequency", "change_failure_rate", "mttr_hours", "cycle_time"],
      },
      {
        section_id: "release_tracker",
        name: "Release Tracker",
        section_type: "timeline",
        primary_objects: ["Release"],
        displayed_kpis: ["deployment_frequency"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "project_management",
        provided_fields: ["title", "status", "severity", "assignee_id", "cycle_time"],
        required: true,
      },
    ],
    depends_on: [],
    depended_by: ["Product", "Support"],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // People
  // ═══════════════════════════════════════════════════════════════════════════
  People: {
    domain_key: "People",
    name: "People & Talent",
    description: "Headcount management, hiring, and employee lifecycle.",
    owner_role: "CHRO / HR Lead",
    object_ownerships: [
      {
        object_type: "Employee",
        authority: "read_write",
        owned_fields: [
          "employment_status",
          "employment_type",
          "title",
          "department",
          "manager_id",
          "location",
          "start_date",
          "end_date",
          "skills",
        ],
        read_only_fields: [],
      },
      {
        object_type: "Person",
        authority: "read_write",
        owned_fields: ["first_name", "last_name", "email", "phone", "title", "department"],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "people",
        consumed_metrics: ["headcount", "time_to_hire_days", "employee_turnover_rate"],
        produced_metrics: ["headcount", "time_to_hire_days", "employee_turnover_rate"],
      },
    ],
    signal_mappings: [],
    capabilities: [
      {
        capability_id: "people_create_requisition",
        name: "Create Requisition",
        description: "Open hiring requisition",
        requires_approval: true,
      },
    ],
    workbench_sections: [
      {
        section_id: "people_dashboard",
        name: "People Dashboard",
        section_type: "dashboard",
        primary_objects: ["Employee"],
        displayed_kpis: ["headcount", "employee_turnover_rate"],
      },
      {
        section_id: "hiring_tracker",
        name: "Hiring Tracker",
        section_type: "list",
        primary_objects: ["Employee"],
        displayed_kpis: ["time_to_hire_days"],
      },
    ],
    connector_requirements: [
      {
        connector_type: "hris",
        provided_fields: ["employment_status", "title", "department", "start_date"],
        required: true,
      },
    ],
    depends_on: [],
    depended_by: [],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Legal
  // ═══════════════════════════════════════════════════════════════════════════
  Legal: {
    domain_key: "Legal",
    name: "Legal & Compliance",
    description: "Contract lifecycle, compliance monitoring, and legal operations.",
    owner_role: "General Counsel / Legal Lead",
    object_ownerships: [
      {
        object_type: "Contract",
        authority: "read_write",
        owned_fields: [
          "contract_name",
          "contract_type",
          "status",
          "effective_date",
          "end_date",
          "renewal_date",
          "notice_period_days",
          "compliance_status",
          "risk_level",
          "legal_owner_id",
          "obligations",
        ],
        read_only_fields: ["total_value"],
      },
    ],
    kpi_mappings: [
      {
        family_key: "legal",
        consumed_metrics: [
          "contract_cycle_time_days",
          "redline_turnaround_days",
          "ai_proposal_acceptance_rate",
        ],
        produced_metrics: ["contract_cycle_time_days", "redline_turnaround_days"],
      },
    ],
    signal_mappings: [
      { signal_type: "contract_renewal_due", generates: true, consumes: true },
      { signal_type: "security_or_compliance_exception", generates: true, consumes: true },
    ],
    capabilities: [
      {
        capability_id: "legal_approve_contract",
        name: "Approve Contract",
        description: "Approve contract for signature",
        requires_approval: true,
      },
      {
        capability_id: "legal_flag_compliance",
        name: "Flag Compliance Issue",
        description: "Flag compliance exception",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "contract_tracker",
        name: "Contract Tracker",
        section_type: "list",
        primary_objects: ["Contract"],
        displayed_kpis: ["contract_cycle_time_days", "redline_turnaround_days"],
      },
      {
        section_id: "compliance_dashboard",
        name: "Compliance Dashboard",
        section_type: "dashboard",
        primary_objects: ["Contract"],
        displayed_kpis: ["contract_cycle_time_days"],
      },
    ],
    connector_requirements: [],
    depends_on: ["Sales"],
    depended_by: [],
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // Platform
  // ═══════════════════════════════════════════════════════════════════════════
  Platform: {
    domain_key: "Platform",
    name: "Platform & Administration",
    description: "Connector management, sync health, and platform administration.",
    owner_role: "Platform Admin",
    object_ownerships: [
      {
        object_type: "Workspace",
        authority: "read_write",
        owned_fields: ["workspace_name", "status", "member_count"],
        read_only_fields: [],
      },
    ],
    kpi_mappings: [
      {
        family_key: "platform",
        consumed_metrics: [
          "sync_success_rate",
          "capability_availability",
          "context_freshness_seconds",
          "unresolved_signal_backlog",
        ],
        produced_metrics: [
          "sync_success_rate",
          "capability_availability",
          "context_freshness_seconds",
        ],
      },
    ],
    signal_mappings: [],
    capabilities: [
      {
        capability_id: "platform_manage_connector",
        name: "Manage Connector",
        description: "Configure or revoke connector",
        requires_approval: true,
      },
      {
        capability_id: "platform_view_health",
        name: "View Platform Health",
        description: "View system health metrics",
        requires_approval: false,
      },
    ],
    workbench_sections: [
      {
        section_id: "platform_console",
        name: "Platform Console",
        section_type: "dashboard",
        primary_objects: ["Workspace"],
        displayed_kpis: [
          "sync_success_rate",
          "capability_availability",
          "context_freshness_seconds",
        ],
      },
      {
        section_id: "connector_health",
        name: "Connector Health",
        section_type: "list",
        primary_objects: ["Workspace"],
        displayed_kpis: ["sync_success_rate"],
      },
    ],
    connector_requirements: [],
    depends_on: [],
    depended_by: [],
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────────────────────────────────────────────

/** Get all domains that own a given canonical object type */
export function getDomainsForObject(objectType: string): DomainKey[] {
  return (Object.keys(DOMAIN_COVERAGE_REGISTRY) as DomainKey[]).filter((key) =>
    DOMAIN_COVERAGE_REGISTRY[key].object_ownerships.some((o) => o.object_type === objectType)
  );
}

/** Get all domains that produce a given signal type */
export function getSignalProducers(signalType: string): DomainKey[] {
  return (Object.keys(DOMAIN_COVERAGE_REGISTRY) as DomainKey[]).filter((key) =>
    DOMAIN_COVERAGE_REGISTRY[key].signal_mappings.some(
      (s) => s.signal_type === signalType && s.generates
    )
  );
}

/** Get all domains that consume a given signal type */
export function getSignalConsumers(signalType: string): DomainKey[] {
  return (Object.keys(DOMAIN_COVERAGE_REGISTRY) as DomainKey[]).filter((key) =>
    DOMAIN_COVERAGE_REGISTRY[key].signal_mappings.some(
      (s) => s.signal_type === signalType && s.consumes
    )
  );
}

/** Get all workbench sections for a domain */
export function getDomainWorkbenchSections(domainKey: DomainKey): DomainWorkbenchSection[] {
  return DOMAIN_COVERAGE_REGISTRY[domainKey]?.workbench_sections ?? [];
}

/** Get all connector requirements for a domain */
export function getDomainConnectorRequirements(domainKey: DomainKey): DomainConnectorRequirement[] {
  return DOMAIN_COVERAGE_REGISTRY[domainKey]?.connector_requirements ?? [];
}

/** Get all domains that a given domain depends on */
export function getDomainDependencies(domainKey: DomainKey): DomainKey[] {
  return DOMAIN_COVERAGE_REGISTRY[domainKey]?.depends_on ?? [];
}

/** Get all domains that depend on a given domain */
export function getDomainDependents(domainKey: DomainKey): DomainKey[] {
  return DOMAIN_COVERAGE_REGISTRY[domainKey]?.depended_by ?? [];
}

/** Get all fields a domain can write for a given object type */
export function getDomainWritableFields(domainKey: DomainKey, objectType: string): string[] {
  const domain = DOMAIN_COVERAGE_REGISTRY[domainKey];
  if (!domain) return [];
  const ownership = domain.object_ownerships.find((o) => o.object_type === objectType);
  return ownership?.owned_fields ?? [];
}

/** Get the full list of registered domain keys */
export const DOMAIN_KEY_LIST = Object.keys(DOMAIN_COVERAGE_REGISTRY) as DomainKey[];
