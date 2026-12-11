/**
 * Canonical Business Context Fields, Domains, & Universal Field Groups
 *
 * Implements Canon 6.1 §B (Universal Field Groups), §D (Business Domain Coverage),
 * and §7 (Human + AI Interaction Contract).
 *
 * Business Context is the center; without business context, tool invocations
 * and raw data are meaningless.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Canon 6.1 §B Universal Field Groups
// ─────────────────────────────────────────────────────────────────────────────

/** 1. Identity field group */
export interface IdentityFieldGroup {
  id: string;
  tenant_id: string;
  workspace_id: string;
  entity_type: string;
  external_ids: Record<string, string>;
  source_record_refs: string[];
}

/** 2. Lifecycle field group */
export interface LifecycleFieldGroup {
  status: string;
  lifecycle_stage?: string;
  created_at: string;
  updated_at: string;
  first_seen_at: string;
  last_seen_at: string;
  deleted_at?: string | null;
}

/** 3. Ownership field group */
export interface OwnershipFieldGroup {
  owner_id: string;
  team_id?: string;
  department?: string;
  role?: string;
  responsible_principal?: string;
}

/** 4. Commercial field group */
export interface CommercialFieldGroup {
  currency: string;
  amount?: number;
  contract_value?: number;
  arr?: number;
  mrr?: number;
  price?: number;
  quantity?: number;
  payment_status?: string;
}

/** 5. Time field group */
export interface TimeFieldGroup {
  start_date?: string;
  end_date?: string;
  due_at?: string;
  renewal_date?: string;
  effective_date?: string;
  period_start?: string;
  period_end?: string;
}

/** 6. Health / Risk field group */
export interface HealthRiskFieldGroup {
  health_score?: number;
  risk_score?: number;
  priority?: string;
  severity?: string;
  confidence?: number;
  trend?: string;
  impact?: string;
}

/** 7. Relationships field group */
export interface RelationshipsFieldGroup {
  parent_id?: string;
  account_id?: string;
  contact_id?: string;
  related_entity_ids?: string[];
  dependency_ids?: string[];
  blocker_ids?: string[];
}

/** 8. Evidence field group */
export interface EvidenceFieldGroup {
  source_links?: string[];
  source_record_refs?: string[];
  evidence_refs?: string[];
  provenance?: Record<string, unknown>;
  freshness_at: string;
}

/** 9. Interaction field group */
export interface InteractionFieldGroup {
  available_capabilities?: string[];
  approval_required?: boolean;
  required_authority?: string;
  next_action?: string;
  next_best_work?: string;
  watchable?: boolean;
  shareable?: boolean;
}

/** 10. Governance field group */
export interface GovernanceFieldGroup {
  visibility_scope: string;
  classification: string;
  policy_refs?: string[];
  authority_context?: string;
  audit_ref?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Canon 6.1 §D Business Domain Context Schemas
// ─────────────────────────────────────────────────────────────────────────────

/** Executive Domain Context */
export interface ExecutiveContext {
  mission?: string;
  objective: string;
  strategic_priority: string;
  target: number;
  actual: number;
  variance: number;
  owner_id: string;
  deadline?: string;
  risk?: string;
  dependencies?: string[];
  decision?: string;
  rationale?: string;
}

/** Sales Domain Context */
export interface SalesContext {
  lead_source?: string;
  qualification_status?: string;
  stage: string;
  amount: number;
  probability: number;
  forecast_category: string;
  expected_close_date: string;
  sales_cycle_days?: number;
  owner_id: string;
  next_step?: string;
  competitor?: string;
  use_case?: string;
  win_probability?: number;
  loss_reason?: string;
}

/** RevOps Domain Context */
export interface RevOpsContext {
  pipeline_value: number;
  pipeline_coverage: number;
  stage_conversion?: number;
  velocity?: number;
  win_rate: number;
  quota?: number;
  quota_attainment?: number;
  forecast: number;
  forecast_accuracy?: number;
  cac?: number;
  ltv?: number;
  arr: number;
  mrr: number;
  expansion?: number;
  contraction?: number;
  churn: number;
}

/** Customer Success Domain Context */
export interface CustomerSuccessContext {
  health_score: number;
  adoption: number;
  usage?: number;
  renewal_date: string;
  renewal_risk?: number;
  success_plan?: string;
  nrr?: number;
  grr?: number;
  time_to_value?: number;
  open_risks?: string[];
  executive_sponsor_id?: string;
  last_review_at?: string;
  next_review_at?: string;
}

/** Support Domain Context */
export interface SupportContext {
  severity: string;
  priority: string;
  category: string;
  sla_target?: string;
  sla_due_at?: string;
  sla_status: "within_sla" | "approaching_breach" | "breached";
  first_response_at?: string;
  resolution_at?: string;
  backlog_state?: string;
  escalation_status?: string;
  customer_impact?: string;
  root_cause?: string;
  sentiment?: string;
}

/** Marketing Domain Context */
export interface MarketingContext {
  budget: number;
  spend: number;
  channel: string;
  audience?: string;
  leads_generated?: number;
  mql?: number;
  sql?: number;
  opportunities_generated?: number;
  pipeline_generated?: number;
  revenue_attributed?: number;
  impressions?: number;
  clicks?: number;
  conversions?: number;
  cpl?: number;
  cac?: number;
  roi?: number;
  roas?: number;
}

/** Finance Domain Context */
export interface FinanceContext {
  invoice_date?: string;
  due_date?: string;
  balance_due?: number;
  payment_status: string;
  aging_days?: number;
  revenue: number;
  mrr: number;
  arr: number;
  gross_margin?: number;
  cash: number;
  burn: number;
  runway: number;
  dso?: number;
  budget?: number;
  actual?: number;
  variance?: number;
}

/** Operations Domain Context */
export interface OperationsContext {
  process_name: string;
  owner_id: string;
  status: string;
  cycle_time?: number;
  throughput?: number;
  sla?: string;
  exception_rate?: number;
  backlog?: number;
  automation_rate?: number;
  dependencies?: string[];
  blockers?: string[];
}

/** Product Domain Context */
export interface ProductContext {
  business_value?: number;
  customer_value?: number;
  priority: string;
  target_date?: string;
  adoption_target?: number;
  adoption_actual?: number;
  status: string;
  dependency_ids?: string[];
  risk_score?: number;
  roadmap_status?: string;
}

/** Engineering Domain Context */
export interface EngineeringContext {
  repository: string;
  issue_type: string;
  severity: string;
  priority: string;
  assignee_id?: string;
  created_at: string;
  resolved_at?: string;
  release_id?: string;
  environment?: string;
  deployment_health?: string;
  cycle_time?: number;
  lead_time?: number;
  deployment_frequency?: number;
  change_failure_rate?: number;
  mttr?: number;
}

/** People Domain Context */
export interface PeopleContext {
  employment_status: string;
  employment_type: string;
  title: string;
  department: string;
  manager_id?: string;
  location?: string;
  capacity?: number;
  skills?: string[];
  cost_center?: string;
  start_date: string;
  end_date?: string;
  open_role?: string;
}

/** Legal Domain Context */
export interface LegalContext {
  contract_type: string;
  effective_date: string;
  end_date: string;
  renewal_date?: string;
  notice_period?: number;
  obligation?: string[];
  compliance_status: string;
  risk_level: string;
  legal_owner_id: string;
  approval_state: string;
}

/** Platform / Administration Domain Context */
export interface PlatformContext {
  provider: string;
  connection_status: string;
  scopes: string[];
  consent: boolean;
  policy_grants: string[];
  capability_grants: string[];
  primary_route?: string;
  health: "healthy" | "degraded" | "revoked" | "error";
  freshness?: string;
  sync_state?: string;
  reconciliation_state?: string;
  revocation?: boolean;
  schema_version: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Canon 6.1 §7 Human + AI Interaction Metadata
// ─────────────────────────────────────────────────────────────────────────────

export interface InteractionMetadata {
  readable: boolean;
  searchable: boolean;
  explainable: boolean;
  actionable: boolean;
  editable: boolean;
  approvable: boolean;
  delegable: boolean;
  shareable: boolean;
  watchable: boolean;
  related_entities: string[];
  available_capabilities: string[];
  required_authority: string;
  approval_required: boolean;
  risk_level: "low" | "medium" | "high" | "critical";
  evidence_required: boolean;
  freshness: string;
  provenance: string;
  next_best_work?: string;
}

export interface HumanFacingSummary {
  display_name: string;
  summary: string;
  status: string;
  owner?: string;
  priority?: string;
  deadline?: string;
  health?: string;
  risk?: string;
  next_action?: string;
  related_work?: string[];
  recent_activity?: string[];
  evidence?: string[];
  source_links?: string[];
  available_actions?: string[];
  approval_state?: string;
}

export interface AIFacingContext {
  entity_identity: string;
  semantic_type: string;
  business_role: string;
  relationships: Record<string, string[]>;
  current_state: Record<string, unknown>;
  historical_state?: Record<string, unknown>;
  signals: string[];
  goals: string[];
  constraints: string[];
  authority: string;
  available_capabilities: string[];
  required_evidence: string[];
  freshness: string;
  provenance: Record<string, unknown>;
  confidence: number;
  work_context?: string;
  continuity_context?: string;
  policy_context?: string;
}
