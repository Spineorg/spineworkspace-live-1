/**
 * Product, Service & Support Domain Schema — three operational domains
 * covering the full product lifecycle, professional services delivery,
 * and customer support operations.
 *
 * 10 tables, ~170 properly-typed fields:
 *
 * **Product Engineering** (4 tables):
 *   ProductRoadmap → EngineeringMetrics → ReleaseTracker → IncidentTracker
 *
 * **Service / Professional Services** (3 tables):
 *   ServiceProject → ServiceDelivery → ResourceUtilization
 *
 * **Support** (3 tables):
 *   SupportTicket → SupportMetrics → KnowledgeBase
 *
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// ═══════════════════════════════════════════════════════════════════════════
// DOMAIN 1: PRODUCT ENGINEERING
// ═══════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: ProductRoadmap (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single item on the product roadmap. One row per feature, enhancement,
 * bug fix, tech-debt item, or infrastructure initiative.
 */
export interface ProductRoadmap {
  /** Unique roadmap item identifier. */
  item_id: string;
  /** Short name for the roadmap item. */
  item_name: string;
  /** Classification of the roadmap item type. */
  item_type: "feature" | "enhancement" | "bug_fix" | "tech_debt" | "infrastructure";
  /** Detailed description of the item and its scope. */
  description: string;
  /** Business rationale explaining why this item matters. */
  business_rationale: string;
  /** Qualitative description of how this item affects customers. */
  customer_impact: string;
  /** Current lifecycle status of the item. */
  status: "backlog" | "planned" | "in_progress" | "shipped" | "cancelled";
  /** Priority level for scheduling and sequencing. */
  priority: "critical" | "high" | "medium" | "low";
  /** T-shirt size effort estimate. */
  effort_estimate: "xs" | "s" | "m" | "l" | "xl";
  /** Target calendar quarter for delivery, e.g. "2026-Q3". */
  target_quarter: string;
  /** ISO-861 date by which the item is targeted for completion. */
  target_date: string;
  /** ISO-8601 date when the item was actually completed, or null if not yet shipped. */
  actual_date: string | null;
  /** ID or name of the strategic objective this item advances. */
  linked_strategic_objective: string;
  /** IDs of customer requests (tickets / feedback) tied to this item. */
  linked_customer_requests: string[];
  /** User ID of the person who owns delivery of this item. */
  owner_id: string;
  /** ID of the engineering team responsible for this item. */
  team_id: string;
  /** ID of the release this item is planned for. */
  release_id: string;
  /** Semver or marketing version of the target release. */
  release_version: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: EngineeringMetrics (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single engineering performance metric measurement for a given period.
 * Captures DORA-style velocity, quality, reliability, and efficiency signals.
 */
export interface EngineeringMetrics {
  /** Unique metric measurement identifier. */
  metric_id: string;
  /** Human-readable name of the metric, e.g. "Deployment Frequency". */
  metric_name: string;
  /** High-level category the metric belongs to. */
  metric_category: "velocity" | "quality" | "reliability" | "efficiency";
  /** Reporting period, e.g. "2026-Q3", "2026-W36", "2026-09". */
  period: string;
  /** Measured value for the current period. */
  current_value: number;
  /** Target value the team is aiming for. */
  target_value: number;
  /** Unit of measurement, e.g. "deployments/week", "hours", "percent". */
  unit: string;
  /** Number of deployments per week (DORA metric). */
  deployment_frequency: number;
  /** Median lead time from commit to production in hours. */
  lead_time_hours: number;
  /** Percentage of deployments that cause a failure in production. */
  change_failure_rate_percent: number;
  /** Mean Time To Restore service in hours. */
  mttr_hours: number;
  /** Story points or items completed in the latest sprint. */
  sprint_velocity: number;
  /** Percentage of planned sprint items actually completed. */
  sprint_completion_rate_percent: number;
  /** Percentage of code covered by automated tests. */
  code_coverage_percent: number;
  /** Ratio of tech-debt effort to total engineering effort (0–1). */
  technical_debt_ratio: number;
  /** Total number of production incidents in the period. */
  incident_count: number;
  /** Number of severity-1 (P0) incidents in the period. */
  p0_incident_count: number;
  /** Overall health indicator derived from metric thresholds. */
  health_status: "healthy" | "warning" | "critical";
  /** Direction of movement compared to the prior period. */
  trend: "improving" | "stable" | "declining";
  /** ISO-8601 date when this measurement was taken. */
  measurement_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: ReleaseTracker (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single software release record. Tracks planning, deployment, and
 * post-release health for each version shipped.
 */
export interface ReleaseTracker {
  /** Unique release identifier. */
  release_id: string;
  /** Human-readable release name, e.g. "Aurora". */
  release_name: string;
  /** Semver or marketing version string. */
  version: string;
  /** Classification of the release scope. */
  release_type: "major" | "minor" | "hotfix" | "patch";
  /** Current status of the release. */
  status: "planned" | "in_progress" | "released" | "rolled_back";
  /** ISO-8601 date when the release was originally planned. */
  planned_date: string;
  /** ISO-8601 date when the release was actually deployed, or null if not yet released. */
  actual_date: string | null;
  /** User ID of the person who performed the deployment. */
  released_by: string;
  /** Number of new features included in this release. */
  features_count: number;
  /** Number of bug fixes included in this release. */
  bug_fixes_count: number;
  /** Number of tech-debt items addressed in this release. */
  tech_debt_items_count: number;
  /** Environment where this release was deployed. */
  deployment_environment: "staging" | "production";
  /** Number of times this release was rolled back. */
  rollback_count: number;
  /** Number of incidents caused by this release after deployment. */
  post_deploy_incidents: number;
  /** URL to the public or internal release notes. */
  release_notes_url: string;
  /** Issue tracker IDs linked to this release. */
  linked_issues: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: IncidentTracker (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single production incident record. Tracks detection, response,
 * resolution, and post-incident follow-up.
 */
export interface IncidentTracker {
  /** Unique incident identifier. */
  incident_id: string;
  /** Short title summarising the incident. */
  incident_title: string;
  /** Severity level of the incident. */
  severity: "sev1" | "sev2" | "sev3" | "sev4";
  /** Current lifecycle status of the incident. */
  status: "open" | "investigating" | "identified" | "monitoring" | "resolved" | "closed";
  /** ISO-8601 datetime when the incident was first detected. */
  detected_at: string;
  /** ISO-8601 datetime when an incident commander acknowledged the incident, or null. */
  acknowledged_at: string | null;
  /** ISO-8601 datetime when the incident was resolved, or null if still open. */
  resolved_at: string | null;
  /** Mean time to resolve in minutes (computed or manually entered). */
  mttr_minutes: number;
  /** Names or IDs of services affected by this incident. */
  affected_services: string[];
  /** IDs or names of customers impacted by this incident. */
  affected_customers: string[];
  /** Free-form description of the root cause. */
  root_cause: string;
  /** Summary of the fix or workaround applied. */
  resolution_summary: string;
  /** User ID of the incident commander. */
  commander_id: string;
  /** User ID of the person currently assigned to resolve the incident. */
  assigned_to: string;
  /** Human-readable description of how customers were affected. */
  customer_impact_description: string;
  /** Estimated business impact in USD. */
  business_impact_usd: number;
  /** URL to the post-incident review / postmortem document. */
  postmortem_url: string;
  /** Follow-up action item IDs or descriptions resulting from the postmortem. */
  action_items: string[];
  /** ID of the deployment that triggered this incident, if applicable. */
  linked_deployment: string;
  /** ID of the change request associated with this incident, if applicable. */
  linked_change: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// DOMAIN 2: SERVICE (Professional Services / Implementation)
// ═══════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: ServiceProject (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single professional services engagement. Tracks scoping, delivery,
 * budget, and health for implementation, migration, optimization, or
 * training projects.
 */
export interface ServiceProject {
  /** Unique project identifier. */
  project_id: string;
  /** Foreign key to the customer account. */
  account_id: string;
  /** Human-readable project name. */
  project_name: string;
  /** Classification of the service engagement type. */
  project_type: "implementation" | "migration" | "optimization" | "training";
  /** Current lifecycle status of the project. */
  status:
    | "scoping"
    | "proposal"
    | "approved"
    | "in_progress"
    | "completed"
    | "on_hold"
    | "cancelled";
  /** ISO-8601 date when the project started or is planned to start. */
  start_date: string;
  /** ISO-8601 date by which the project is targeted for completion. */
  target_end_date: string;
  /** ISO-8601 date when the project actually completed, or null if ongoing. */
  actual_end_date: string | null;
  /** Approved project budget in USD. */
  budget_usd: number;
  /** Actual cost incurred to date in USD. */
  actual_cost_usd: number;
  /** Profit margin as a percentage ((budget - actual_cost) / budget × 100). */
  margin_percent: number;
  /** User ID of the project manager. */
  project_manager_id: string;
  /** User ID of the solutions architect assigned to this project. */
  solutions_architect_id: string;
  /** Free-form description of the project scope. */
  scope_description: string;
  /** Defined success criteria for project completion. */
  success_criteria: string;
  /** Number of milestones completed so far. */
  milestones_completed: number;
  /** Total number of milestones defined for this project. */
  milestones_total: number;
  /** RAG health status of the project. */
  health_status: "green" | "yellow" | "red";
  /** Free-form notes about known risks or concerns. */
  risk_notes: string;
  /** Number of approved change orders on this project. */
  change_orders_count: number;
  /** Total monetary value of approved change orders in USD. */
  change_order_value_usd: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: ServiceDelivery (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single deliverable within a service project. Tracks assignment,
 * progress, hours, acceptance, and quality.
 */
export interface ServiceDelivery {
  /** Unique deliverable identifier. */
  delivery_id: string;
  /** Foreign key to the parent ServiceProject. */
  project_id: string;
  /** Short name for the deliverable. */
  deliverable_name: string;
  /** Classification of the deliverable type. */
  deliverable_type: "document" | "config" | "training" | "workshop";
  /** Current status of the deliverable. */
  status: "not_started" | "in_progress" | "review" | "completed" | "accepted";
  /** User ID of the person assigned to produce this deliverable. */
  assigned_to: string;
  /** ISO-8601 date by which the deliverable is due. */
  due_date: string;
  /** ISO-8601 date when the deliverable was actually completed, or null. */
  completed_date: string | null;
  /** Estimated hours to produce this deliverable. */
  estimated_hours: number;
  /** Actual hours spent producing this deliverable. */
  actual_hours: number;
  /** Utilization percentage (estimated_hours / actual_hours × 100). */
  utilization_percent: number;
  /** Customer's acceptance decision for this deliverable. */
  acceptance_status: "pending" | "accepted" | "rejected" | "revision_requested";
  /** Free-form feedback from the customer on this deliverable. */
  customer_feedback: string;
  /** Internal quality score on a 1–10 scale. */
  quality_score: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: ResourceUtilization (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single resource utilization record for a given period. Tracks
 * billable vs. non-billable time, project assignments, and availability
 * for a services team member.
 */
export interface ResourceUtilization {
  /** Unique resource record identifier. */
  resource_id: string;
  /** Full name of the team member. */
  resource_name: string;
  /** Role / title, e.g. "Solutions Architect", "Implementation Consultant". */
  role: string;
  /** Reporting period, e.g. "2026-Q3", "2026-W36", "2026-09". */
  period: string;
  /** Number of billable hours logged in the period. */
  billable_hours: number;
  /** Number of non-billable hours logged in the period. */
  non_billable_hours: number;
  /** Total hours logged (billable + non-billable). */
  total_hours: number;
  /** Utilization percentage (billable_hours / total_hours × 100). */
  utilization_percent: number;
  /** Target utilization percentage for this role. */
  target_utilization_percent: number;
  /** Variance from target in percentage points (positive = above target). */
  variance_percent: number;
  /** IDs of projects this resource is assigned to. */
  projects_assigned: string[];
  /** Skill tags, e.g. ["React", "PostgreSQL", "AWS"]. */
  skills: string[];
  /** Current availability for new assignments. */
  availability_status: "available" | "partially_available" | "unavailable";
  /** Free-form notes, e.g. upcoming PTO, training, or constraints. */
  notes: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// DOMAIN 3: SUPPORT
// ═══════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: SupportTicket (22 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single customer support ticket. Tracks creation, assignment, SLA,
 * resolution, sentiment, and linkage to incidents/problems/changes.
 */
export interface SupportTicket {
  /** Unique ticket identifier (internal UUID). */
  ticket_id: string;
  /** Foreign key to the customer account. */
  account_id: string;
  /** Human-visible ticket number, e.g. "SUP-12345". */
  ticket_number: string;
  /** Short subject line of the ticket. */
  subject: string;
  /** Full description of the customer's issue or request. */
  description: string;
  /** Classification of the ticket type. */
  type: "incident" | "problem" | "question" | "feature_request" | "change_request";
  /** Current lifecycle status of the ticket. */
  status: "new" | "open" | "pending" | "on_hold" | "solved" | "closed";
  /** Priority level assigned to the ticket. */
  priority: "low" | "normal" | "high" | "urgent";
  /** Severity level (for incidents). */
  severity: "sev1" | "sev2" | "sev3" | "sev4";
  /** High-level category, e.g. "Integration", "Billing", "Performance". */
  category: string;
  /** Narrower sub-category within the main category. */
  sub_category: string;
  /** Name or ID of the person who reported the ticket. */
  reported_by: string;
  /** User ID of the agent currently assigned to the ticket. */
  assigned_to: string;
  /** Name or ID of the support team handling the ticket. */
  assigned_team: string;
  /** ISO-8601 datetime when the ticket was created. */
  created_at: string;
  /** ISO-8601 datetime when the first agent response was sent, or null. */
  first_response_at: string | null;
  /** ISO-8601 datetime when the ticket was resolved, or null. */
  resolved_at: string | null;
  /** ISO-8601 datetime when the ticket was closed, or null. */
  closed_at: string | null;
  /** Whether the ticket has breached its SLA commitment. */
  sla_breach: boolean;
  /** ISO-8601 datetime by which the SLA requires a resolution, or null. */
  sla_due_at: string | null;
  /** Total time from creation to resolution in hours. */
  resolution_time_hours: number;
  /** Inferred or surveyed sentiment of the customer on this ticket. */
  sentiment: "positive" | "neutral" | "negative" | "escalated";
  /** Current escalation level, if any. */
  escalation_status: "none" | "tier2" | "tier3" | "management" | "engineering";
  /** Customer effort score (1 = very easy, 5 = very difficult). */
  customer_effort_score: number;
  /** Customer satisfaction score (1–5 or 1–10 depending on survey). */
  csat_score: number;
  /** Free-form description of the root cause. */
  root_cause: string;
  /** Summary of the resolution applied. */
  resolution_summary: string;
  /** ID of the linked production incident, if applicable. */
  linked_incident: string;
  /** ID of the linked problem record, if applicable. */
  linked_problem: string;
  /** ID of the linked change request, if applicable. */
  linked_change: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: SupportMetrics (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single support operations metric measurement for a given period.
 * Captures volume, quality, speed, and satisfaction signals.
 */
export interface SupportMetrics {
  /** Unique metric measurement identifier. */
  metric_id: string;
  /** Human-readable name of the metric, e.g. "First Response Time". */
  metric_name: string;
  /** High-level category the metric belongs to. */
  metric_category: "volume" | "quality" | "speed" | "satisfaction";
  /** Reporting period, e.g. "2026-Q3", "2026-W36", "2026-09". */
  period: string;
  /** Measured value for the current period. */
  current_value: number;
  /** Target value the team is aiming for. */
  target_value: number;
  /** Unit of measurement, e.g. "tickets", "hours", "percent". */
  unit: string;
  /** Total number of tickets created in the period. */
  ticket_volume: number;
  /** Average first response time in hours. */
  first_response_time_hours: number;
  /** Average resolution time in hours. */
  resolution_time_hours: number;
  /** Percentage of tickets resolved within SLA. */
  sla_compliance_percent: number;
  /** Percentage of tickets resolved on the first agent response. */
  first_contact_resolution_percent: number;
  /** Number of unresolved tickets currently in the backlog. */
  backlog_count: number;
  /** Net change in backlog count compared to the prior period. */
  backlog_growth_rate: number;
  /** Percentage of solved tickets that were reopened. */
  ticket_reopen_rate_percent: number;
  /** Percentage of tickets escalated beyond tier 1. */
  escalation_rate_percent: number;
  /** Average customer satisfaction score for the period. */
  csat_score: number;
  /** Net Promoter Score for the period. */
  nps_score: number;
  /** Overall health indicator derived from metric thresholds. */
  health_status: "healthy" | "warning" | "critical";
  /** Direction of movement compared to the prior period. */
  trend: "improving" | "stable" | "declining";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: KnowledgeBase (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single knowledge-base article. Tracks content, publication status,
 * engagement metrics, and linked products/features.
 */
export interface KnowledgeBase {
  /** Unique article identifier. */
  article_id: string;
  /** Title of the article. */
  title: string;
  /** High-level category, e.g. "Getting Started", "Troubleshooting". */
  category: string;
  /** Narrower sub-category within the main category. */
  sub_category: string;
  /** Short summary of the article content. */
  content_summary: string;
  /** URL to the full article content. */
  full_content_url: string;
  /** Publication status of the article. */
  status: "draft" | "review" | "published" | "archived";
  /** Total number of times the article has been viewed. */
  views: number;
  /** Number of "helpful" votes from readers. */
  helpful_count: number;
  /** Number of "not helpful" votes from readers. */
  not_helpful_count: number;
  /** Number of times the article appeared in search results. */
  search_impressions: number;
  /** Percentage of search impressions that resulted in a click (0–100). */
  click_through_rate: number;
  /** User ID of the article author. */
  author_id: string;
  /** ISO-8601 datetime when the article was last updated. */
  last_updated: string;
  /** Product names or IDs this article is relevant to. */
  linked_products: string[];
  /** Feature names or IDs this article covers. */
  linked_features: string[];
}
