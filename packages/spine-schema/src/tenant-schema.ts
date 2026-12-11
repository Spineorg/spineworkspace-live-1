/**
 * Tenant Spine Schema with Real Business Context Fields & Enterprise KPIs
 *
 * Implements Canon 6.1 §4, §5, §6 and resolves Gap G-12 & G-19:
 * - Real business context fields across all 13 domains
 * - First-class KPI definitions and evaluation
 * - Full canonical entity inventory
 *
 * Business context is the center; without business context, tool invocations
 * and raw data are meaningless.
 */

import { CANONICAL_OBJECT_TYPES, type CanonicalObjectType } from "./business-entities.js";
import { ENTERPRISE_KPI_CATALOG, type EnterpriseKPIDefinition, type KPIDomain } from "./kpi.js";

// ─────────────────────────────────────────────────────────────────────────────
// Business Context & KPI Types
// ─────────────────────────────────────────────────────────────────────────────

export type BusinessContext = Record<string, unknown>;

export type BusinessKPIs = Record<string, number | string | boolean>;

export type FieldDataType =
  | "number"
  | "string"
  | "boolean"
  | "date"
  | "enum"
  | "array"
  | "object"
  | "money";

/**
 * Tenant field definition with business semantics and domain alignment.
 */
export interface TenantFieldDefinition {
  /** Field name (e.g. "annual_revenue", "health_score", "sla_due_at") */
  name: string;
  /** Field type */
  type: FieldDataType;
  /** Business description and purpose */
  description: string;
  /** Whether this field is mandatory for canonical validity */
  required: boolean;
  /** Primary business domain (e.g. "Sales", "Support", "Finance") */
  domain?: string;
  /** For enum fields, allowed values */
  enum_values?: string[];
  /** Default value if omitted */
  default_value?: unknown;
  /** Unit of measurement (e.g. "USD", "percentage", "hours", "days") */
  unit?: string;
  /** Associated entity type (e.g. "Account", "Opportunity") */
  entity_type?: string;
}

/**
 * Tenant MCP tool definition.
 */
export interface TenantMCPTool {
  name: string;
  description: string;
  category: string;
  business_context_required: string[];
  business_context_returns: string[];
}

/**
 * Tenant connector type definition.
 */
export interface TenantConnectorType {
  type: string;
  name: string;
  business_context_provides: string[];
  business_context_consumes: string[];
}

/**
 * Tenant agent type definition.
 */
export interface TenantAgentType {
  type: string;
  name: string;
  business_context_operates_on: string[];
  business_context_modifies: string[];
}

/**
 * Complete Tenant Spine Schema incorporating real business context and KPIs.
 */
export interface TenantSpineSchema {
  tenant_id: string;
  version: string;
  business_context: {
    domain: string;
    entity_types: CanonicalObjectType[] | string[];
    kpis: string[];
    kpi_definitions?: Record<string, EnterpriseKPIDefinition>;
    fields: TenantFieldDefinition[];
  };
  mcp_tools: TenantMCPTool[];
  connector_types: TenantConnectorType[];
  agent_types: TenantAgentType[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Real Business Context Fields across 13 Domains (Canon 6.1 §D)
// ─────────────────────────────────────────────────────────────────────────────

export const CANONICAL_BUSINESS_FIELDS: TenantFieldDefinition[] = [
  // ── Executive ──
  {
    name: "mission",
    type: "string",
    description: "Organizational mission statement",
    required: false,
    domain: "Executive",
    entity_type: "Organization",
  },
  {
    name: "objective",
    type: "string",
    description: "Strategic objective or target outcome",
    required: true,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "strategic_priority",
    type: "string",
    description: "Strategic priority tier",
    required: true,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "target",
    type: "number",
    description: "Target milestone value",
    required: true,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "actual",
    type: "number",
    description: "Current actual value",
    required: true,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "variance",
    type: "number",
    description: "Variance between target and actual",
    required: false,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "owner_id",
    type: "string",
    description: "Accountable human/role owner ID",
    required: true,
    domain: "Executive",
    entity_type: "Goal",
  },
  {
    name: "deadline",
    type: "date",
    description: "Strategic commitment deadline",
    required: false,
    domain: "Executive",
    entity_type: "Goal",
  },

  // ── Sales ──
  {
    name: "lead_name",
    type: "string",
    description: "Full lead or contact name",
    required: true,
    domain: "Sales",
    entity_type: "Lead",
  },
  {
    name: "lead_source",
    type: "string",
    description: "Originating channel or event for the lead",
    required: false,
    domain: "Sales",
    entity_type: "Lead",
  },
  {
    name: "qualification_status",
    type: "enum",
    description: "Lead qualification status",
    required: false,
    domain: "Sales",
    enum_values: ["qualified", "disqualified", "in_progress", "nurture"],
    entity_type: "Lead",
  },
  {
    name: "opportunity_name",
    type: "string",
    description: "Opportunity or deal name",
    required: true,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "account_id",
    type: "string",
    description: "Associated account ID",
    required: true,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "stage",
    type: "enum",
    description: "Pipeline stage for opportunity",
    required: true,
    domain: "Sales",
    enum_values: [
      "discovery",
      "qualification",
      "demo",
      "proposal",
      "negotiation",
      "closed_won",
      "closed_lost",
    ],
    entity_type: "Opportunity",
  },
  {
    name: "amount",
    type: "money",
    description: "Deal value in major currency units",
    required: true,
    domain: "Sales",
    unit: "USD",
    entity_type: "Opportunity",
  },
  {
    name: "probability",
    type: "number",
    description: "Win probability percentage (0-100)",
    required: true,
    domain: "Sales",
    unit: "percentage",
    entity_type: "Opportunity",
  },
  {
    name: "forecast_category",
    type: "enum",
    description: "Sales forecast category",
    required: true,
    domain: "Sales",
    enum_values: ["pipeline", "best_case", "commit", "closed", "omitted"],
    entity_type: "Opportunity",
  },
  {
    name: "expected_close_date",
    type: "date",
    description: "Expected close date",
    required: true,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "sales_cycle_days",
    type: "number",
    description: "Days from creation to close",
    required: false,
    domain: "Sales",
    unit: "days",
    entity_type: "Opportunity",
  },
  {
    name: "next_step",
    type: "string",
    description: "Agreed next action step",
    required: false,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "competitor",
    type: "string",
    description: "Primary competitor in deal",
    required: false,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "use_case",
    type: "string",
    description: "Customer primary use case",
    required: false,
    domain: "Sales",
    entity_type: "Opportunity",
  },
  {
    name: "win_probability",
    type: "number",
    description: "Algorithmic win score (0-100)",
    required: false,
    domain: "Sales",
    unit: "percentage",
    entity_type: "Opportunity",
  },
  {
    name: "loss_reason",
    type: "string",
    description: "Reason why deal was lost",
    required: false,
    domain: "Sales",
    entity_type: "Opportunity",
  },

  // ── RevOps ──
  {
    name: "pipeline_value",
    type: "money",
    description: "Total open pipeline value",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "pipeline_coverage",
    type: "number",
    description: "Pipeline-to-quota coverage ratio",
    required: false,
    domain: "RevOps",
    unit: "ratio",
  },
  {
    name: "win_rate",
    type: "number",
    description: "Opportunity win rate percentage",
    required: false,
    domain: "RevOps",
    unit: "percentage",
  },
  {
    name: "quota",
    type: "money",
    description: "Period sales quota target",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "quota_attainment",
    type: "number",
    description: "Percentage of quota achieved",
    required: false,
    domain: "RevOps",
    unit: "percentage",
  },
  {
    name: "cac",
    type: "money",
    description: "Customer acquisition cost",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "ltv",
    type: "money",
    description: "Customer lifetime value",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "expansion",
    type: "money",
    description: "Expansion revenue in period",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "contraction",
    type: "money",
    description: "Contraction revenue in period",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },
  {
    name: "churn",
    type: "money",
    description: "Churned recurring revenue in period",
    required: false,
    domain: "RevOps",
    unit: "USD",
  },

  // ── Customer Success ──
  {
    name: "account_name",
    type: "string",
    description: "Canonical account or customer name",
    required: true,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },
  {
    name: "health_score",
    type: "number",
    description: "Composite customer health score (0-100)",
    required: true,
    domain: "CustomerSuccess",
    unit: "score",
    entity_type: "Account",
  },
  {
    name: "adoption",
    type: "number",
    description: "Product feature adoption percentage",
    required: false,
    domain: "CustomerSuccess",
    unit: "percentage",
    entity_type: "Account",
  },
  {
    name: "usage",
    type: "number",
    description: "Active usage metric index",
    required: false,
    domain: "CustomerSuccess",
    unit: "score",
    entity_type: "Account",
  },
  {
    name: "renewal_date",
    type: "date",
    description: "Contract renewal date",
    required: true,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },
  {
    name: "renewal_risk",
    type: "number",
    description: "Assessed renewal risk score (0-100)",
    required: false,
    domain: "CustomerSuccess",
    unit: "score",
    entity_type: "Account",
  },
  {
    name: "success_plan",
    type: "string",
    description: "Link or summary of customer success plan",
    required: false,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },
  {
    name: "nrr",
    type: "number",
    description: "Net Revenue Retention percentage",
    required: false,
    domain: "CustomerSuccess",
    unit: "percentage",
  },
  {
    name: "grr",
    type: "number",
    description: "Gross Revenue Retention percentage",
    required: false,
    domain: "CustomerSuccess",
    unit: "percentage",
  },
  {
    name: "time_to_value",
    type: "number",
    description: "Onboarding duration in days",
    required: false,
    domain: "CustomerSuccess",
    unit: "days",
  },
  {
    name: "executive_sponsor_id",
    type: "string",
    description: "Account executive sponsor person ID",
    required: false,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },
  {
    name: "last_review_at",
    type: "date",
    description: "Date of last executive business review",
    required: false,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },
  {
    name: "next_review_at",
    type: "date",
    description: "Scheduled date of next business review",
    required: false,
    domain: "CustomerSuccess",
    entity_type: "Account",
  },

  // ── Support ──
  {
    name: "ticket_number",
    type: "string",
    description: "Unique ticket identifier/number",
    required: true,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "subject",
    type: "string",
    description: "Ticket subject or title",
    required: true,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "status",
    type: "string",
    description: "Ticket current status",
    required: true,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "severity",
    type: "enum",
    description: "Issue severity level",
    required: false,
    domain: "Support",
    enum_values: ["sev1", "sev2", "sev3", "sev4"],
    entity_type: "Ticket",
  },
  {
    name: "priority",
    type: "enum",
    description: "Ticket handling priority",
    required: true,
    domain: "Support",
    enum_values: ["low", "medium", "high", "urgent"],
    entity_type: "Ticket",
  },
  {
    name: "category",
    type: "string",
    description: "Functional category of ticket",
    required: true,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "sla_target",
    type: "string",
    description: "Committed SLA target description",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "sla_due_at",
    type: "date",
    description: "SLA expiration timestamp",
    required: true,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "sla_status",
    type: "enum",
    description: "Current SLA compliance status",
    required: true,
    domain: "Support",
    enum_values: ["within_sla", "approaching_breach", "breached"],
    entity_type: "Ticket",
  },
  {
    name: "first_response_at",
    type: "date",
    description: "Timestamp of first agent response",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "resolution_at",
    type: "date",
    description: "Timestamp of final resolution",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "backlog_state",
    type: "string",
    description: "State within support queue",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "escalation_status",
    type: "string",
    description: "Escalation tier or state",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "customer_impact",
    type: "string",
    description: "Scope of customer impact",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "root_cause",
    type: "string",
    description: "Determined root cause of issue",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },
  {
    name: "sentiment",
    type: "string",
    description: "Customer sentiment classification",
    required: false,
    domain: "Support",
    entity_type: "Ticket",
  },

  // ── Marketing ──
  {
    name: "campaign_name",
    type: "string",
    description: "Campaign display name",
    required: true,
    domain: "Marketing",
    entity_type: "Campaign",
  },
  {
    name: "budget",
    type: "money",
    description: "Allocated campaign budget",
    required: false,
    domain: "Marketing",
    unit: "USD",
    entity_type: "Campaign",
  },
  {
    name: "spend",
    type: "money",
    description: "Actual campaign expenditure",
    required: false,
    domain: "Marketing",
    unit: "USD",
    entity_type: "Campaign",
  },
  {
    name: "channel",
    type: "string",
    description: "Marketing delivery channel",
    required: false,
    domain: "Marketing",
    entity_type: "Campaign",
  },
  {
    name: "audience",
    type: "string",
    description: "Target audience segment",
    required: false,
    domain: "Marketing",
    entity_type: "Campaign",
  },
  {
    name: "leads_generated",
    type: "number",
    description: "Count of leads acquired",
    required: false,
    domain: "Marketing",
    unit: "count",
    entity_type: "Campaign",
  },
  {
    name: "mql",
    type: "number",
    description: "Count of MQLs attributed",
    required: false,
    domain: "Marketing",
    unit: "count",
    entity_type: "Campaign",
  },
  {
    name: "sql",
    type: "number",
    description: "Count of SQLs attributed",
    required: false,
    domain: "Marketing",
    unit: "count",
    entity_type: "Campaign",
  },
  {
    name: "pipeline_generated",
    type: "money",
    description: "Dollar pipeline value generated",
    required: false,
    domain: "Marketing",
    unit: "USD",
    entity_type: "Campaign",
  },
  {
    name: "revenue_attributed",
    type: "money",
    description: "Closed-won revenue attributed",
    required: false,
    domain: "Marketing",
    unit: "USD",
    entity_type: "Campaign",
  },
  {
    name: "roi",
    type: "number",
    description: "Return on investment ratio",
    required: false,
    domain: "Marketing",
    unit: "ratio",
    entity_type: "Campaign",
  },
  {
    name: "roas",
    type: "number",
    description: "Return on ad spend ratio",
    required: false,
    domain: "Marketing",
    unit: "ratio",
    entity_type: "Campaign",
  },

  // ── Finance ──
  {
    name: "invoice_number",
    type: "string",
    description: "Unique invoice number",
    required: true,
    domain: "Finance",
    entity_type: "Invoice",
  },
  {
    name: "invoice_date",
    type: "date",
    description: "Invoice issuance date",
    required: true,
    domain: "Finance",
    entity_type: "Invoice",
  },
  {
    name: "due_date",
    type: "date",
    description: "Payment due date",
    required: true,
    domain: "Finance",
    entity_type: "Invoice",
  },
  {
    name: "balance_due",
    type: "money",
    description: "Outstanding unpaid balance",
    required: true,
    domain: "Finance",
    unit: "USD",
    entity_type: "Invoice",
  },
  {
    name: "payment_status",
    type: "enum",
    description: "Payment status",
    required: true,
    domain: "Finance",
    enum_values: ["draft", "open", "paid", "uncollectible", "void", "overdue"],
    entity_type: "Invoice",
  },
  {
    name: "aging_days",
    type: "number",
    description: "Days elapsed since due date",
    required: false,
    domain: "Finance",
    unit: "days",
    entity_type: "Invoice",
  },
  {
    name: "revenue",
    type: "money",
    description: "Recognized revenue in period",
    required: false,
    domain: "Finance",
    unit: "USD",
  },
  {
    name: "mrr",
    type: "money",
    description: "Monthly Recurring Revenue",
    required: true,
    domain: "Finance",
    unit: "USD",
  },
  {
    name: "arr",
    type: "money",
    description: "Annual Recurring Revenue",
    required: true,
    domain: "Finance",
    unit: "USD",
  },
  {
    name: "gross_margin",
    type: "number",
    description: "Gross margin percentage",
    required: false,
    domain: "Finance",
    unit: "percentage",
  },
  {
    name: "cash",
    type: "money",
    description: "Total cash reserves",
    required: true,
    domain: "Finance",
    unit: "USD",
  },
  {
    name: "burn",
    type: "money",
    description: "Net monthly cash burn",
    required: true,
    domain: "Finance",
    unit: "USD",
  },
  {
    name: "runway",
    type: "number",
    description: "Cash runway in months",
    required: true,
    domain: "Finance",
    unit: "months",
  },
  {
    name: "dso",
    type: "number",
    description: "Days Sales Outstanding",
    required: false,
    domain: "Finance",
    unit: "days",
  },

  // ── Operations ──
  {
    name: "process_name",
    type: "string",
    description: "Name of operational workflow",
    required: true,
    domain: "Operations",
    entity_type: "Process",
  },
  {
    name: "cycle_time",
    type: "number",
    description: "Process duration in hours",
    required: false,
    domain: "Operations",
    unit: "hours",
    entity_type: "Process",
  },
  {
    name: "throughput",
    type: "number",
    description: "Units processed per period",
    required: false,
    domain: "Operations",
    unit: "count",
    entity_type: "Process",
  },
  {
    name: "exception_rate",
    type: "number",
    description: "Percentage of runs with exceptions",
    required: false,
    domain: "Operations",
    unit: "percentage",
    entity_type: "Process",
  },
  {
    name: "automation_rate",
    type: "number",
    description: "Percentage executed automatically",
    required: false,
    domain: "Operations",
    unit: "percentage",
    entity_type: "Process",
  },

  // ── Product ──
  {
    name: "feature_name",
    type: "string",
    description: "Feature display name",
    required: true,
    domain: "Product",
    entity_type: "Feature",
  },
  {
    name: "business_value",
    type: "number",
    description: "Assessed business impact score",
    required: false,
    domain: "Product",
    entity_type: "Feature",
  },
  {
    name: "customer_value",
    type: "number",
    description: "Assessed user/customer value score",
    required: false,
    domain: "Product",
    entity_type: "Feature",
  },
  {
    name: "target_date",
    type: "date",
    description: "Target release delivery date",
    required: false,
    domain: "Product",
    entity_type: "Feature",
  },
  {
    name: "adoption_target",
    type: "number",
    description: "Target adoption percentage",
    required: false,
    domain: "Product",
    unit: "percentage",
    entity_type: "Feature",
  },
  {
    name: "roadmap_status",
    type: "string",
    description: "Current status on public roadmap",
    required: false,
    domain: "Product",
    entity_type: "Feature",
  },

  // ── Engineering ──
  {
    name: "issue_key",
    type: "string",
    description: "Issue tracking key",
    required: true,
    domain: "Engineering",
    entity_type: "EngineeringIssue",
  },
  {
    name: "repository",
    type: "string",
    description: "Source code repository",
    required: true,
    domain: "Engineering",
    entity_type: "EngineeringIssue",
  },
  {
    name: "issue_type",
    type: "enum",
    description: "Issue type classification",
    required: true,
    domain: "Engineering",
    enum_values: ["bug", "task", "chore", "tech_debt", "security"],
    entity_type: "EngineeringIssue",
  },
  {
    name: "release_id",
    type: "string",
    description: "Associated release identifier",
    required: false,
    domain: "Engineering",
    entity_type: "Release",
  },
  {
    name: "environment",
    type: "enum",
    description: "Target deployment environment",
    required: false,
    domain: "Engineering",
    enum_values: ["development", "staging", "production"],
    entity_type: "Release",
  },
  {
    name: "deployment_health",
    type: "string",
    description: "Health state of release deployment",
    required: false,
    domain: "Engineering",
    entity_type: "Release",
  },
  {
    name: "lead_time",
    type: "number",
    description: "Lead time from commit to production in hours",
    required: false,
    domain: "Engineering",
    unit: "hours",
  },
  {
    name: "change_failure_rate",
    type: "number",
    description: "Percentage of releases failing",
    required: false,
    domain: "Engineering",
    unit: "percentage",
  },
  {
    name: "mttr",
    type: "number",
    description: "Mean time to recovery in hours",
    required: false,
    domain: "Engineering",
    unit: "hours",
  },

  // ── People ──
  {
    name: "employee_id",
    type: "string",
    description: "Unique employee identifier",
    required: true,
    domain: "People",
    entity_type: "Employee",
  },
  {
    name: "employment_status",
    type: "enum",
    description: "Employee employment status",
    required: true,
    domain: "People",
    enum_values: ["active", "on_leave", "terminated", "contractor"],
    entity_type: "Employee",
  },
  {
    name: "employment_type",
    type: "enum",
    description: "Employment classification",
    required: true,
    domain: "People",
    enum_values: ["full_time", "part_time", "contract", "intern"],
    entity_type: "Employee",
  },
  {
    name: "title",
    type: "string",
    description: "Job title",
    required: true,
    domain: "People",
    entity_type: "Employee",
  },
  {
    name: "department",
    type: "string",
    description: "Department or business unit",
    required: true,
    domain: "People",
    entity_type: "Employee",
  },
  {
    name: "manager_id",
    type: "string",
    description: "Direct manager person ID",
    required: false,
    domain: "People",
    entity_type: "Employee",
  },
  {
    name: "capacity",
    type: "number",
    description: "Weekly working hours capacity",
    required: false,
    domain: "People",
    unit: "hours",
    entity_type: "Employee",
  },
  {
    name: "cost_center",
    type: "string",
    description: "Accounting cost center",
    required: false,
    domain: "People",
    entity_type: "Employee",
  },

  // ── Legal ──
  {
    name: "contract_number",
    type: "string",
    description: "Legal contract reference number",
    required: true,
    domain: "Legal",
    entity_type: "Contract",
  },
  {
    name: "contract_type",
    type: "enum",
    description: "Contract classification",
    required: true,
    domain: "Legal",
    enum_values: ["msa", "sow", "nda", "order_form", "sla", "dpa", "partnership"],
    entity_type: "Contract",
  },
  {
    name: "effective_date",
    type: "date",
    description: "Contract effective date",
    required: true,
    domain: "Legal",
    entity_type: "Contract",
  },
  {
    name: "end_date",
    type: "date",
    description: "Contract term end date",
    required: true,
    domain: "Legal",
    entity_type: "Contract",
  },
  {
    name: "notice_period",
    type: "number",
    description: "Cancellation notice period in days",
    required: false,
    domain: "Legal",
    unit: "days",
    entity_type: "Contract",
  },
  {
    name: "compliance_status",
    type: "enum",
    description: "Legal compliance status",
    required: true,
    domain: "Legal",
    enum_values: ["compliant", "pending_review", "exception", "breached"],
    entity_type: "Contract",
  },
  {
    name: "legal_owner_id",
    type: "string",
    description: "Responsible legal counsel ID",
    required: false,
    domain: "Legal",
    entity_type: "Contract",
  },
  {
    name: "approval_state",
    type: "string",
    description: "Internal approval state",
    required: false,
    domain: "Legal",
    entity_type: "Contract",
  },

  // ── Platform ──
  {
    name: "provider",
    type: "string",
    description: "External integration provider name",
    required: true,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "connection_status",
    type: "string",
    description: "Status of connection binding",
    required: true,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "scopes",
    type: "array",
    description: "OAuth/API granted scopes",
    required: true,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "consent",
    type: "boolean",
    description: "User explicit consent status",
    required: true,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "health",
    type: "enum",
    description: "Connection operational health",
    required: true,
    domain: "Platform",
    enum_values: ["healthy", "degraded", "revoked", "error"],
    entity_type: "ConnectionBinding",
  },
  // Host-federation lifecycle fields (09 §4/§5). ADDITIVE + NON-required so no existing
  // ConnectionBinding consumer breaks; none of the fields above is removed or made optional.
  // These persist the runtime ConnectionBinding shape (packages/capability contracts) against
  // the canonical cnb_ ConnectionBinding entity; the runtime `Connection` type is distinct.
  {
    name: "transport",
    type: "enum",
    description:
      "How the host exposes the capability (federation transport, orthogonal to server route)",
    required: false,
    domain: "Platform",
    enum_values: ["mcp", "host_api", "native_oauth", "local", "a2a"],
    entity_type: "ConnectionBinding",
  },
  {
    name: "authorization_status",
    type: "enum",
    description: "Authorization lifecycle status of the binding",
    required: false,
    domain: "Platform",
    enum_values: ["active", "expired", "revoked", "degraded"],
    entity_type: "ConnectionBinding",
  },
  {
    name: "granted_scopes",
    type: "array",
    description: "Scopes actually granted at bind time",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "discovered_at",
    type: "date",
    description: "When the capability was discovered/bound",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "expires_at",
    type: "date",
    description: "When the binding/authorization expires",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "capability_version",
    type: "string",
    description: "Version of the bound capability definition",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "policy_refs",
    type: "array",
    description: "Governing policy references for the binding",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "route_id",
    type: "string",
    description:
      "Discovery-time route descriptor id (orthogonal to the planHash-bound server route)",
    required: false,
    domain: "Platform",
    entity_type: "ConnectionBinding",
  },
  {
    name: "schema_version",
    type: "string",
    description: "Canonical schema version",
    required: true,
    domain: "Platform",
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Canonical Reference Development Spine Schema
// ─────────────────────────────────────────────────────────────────────────────

export const DEVELOPMENT_SPINE_SCHEMA: TenantSpineSchema = {
  tenant_id: "spineworkspace-dev",
  version: "6.1.0",

  business_context: {
    domain: "saas",
    entity_types: [...CANONICAL_OBJECT_TYPES],
    kpis: Object.keys(ENTERPRISE_KPI_CATALOG),
    kpi_definitions: ENTERPRISE_KPI_CATALOG,
    fields: CANONICAL_BUSINESS_FIELDS,
  },

  mcp_tools: [
    {
      name: "get_my_continuity",
      description: "Get business context and continuity for the authenticated actor",
      category: "entity",
      business_context_required: [],
      business_context_returns: ["Account", "Person", "Opportunity", "Work", "Task", "KPI"],
    },
    {
      name: "search_knowledge",
      description: "Search knowledge base with business context awareness",
      category: "memory",
      business_context_required: ["domain", "entity_types"],
      business_context_returns: ["KnowledgeRecord", "EvidenceRecord"],
    },
    {
      name: "propose_action",
      description: "Propose a governed action with business context validation",
      category: "workflow",
      business_context_required: ["domain", "kpis"],
      business_context_returns: ["Decision", "Approval", "Work"],
    },
    {
      name: "signal_list",
      description: "List operational signals with business context filtering",
      category: "entity",
      business_context_required: ["entity_types", "kpis"],
      business_context_returns: ["Signal"],
    },
  ],

  connector_types: [
    {
      type: "hubspot",
      name: "HubSpot",
      business_context_provides: ["Account", "Person", "Lead", "Opportunity", "Ticket"],
      business_context_consumes: ["Account", "Person", "Opportunity"],
    },
    {
      type: "salesforce",
      name: "Salesforce",
      business_context_provides: ["Account", "Person", "Opportunity", "Contract", "Ticket"],
      business_context_consumes: ["Account", "Person", "Opportunity"],
    },
    {
      type: "stripe",
      name: "Stripe",
      business_context_provides: ["Invoice", "Payment", "Subscription"],
      business_context_consumes: ["Account", "Invoice"],
    },
    {
      type: "zendesk",
      name: "Zendesk",
      business_context_provides: ["Ticket", "Incident", "Person"],
      business_context_consumes: ["Ticket", "Person"],
    },
    {
      type: "slack",
      name: "Slack",
      business_context_provides: ["Interaction", "Person"],
      business_context_consumes: ["Interaction"],
    },
  ],

  agent_types: [
    {
      type: "twin-orchestrator",
      name: "Twin Orchestrator",
      business_context_operates_on: ["context", "memory", "Work", "KPI", "Signal"],
      business_context_modifies: ["context", "proposals", "Work"],
    },
    {
      type: "co-worker",
      name: "Co-Worker Agent",
      business_context_operates_on: ["Work", "Task", "Interaction"],
      business_context_modifies: ["Task", "Interaction"],
    },
    {
      type: "triage",
      name: "Triage Agent",
      business_context_operates_on: ["Signal", "KPI", "Ticket"],
      business_context_modifies: ["Signal", "Work"],
    },
  ],
};

export const TENANT_SPINE_SCHEMAS: Record<string, TenantSpineSchema> = {
  "spineworkspace-dev": DEVELOPMENT_SPINE_SCHEMA,
};

export function getTenantSpineSchema(tenantId: string): TenantSpineSchema | undefined {
  return TENANT_SPINE_SCHEMAS[tenantId];
}

export function registerTenantSpineSchema(schema: TenantSpineSchema): void {
  TENANT_SPINE_SCHEMAS[schema.tenant_id] = schema;
}

/**
 * Validates whether a record contains all required business context fields
 * for its entity type.
 */
export function validateBusinessContextFields<T extends object = Record<string, unknown>>(
  entityType: string,
  data: T,
  schema: TenantSpineSchema = DEVELOPMENT_SPINE_SCHEMA
): { valid: boolean; missing_fields: string[] } {
  const record = data as Record<string, unknown>;
  const entityFields = schema.business_context.fields.filter((f) => f.entity_type === entityType);
  const missing = entityFields
    .filter(
      (f) =>
        f.required &&
        (record[f.name] === undefined || record[f.name] === null || record[f.name] === "")
    )
    .map((f) => f.name);

  return {
    valid: missing.length === 0,
    missing_fields: missing,
  };
}

/**
 * Returns all KPI definitions registered for a given business domain.
 */
export function getKPIsByDomain(domain: KPIDomain): EnterpriseKPIDefinition[] {
  return Object.values(ENTERPRISE_KPI_CATALOG).filter((kpi) => kpi.domain === domain);
}
