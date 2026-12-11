/**
 * Account-Centric Spine Schema — Mirrors the Real Neon Postgres Database
 *
 * This file maps directly to the actual database tables defined in:
 * - sql-migrations/055_adaptive_spine_12x11_full.sql (Neon Postgres)
 * - sql-migrations/080_canonical_spine_entities.sql (D1 Edge)
 * - services/spine/src/schema.sql.ts (D1 Connectors)
 *
 * Account is the root anchor. Every department table references account_id.
 * The spine owns connection state. Connector data flows from spine.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Root Anchor — spine.account
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Root business entity. All other domain tables hang off it.
 * Maps to: spine.account
 */
export interface SpineAccount {
  account_id: string; // UUID
  tenant_id: string; // TEXT, references tenant_spine_config
  account_name: string;
  industry_vertical: string | null;
  industry_subsector: string | null;
  geography: string | null;
  country: string | null;
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "ENDED";
  created_at: string; // TIMESTAMPTZ
  updated_at: string; // TIMESTAMPTZ
  goal_refs: string[]; // UUID[]
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Spine Tables — spine.*
// ─────────────────────────────────────────────────────────────────────────────

/**
 * People – internal or external – attached to an account.
 * Maps to: spine.contact
 */
export interface SpineContact {
  contact_id: string; // UUID
  tenant_id: string;
  account_id: string; // FK → spine.account
  full_name: string;
  email: string | null;
  role: string | null;
  department: string | null;
  region: string | null;
  slack_user_id: string | null;
  active_status: boolean;
  created_at: string;
  updated_at: string;
  goal_refs: string[];
}

/**
 * Strategic/operational target – every KPI/initiative must reference a goal.
 * Maps to: spine.goal
 */
export interface SpineGoal {
  goal_id: string; // UUID
  tenant_id: string;
  name: string;
  description: string | null;
  target_value: number | null;
  current_value: number;
  metric_name: string | null;
  period_start: string | null; // TIMESTAMPTZ
  period_end: string | null;
  progress_pct: number; // GENERATED: 100 * current_value / target_value
  status: "ON_TRACK" | "AT_RISK" | "ACHIEVED" | "OFF_TRACK";
  created_at: string;
  updated_at: string;
}

/**
 * Central numeric KPI store – source for Signals & THINK.
 * Maps to: spine.metric
 */
export interface SpineMetric {
  metric_id: string; // UUID
  tenant_id: string;
  account_id: string; // FK → spine.account
  category: string; // e.g. "Performance", "Reliability", "Business"
  name: string;
  current_value: number;
  target_value: number | null;
  threshold_warning: number | null;
  threshold_critical: number | null;
  unit: string | null; // e.g. "ms", "%", "USD", "count"
  measurement_freq: string | null; // e.g. "daily", "weekly", "monthly"
  last_measured: string | null; // TIMESTAMPTZ
  health_status: "INFO" | "WARNING" | "CRITICAL" | null;
  trend_is_good: boolean | null;
  linked_capability: string | null; // UUID
  goal_id: string | null; // FK → spine.goal
  created_at: string;
  updated_at: string;
}

/**
 * Derived delta with score.
 * Maps to: spine.signal
 */
export interface SpineSignal {
  signal_id: string; // UUID
  tenant_id: string;
  entity_type: string;
  entity_id: string; // UUID
  signal_type: string;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  description: string | null;
  delta_value: number | null;
  delta_percent: number | null;
  baseline_value: number | null;
  current_value: number | null;
  status: "ACTIVE" | "ACKNOWLEDGED" | "RESOLVED" | "DISMISSED";
  owner_id: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: spine.context_extraction
 */
export interface SpineContextExtraction {
  extraction_id: string;
  tenant_id: string;
  source_type: string; // "email", "meeting", "chat", "document"
  source_id: string;
  account_id: string | null;
  extracted_text: string;
  summary: string | null;
  entities_mentioned: string[]; // JSON array
  sentiment: number | null; // -1.0 to 1.0
  created_at: string;
}

/**
 * Maps to: spine.file
 */
export interface SpineFile {
  file_id: string;
  tenant_id: string;
  account_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  storage_path: string; // R2 path
  uploaded_by: string | null;
  created_at: string;
}

/**
 * Maps to: spine.evidence_ref
 */
export interface SpineEvidenceRef {
  evidence_id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  evidence_type: string; // "document", "email", "meeting", "metric"
  reference_url: string | null;
  description: string | null;
  created_at: string;
}

/**
 * Maps to: spine.action
 */
export interface SpineAction {
  action_id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  action_type: string; // "created", "updated", "escalated", "resolved"
  actor_type: string; // "user", "twin", "agent", "system"
  actor_id: string | null;
  description: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

/**
 * Maps to: spine.audit_log
 */
export interface SpineAuditLog {
  audit_id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  operation: string; // "insert", "update", "delete"
  actor_type: string;
  actor_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Department Tables — sales.*, cs.*, support.*, etc.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maps to: sales.deal
 */
export interface SalesDeal {
  deal_id: string; // UUID
  tenant_id: string;
  account_id: string; // FK → spine.account
  deal_name: string;
  stage: string;
  amount: number;
  currency: string;
  probability: number;
  close_date: string | null;
  owner_id: string | null;
  status: "OPEN" | "WON" | "LOST";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: sales.opportunity
 */
export interface SalesOpportunity {
  opportunity_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  stage: string;
  amount: number;
  probability: number;
  close_date: string | null;
  source: string | null;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: marketing.campaign
 */
export interface MarketingCampaign {
  campaign_id: string;
  tenant_id: string;
  name: string;
  type: string; // "email", "social", "event", "webinar"
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "ENDED";
  budget: number | null;
  spend: number;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: marketing.interaction_event
 */
export interface MarketingInteractionEvent {
  event_id: string;
  tenant_id: string;
  campaign_id: string;
  contact_id: string | null;
  event_type: string; // "opened", "clicked", "converted", "bounced"
  channel: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

/**
 * Maps to: revops.quota
 */
export interface RevOpsQuota {
  quota_id: string;
  tenant_id: string;
  period: string; // e.g. "Q3 2026"
  owner_id: string;
  target_amount: number;
  actual_amount: number;
  attainment_pct: number; // GENERATED
  status: "ON_TRACK" | "AT_RISK" | "ACHIEVED" | "OFF_TRACK";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: revops.forecast
 */
export interface RevOpsForecast {
  forecast_id: string;
  tenant_id: string;
  period: string;
  category: string; // "pipeline", "best_case", "commit", "closed"
  amount: number;
  count: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: revops.kpi
 */
export interface RevOpsKPI {
  kpi_id: string;
  tenant_id: string;
  name: string;
  category: string;
  current_value: number;
  target_value: number | null;
  unit: string | null;
  period: string;
  health_status: "ON_TRACK" | "AT_RISK" | "OFF_TRACK";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: cs.account_health
 */
export interface CSAccountHealth {
  health_id: string;
  tenant_id: string;
  account_id: string; // FK → spine.account
  health_score: number; // 0-100
  health_trend: "IMPROVING" | "STABLE" | "DECLINING";
  renewal_date: string | null;
  days_to_renewal: number | null;
  renewal_risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  nrr_pct: number | null;
  grr_pct: number | null;
  last_qbr_date: string | null;
  next_qbr_date: string | null;
  csm_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: cs.renewal
 */
export interface CSRenewal {
  renewal_id: string;
  tenant_id: string;
  account_id: string;
  renewal_date: string;
  current_arr: number;
  proposed_arr: number | null;
  status:
    | "NOT_STARTED"
    | "ENGAGED"
    | "PROPOSAL_SENT"
    | "NEGOTIATING"
    | "CLOSED_WON"
    | "CLOSED_LOST";
  risk_score: number | null;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: cs.outcome
 */
export interface CSOutcome {
  outcome_id: string;
  tenant_id: string;
  account_id: string;
  outcome_statement: string;
  linked_goal_id: string | null;
  baseline_value: number | null;
  current_value: number | null;
  target_value: number | null;
  status: "NOT_STARTED" | "IN_PROGRESS" | "ACHIEVED" | "MISSED";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: cs.risk_register
 */
export interface CSRiskRegister {
  risk_id: string;
  tenant_id: string;
  account_id: string;
  risk_category: string;
  title: string;
  description: string | null;
  impact_score: number; // 1-5
  probability_score: number; // 1-5
  risk_score: number; // GENERATED: impact * probability
  risk_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  mitigation_strategy: string | null;
  status: "IDENTIFIED" | "MITIGATING" | "RESOLVED";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: support.ticket
 */
export interface SupportTicket {
  ticket_id: string;
  tenant_id: string;
  account_id: string; // FK → spine.account
  ticket_number: string;
  subject: string;
  description: string | null;
  type: string; // "incident", "problem", "question", "feature_request"
  status: "NEW" | "OPEN" | "PENDING" | "ON_HOLD" | "RESOLVED" | "CLOSED";
  priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  severity: "SEV1" | "SEV2" | "SEV3" | "SEV4" | null;
  category: string | null;
  assigned_to: string | null;
  first_response_at: string | null;
  resolved_at: string | null;
  sla_breached: boolean;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | "ESCALATED" | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: support.csat
 */
export interface SupportCSAT {
  csat_id: string;
  tenant_id: string;
  ticket_id: string;
  account_id: string;
  score: number; // 1-5
  feedback: string | null;
  created_at: string;
}

/**
 * Maps to: eng.sprint
 */
export interface EngSprint {
  sprint_id: string;
  tenant_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: "PLANNING" | "ACTIVE" | "COMPLETED";
  velocity: number | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: eng.incident
 */
export interface EngIncident {
  incident_id: string;
  tenant_id: string;
  title: string;
  severity: "SEV1" | "SEV2" | "SEV3" | "SEV4";
  status: "OPEN" | "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED" | "CLOSED";
  detected_at: string;
  resolved_at: string | null;
  mttr_minutes: number | null;
  affected_services: string[]; // JSON array
  root_cause: string | null;
  commander_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: eng.deploy
 */
export interface EngDeploy {
  deploy_id: string;
  tenant_id: string;
  version: string;
  environment: "STAGING" | "PRODUCTION";
  status: "PENDING" | "IN_PROGRESS" | "SUCCESS" | "ROLLED_BACK";
  deployed_by: string | null;
  deployed_at: string | null;
  rollback_count: number;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: product.feature
 */
export interface ProductFeature {
  feature_id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  status: "BACKLOG" | "PLANNED" | "IN_PROGRESS" | "SHIPPED" | "CANCELLED";
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  adoption_rate: number | null;
  linked_goal_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: product.usage_metric
 */
export interface ProductUsageMetric {
  usage_id: string;
  tenant_id: string;
  account_id: string;
  feature_id: string | null;
  metric_name: string;
  metric_value: number;
  period: string;
  created_at: string;
}

/**
 * Maps to: finance.invoice
 */
export interface FinanceInvoice {
  invoice_id: string;
  tenant_id: string;
  account_id: string; // FK → spine.account
  invoice_number: string;
  amount: number;
  currency: string;
  status: "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED";
  invoice_date: string;
  due_date: string;
  paid_date: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: finance.payment
 */
export interface FinancePayment {
  payment_id: string;
  tenant_id: string;
  invoice_id: string;
  amount: number;
  payment_method: string | null;
  payment_date: string;
  created_at: string;
}

/**
 * Maps to: finance.rev_rec_schedule
 */
export interface FinanceRevRecSchedule {
  schedule_id: string;
  tenant_id: string;
  invoice_id: string;
  period_start: string;
  period_end: string;
  recognized_amount: number;
  status: "PENDING" | "RECOGNIZED" | "DEFERRED";
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: finance.cash_flow
 */
export interface FinanceCashFlow {
  flow_id: string;
  tenant_id: string;
  period: string;
  inflow: number;
  outflow: number;
  net_flow: number; // GENERATED
  balance: number;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: legal.contract
 */
export interface LegalContract {
  contract_id: string;
  tenant_id: string;
  account_id: string; // FK → spine.account
  contract_name: string;
  contract_type: string; // "MSA", "NDA", "SOW", "ORDER_FORM"
  status: "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "EXPIRED" | "TERMINATED";
  effective_date: string | null;
  end_date: string | null;
  renewal_date: string | null;
  auto_renew: boolean;
  total_value: number | null;
  risk_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: legal.clause
 */
export interface LegalClause {
  clause_id: string;
  tenant_id: string;
  contract_id: string;
  clause_type: string;
  text: string;
  risk_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  created_at: string;
}

/**
 * Maps to: legal.obligation
 */
export interface LegalObligation {
  obligation_id: string;
  tenant_id: string;
  contract_id: string;
  description: string;
  due_date: string | null;
  status: "PENDING" | "FULFILLED" | "OVERDUE";
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: hr.employee
 */
export interface HREmployee {
  employee_id: string;
  tenant_id: string;
  first_name: string;
  last_name: string;
  email: string;
  title: string;
  department: string;
  manager_id: string | null;
  employment_type: "FULL_TIME" | "PART_TIME" | "CONTRACTOR" | "INTERN";
  employment_status: "ACTIVE" | "ON_LEAVE" | "TERMINATED";
  start_date: string;
  end_date: string | null;
  location: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: hr.comp_band
 */
export interface HRCompBand {
  band_id: string;
  tenant_id: string;
  title: string;
  level: string;
  min_salary: number;
  max_salary: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: hr.engagement
 */
export interface HREngagement {
  engagement_id: string;
  tenant_id: string;
  employee_id: string;
  survey_name: string;
  score: number;
  response_date: string;
  created_at: string;
}

/**
 * Maps to: hr.attrition_risk
 */
export interface HRAttritionRisk {
  risk_id: string;
  tenant_id: string;
  employee_id: string;
  risk_score: number; // 0-100
  risk_factors: string[]; // JSON array
  last_assessed: string;
  created_at: string;
  updated_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Industry Extensions — industry_saas.*, industry_ps.*, etc.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maps to: industry_saas.product_usage
 */
export interface IndustrySaaSProductUsage {
  usage_id: string;
  tenant_id: string;
  account_id: string;
  feature_name: string;
  usage_count: number;
  period: string;
  created_at: string;
}

/**
 * Maps to: industry_saas.subscription
 */
export interface IndustrySaaSSubscription {
  subscription_id: string;
  tenant_id: string;
  account_id: string;
  plan_name: string;
  mrr: number;
  arr: number;
  status: "ACTIVE" | "TRIALING" | "PAST_DUE" | "CANCELED";
  start_date: string;
  renewal_date: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: industry_ps.project
 */
export interface IndustryPSProject {
  project_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  status: "SCOPING" | "ACTIVE" | "COMPLETED" | "ON_HOLD";
  budget: number | null;
  actual_cost: number;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: industry_ps.resource_allocation
 */
export interface IndustryPSResourceAllocation {
  allocation_id: string;
  tenant_id: string;
  project_id: string;
  employee_id: string;
  hours_allocated: number;
  hours_actual: number;
  utilization_pct: number; // GENERATED
  created_at: string;
  updated_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// D1 Edge Tables — spine_entities, spine_relationships, etc.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generic entity store (D1/SQLite edge cache).
 * Maps to: spine_entities
 */
export interface SpineEntity {
  id: string; // UUID
  canonical_id: string; // Stable identity; survives merges
  entity_type: string; // Root concept: 'Organization', 'Person', etc.
  tenant_id: string;
  version: number;
  name: string | null;
  status: string; // 'draft', 'active', 'archived', 'deleted'
  schema_version: string;
  domain: string | null; // 'SALES', 'CS', 'FINANCE', etc.
  industry: string | null;
  role: string | null;
  department: string | null;
  payload: string; // JSON blob
  source_connector: string | null;
  source_record_id: string | null;
  evidence_refs: string; // JSON array
  valid_from: number; // Unix timestamp
  valid_until: number | null; // NULL = current version
  created_at: number;
  updated_at: number;
}

/**
 * Typed, directed edges between entities.
 * Maps to: spine_relationships
 */
export interface SpineRelationship {
  id: string;
  tenant_id: string;
  from_canonical_id: string;
  from_type: string;
  to_canonical_id: string;
  to_type: string;
  relation_type: string; // 'owns', 'belongs_to', 'depends_on', etc.
  metadata: string; // JSON: { weight, confidence, start_date, end_date }
  valid_from: number;
  valid_until: number | null;
  created_at: number;
}

/**
 * Append-only timeline of every mutation.
 * Maps to: spine_timeline
 */
export interface SpineTimelineEvent {
  id: string;
  tenant_id: string;
  entity_canonical_id: string;
  entity_type: string;
  entity_version: number;
  event_type: string; // 'created', 'updated', 'promoted', etc.
  operation: string; // 'insert', 'append', 'delete'
  actor_type: string; // 'pipeline', 'user', 'twin', 'system', 'connector'
  actor_id: string | null;
  actor_connector: string | null;
  evidence_refs: string; // JSON array
  correlation_id: string | null;
  payload: string; // JSON: { before, after, delta, rationale }
  timestamp: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// D1 Connector Tables — connections, connectors, sync-jobs, etc.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maps to: connections (D1)
 */
export interface D1Connection {
  id: string;
  tenant_id: string;
  provider: string;
  credential_provider: string;
  authorization_ref: string;
  status: string; // 'pending', 'connected', 'error', 'expired'
  scopes: string; // JSON array
  health_json: string; // JSON: { healthy, lastChecked }
  last_validated_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: connectors (D1)
 */
export interface D1Connector {
  id: string;
  tenant_id: string;
  name: string;
  provider: string;
  version: string;
  status: string; // 'installed', 'active', 'error'
  configuration_json: string;
  capabilities_json: string;
  supported_entities_json: string;
  supported_events_json: string;
  last_sync_at: string | null;
  last_success_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Maps to: "sync-jobs" (D1)
 */
export interface D1SyncJob {
  id: string;
  tenant_id: string;
  connector_id: string;
  connection_id: string;
  mode: string; // 'incremental', 'full'
  status: string; // 'pending', 'running', 'completed', 'failed'
  started_at: string;
  completed_at: string | null;
  records_processed: number;
  cursor: string | null;
  errors_json: string;
  metrics_json: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified Account Hub — Everything that happens across an Account
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The unified read model for an Account.
 * Aggregates data from all department tables.
 */
export interface SpineAccountHub {
  account: SpineAccount;
  contacts: SpineContact[];
  goals: SpineGoal[];
  metrics: SpineMetric[];
  signals: SpineSignal[];
  deals: SalesDeal[];
  opportunities: SalesOpportunity[];
  health: CSAccountHealth | null;
  renewals: CSRenewal[];
  risks: CSRiskRegister[];
  tickets: SupportTicket[];
  invoices: FinanceInvoice[];
  contracts: LegalContract[];
  features: ProductFeature[];
  incidents: EngIncident[];
  employees: HREmployee[];
  evidence: SpineEvidenceRef[];
  actions: SpineAction[];
  activity_count: number;
  active_domain_count: number;
  connected_connector_count: number;
}
