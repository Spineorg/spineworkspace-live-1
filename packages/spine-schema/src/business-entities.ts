/**
 * Canonical Business Entity Model & 40-Object Inventory
 *
 * Implements Canon 6.1 §4 (Canonical Business Entity Model) and
 * 02-BUSINESS-CONTEXT-SPINE-6.1 §C (Canonical Object Inventory).
 *
 * Every entity definition here specifies the real-world business context fields
 * required across all 13 operational domains (Executive, Sales, RevOps, CS,
 * Support, Marketing, Finance, Ops, Product, Engineering, People, Legal, Platform).
 */

/**
 * Canon 6.1 §C: Full 40 Canonical Business Object types.
 */
export const CANONICAL_OBJECT_TYPES = [
  "Organization",
  "Account",
  "Person",
  "Lead",
  "Opportunity",
  "Contract",
  "Subscription",
  "Product",
  "Order",
  "Invoice",
  "Payment",
  "Ticket",
  "Incident",
  "Interaction",
  "Meeting",
  "Task",
  "Work",
  "Project",
  "Campaign",
  "Employee",
  "Team",
  "Feature",
  "EngineeringIssue",
  "Repository",
  "Release",
  "Deployment",
  "Goal",
  "Decision",
  "Commitment",
  "KPI",
  "Signal",
  "KnowledgeRecord",
  "EvidenceRecord",
  "Policy",
  "Approval",
  "ExecutionPlan",
  "OutcomeEvent",
  "ContinuityRun",
  "ConnectionBinding",
  "Capability",
] as const;

export type CanonicalObjectType = (typeof CANONICAL_OBJECT_TYPES)[number];

// ─────────────────────────────────────────────────────────────────────────────
// 1. Organization
// ─────────────────────────────────────────────────────────────────────────────
export interface OrganizationEntity {
  legal_name: string;
  display_name: string;
  organization_type?:
    | "enterprise"
    | "smb"
    | "startup"
    | "subsidiary"
    | "holding"
    | "government"
    | "ngo";
  industry?: string;
  industry_subsegment?: string;
  website?: string;
  domain?: string;
  headquarters?: string;
  billing_address?: string;
  operating_regions?: string[];
  employee_count?: number;
  annual_revenue?: number;
  currency: string;
  lifecycle_stage?: "prospect" | "active" | "former" | "partner" | "vendor";
  account_status?: string;
  parent_organization_id?: string;
  owner_id?: string;
  strategic_tier?: "tier_1" | "tier_2" | "tier_3" | "strategic";
  health_score?: number;
  risk_score?: number;
  source_systems?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Account / Customer
// ─────────────────────────────────────────────────────────────────────────────
export interface AccountEntity {
  account_name: string;
  account_type?: "customer" | "prospect" | "partner" | "vendor" | "churned";
  customer_status?: "active" | "onboarding" | "at_risk" | "churned" | "dormant";
  lifecycle_stage?: "lead" | "opportunity" | "customer" | "evangelist" | "former_customer";
  industry?: string;
  sub_industry?: string;
  website?: string;
  domain?: string;
  employee_count?: number;
  annual_revenue?: number;
  territory?: string;
  region?: string;
  segment?: "smb" | "mid_market" | "enterprise" | "strategic";
  owner_id?: string;
  csm_id?: string;
  account_manager_id?: string;
  executive_sponsor_id?: string;
  parent_account_id?: string;
  customer_since?: string;
  renewal_date?: string;
  contract_value?: number;
  arr?: number;
  mrr?: number;
  total_contract_value?: number;
  payment_status?: "current" | "overdue" | "grace_period" | "defaulted";
  product_adoption?: number;
  usage_level?: "low" | "medium" | "high" | "critical";
  health_score?: number;
  commercial_risk?: number;
  churn_risk?: number;
  expansion_score?: number;
  relationship_strength?: "strong" | "neutral" | "weak" | "deteriorating";
  last_activity_at?: string;
  next_review_at?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Person / Contact
// ─────────────────────────────────────────────────────────────────────────────
export interface PersonEntity {
  first_name?: string;
  last_name?: string;
  full_name: string;
  email?: string;
  phone?: string;
  mobile?: string;
  title?: string;
  department?: string;
  role?: string;
  seniority?: "c_level" | "vp" | "director" | "manager" | "individual_contributor" | "other";
  account_id?: string;
  manager_id?: string;
  decision_role?:
    | "decision_maker"
    | "champion"
    | "influencer"
    | "blocker"
    | "user"
    | "economic_buyer";
  influence_level?: "high" | "medium" | "low";
  contact_status?: "active" | "inactive" | "bounced" | "unsubscribed";
  lifecycle_stage?: "lead" | "marketing_qualified" | "sales_qualified" | "opportunity" | "customer";
  timezone?: string;
  location?: string;
  preferred_channel?: "email" | "phone" | "slack" | "teams" | "in_person";
  consent_status?: "granted" | "revoked" | "implicit" | "pending";
  last_contact_at?: string;
  next_contact_at?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Lead
// ─────────────────────────────────────────────────────────────────────────────
export interface LeadEntity {
  lead_name: string;
  first_name?: string;
  last_name?: string;
  company?: string;
  email?: string;
  phone?: string;
  source?: string;
  campaign_id?: string;
  status: "new" | "contacted" | "qualifying" | "qualified" | "unqualified" | "converted";
  lifecycle_stage?: "raw" | "mql" | "sal" | "sql";
  score?: number;
  qualification_status?: "qualified" | "disqualified" | "in_progress" | "nurture";
  owner_id?: string;
  territory?: string;
  industry?: string;
  estimated_value?: number;
  converted_account_id?: string;
  converted_contact_id?: string;
  converted_opportunity_id?: string;
  last_activity_at?: string;
  next_action_at?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Opportunity / Deal
// ─────────────────────────────────────────────────────────────────────────────
export interface OpportunityEntity {
  opportunity_name: string;
  account_id: string;
  primary_contact_id?: string;
  owner_id: string;
  amount: number;
  currency: string;
  stage: string;
  probability: number;
  forecast_category?: "pipeline" | "best_case" | "commit" | "closed" | "omitted";
  expected_close_date: string;
  created_date?: string;
  sales_cycle_days?: number;
  source?: string;
  pipeline?: string;
  territory?: string;
  product_ids?: string[];
  competitor?: string;
  use_case?: string;
  next_step?: string;
  next_step_due_at?: string;
  decision_date?: string;
  contract_start?: string;
  risk_score?: number;
  health_score?: number;
  win_probability?: number;
  loss_reason?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Contract
// ─────────────────────────────────────────────────────────────────────────────
export interface ContractEntity {
  contract_number: string;
  account_id: string;
  contract_type?: "msa" | "sow" | "nda" | "order_form" | "sla" | "dpa" | "partnership";
  status: "draft" | "in_review" | "signed" | "active" | "expired" | "terminated";
  effective_date: string;
  start_date: string;
  end_date: string;
  renewal_date?: string;
  auto_renew?: boolean;
  notice_period_days?: number;
  contract_value: number;
  arr?: number;
  mrr?: number;
  currency: string;
  payment_terms?: string;
  governing_region?: string;
  owner_id: string;
  legal_owner_id?: string;
  commercial_owner_id?: string;
  document_ref?: string;
  obligations?: string[];
  renewal_risk?: number;
  compliance_status?: "compliant" | "pending_review" | "exception" | "breached";
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. Subscription
// ─────────────────────────────────────────────────────────────────────────────
export interface SubscriptionEntity {
  subscription_id: string;
  account_id: string;
  product_id?: string;
  plan: string;
  status: "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "paused";
  start_date: string;
  end_date?: string;
  renewal_date?: string;
  quantity?: number;
  unit_price?: number;
  mrr: number;
  arr: number;
  currency: string;
  billing_interval: "monthly" | "quarterly" | "annual" | "usage_based";
  trial_status?: "active" | "converted" | "expired" | "not_applicable";
  cancellation_date?: string;
  cancellation_reason?: string;
  payment_status?: string;
  usage?: Record<string, number | string>;
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. Product / Service
// ─────────────────────────────────────────────────────────────────────────────
export interface ProductEntity {
  product_name: string;
  product_code: string;
  description?: string;
  product_type?: "saas" | "service" | "hardware" | "add_on" | "platform";
  category?: string;
  lifecycle_status: "planned" | "alpha" | "beta" | "ga" | "deprecated" | "eol";
  version?: string;
  owner_id?: string;
  product_manager_id?: string;
  engineering_owner_id?: string;
  pricing_model?: "per_seat" | "flat" | "tiered" | "usage_based" | "hybrid";
  list_price?: number;
  currency: string;
  active_customers?: number;
  adoption_rate?: number;
  usage_metrics?: Record<string, number>;
  roadmap_status?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. Order
// ─────────────────────────────────────────────────────────────────────────────
export interface OrderEntity {
  order_number: string;
  account_id: string;
  order_date: string;
  status: "draft" | "submitted" | "processing" | "fulfilled" | "cancelled" | "returned";
  order_type?: "new_business" | "renewal" | "upgrade" | "addon" | "service";
  currency: string;
  subtotal: number;
  tax: number;
  discount?: number;
  total: number;
  payment_status: "unpaid" | "partially_paid" | "paid" | "refunded";
  fulfillment_status?: "pending" | "in_progress" | "fulfilled" | "failed";
  owner_id?: string;
  product_lines?: Array<{
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  contract_id?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. Invoice
// ─────────────────────────────────────────────────────────────────────────────
export interface InvoiceEntity {
  invoice_number: string;
  account_id: string;
  contract_id?: string;
  subscription_id?: string;
  invoice_date: string;
  due_date: string;
  currency: string;
  subtotal: number;
  tax: number;
  discount?: number;
  total: number;
  balance_due: number;
  payment_status: "draft" | "open" | "paid" | "uncollectible" | "void" | "overdue";
  collection_status?:
    | "normal"
    | "first_reminder"
    | "second_reminder"
    | "collections"
    | "written_off";
  paid_at?: string;
  aging_days?: number;
  payment_method?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. Ticket / Case / Incident
// ─────────────────────────────────────────────────────────────────────────────
export interface TicketEntity {
  ticket_number: string;
  account_id?: string;
  contact_id?: string;
  subject: string;
  description_ref?: string;
  type: "problem" | "incident" | "question" | "task" | "feature_request";
  status: "new" | "open" | "pending" | "on_hold" | "solved" | "closed";
  priority: "low" | "medium" | "high" | "urgent";
  severity?: "sev1" | "sev2" | "sev3" | "sev4";
  category?: string;
  subcategory?: string;
  channel?: "email" | "chat" | "phone" | "web" | "api" | "slack";
  created_at: string;
  first_response_at?: string;
  resolution_at?: string;
  sla_target?: string;
  sla_due_at?: string;
  sla_status?: "within_sla" | "approaching_breach" | "breached";
  assigned_to?: string;
  team?: string;
  escalation_status?: "none" | "tier_1" | "tier_2" | "executive";
  escalation_reason?: string;
  related_product_id?: string;
  related_feature_id?: string;
  root_cause?: string;
  customer_impact?: "single_user" | "multiple_users" | "all_users" | "outage";
  sentiment?: "positive" | "neutral" | "negative" | "frustrated";
  resolution?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 12. Interaction / Meeting
// ─────────────────────────────────────────────────────────────────────────────
export interface InteractionEntity {
  interaction_type: "meeting" | "call" | "email" | "chat" | "note" | "handoff" | "demo";
  subject: string;
  start_at: string;
  end_at?: string;
  duration_minutes?: number;
  participants: Array<{
    person_id?: string;
    email?: string;
    name?: string;
    role?: string;
  }>;
  account_id?: string;
  opportunity_id?: string;
  ticket_id?: string;
  project_id?: string;
  owner_id: string;
  channel?: string;
  summary_ref?: string;
  decisions?: string[];
  commitments?: string[];
  action_items?: string[];
  sentiment?: "positive" | "neutral" | "negative";
  follow_up_due_at?: string;
  source_reference?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 13. Task / Work Item
// ─────────────────────────────────────────────────────────────────────────────
export interface TaskEntity {
  title: string;
  description?: string;
  status: "todo" | "in_progress" | "blocked" | "in_review" | "done" | "cancelled";
  priority: "low" | "medium" | "high" | "urgent";
  owner_id: string;
  assignee_id?: string;
  creator_id?: string;
  due_at?: string;
  completed_at?: string;
  parent_work_id?: string;
  related_entity_type?: string;
  related_entity_id?: string;
  dependency_ids?: string[];
  blocker_ids?: string[];
  effort?: "small" | "medium" | "large" | "xlarge";
  estimate_hours?: number;
  actual_effort_hours?: number;
  next_action?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 14. Project
// ─────────────────────────────────────────────────────────────────────────────
export interface ProjectEntity {
  project_name: string;
  project_code: string;
  status: "planning" | "active" | "on_hold" | "completed" | "cancelled";
  lifecycle_stage?: "discovery" | "execution" | "delivery" | "monitoring";
  owner_id: string;
  sponsor_id?: string;
  team_id?: string;
  start_date: string;
  target_date: string;
  completed_date?: string;
  budget?: number;
  currency: string;
  actual_cost?: number;
  progress_percent: number;
  health_score?: number;
  risk_score?: number;
  objectives?: string[];
  dependencies?: string[];
  blockers?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 15. Campaign
// ─────────────────────────────────────────────────────────────────────────────
export interface CampaignEntity {
  campaign_name: string;
  campaign_type:
    | "email"
    | "webinar"
    | "paid_ads"
    | "event"
    | "content"
    | "partner"
    | "product_launch";
  status: "planning" | "active" | "paused" | "completed" | "archived";
  start_date: string;
  end_date?: string;
  owner_id: string;
  budget: number;
  spend: number;
  currency: string;
  audience?: string;
  channel?: string;
  source?: string;
  leads_generated?: number;
  opportunities_generated?: number;
  pipeline_generated?: number;
  revenue_attributed?: number;
  impressions?: number;
  clicks?: number;
  conversions?: number;
  cac?: number;
  roi?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// 16. Employee / Team Member
// ─────────────────────────────────────────────────────────────────────────────
export interface EmployeeEntity {
  employee_id: string;
  person_id: string;
  employment_status: "active" | "on_leave" | "terminated" | "contractor";
  employment_type: "full_time" | "part_time" | "contract" | "intern";
  title: string;
  department: string;
  manager_id?: string;
  location?: string;
  timezone?: string;
  start_date: string;
  end_date?: string;
  cost_center?: string;
  role: string;
  permissions_ref?: string;
  skills?: string[];
  capacity_hours_per_week?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// 17. Feature / Product Work
// ─────────────────────────────────────────────────────────────────────────────
export interface FeatureEntity {
  feature_name: string;
  description?: string;
  product_id: string;
  status:
    | "backlog"
    | "discovery"
    | "in_development"
    | "in_qa"
    | "in_release"
    | "shipped"
    | "abandoned";
  priority: "low" | "medium" | "high" | "critical";
  product_owner_id: string;
  engineering_owner_id?: string;
  target_release_id?: string;
  target_date?: string;
  business_value?: number;
  customer_value?: number;
  effort_estimate?: number;
  dependency_ids?: string[];
  risk_score?: number;
  adoption_target?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// 18. Bug / Engineering Issue
// ─────────────────────────────────────────────────────────────────────────────
export interface EngineeringIssueEntity {
  issue_key: string;
  title: string;
  type: "bug" | "task" | "chore" | "tech_debt" | "security";
  status: "open" | "in_progress" | "review" | "qa" | "resolved" | "closed";
  priority: "p0" | "p1" | "p2" | "p3";
  severity?: "blocker" | "critical" | "major" | "minor";
  repository: string;
  project_id?: string;
  feature_id?: string;
  assignee_id?: string;
  reporter_id?: string;
  created_at: string;
  resolved_at?: string;
  release_id?: string;
  customer_impact?: string;
  root_cause?: string;
  environment?: "development" | "staging" | "production";
}

// ─────────────────────────────────────────────────────────────────────────────
// 19. Release / Deployment
// ─────────────────────────────────────────────────────────────────────────────
export interface ReleaseEntity {
  release_id: string;
  version: string;
  product_id: string;
  status: "planning" | "in_progress" | "staged" | "deployed" | "rolled_back" | "cancelled";
  planned_at: string;
  deployed_at?: string;
  environment: "staging" | "production" | "canary";
  owner_id: string;
  change_summary?: string;
  feature_ids?: string[];
  issue_ids?: string[];
  deployment_id?: string;
  rollback_available?: boolean;
  deployment_health?: "healthy" | "degraded" | "failed";
  incident_count?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// 20. Knowledge / Document Record
// ─────────────────────────────────────────────────────────────────────────────
export interface KnowledgeRecordEntity {
  title: string;
  document_type:
    | "sop"
    | "guide"
    | "policy"
    | "architecture"
    | "decision_log"
    | "meeting_notes"
    | "customer_brief";
  source_system: string;
  source_record_id?: string;
  author_id: string;
  owner_id: string;
  created_at: string;
  modified_at: string;
  effective_date?: string;
  expiry_date?: string;
  classification: "public" | "internal" | "confidential" | "restricted";
  content_ref: string;
  chunk_refs?: string[];
  embedding_ref?: string;
  linked_entity_ids?: string[];
  linked_work_ids?: string[];
  evidence_status: "unverified" | "verified" | "contested" | "authoritative";
  promotion_status: "draft" | "proposed" | "approved" | "promoted" | "archived";
}

// ─────────────────────────────────────────────────────────────────────────────
// Canonical Entity Model Map
// ─────────────────────────────────────────────────────────────────────────────
export type CanonicalEntityModelMap = {
  Organization: OrganizationEntity;
  Account: AccountEntity;
  Person: PersonEntity;
  Lead: LeadEntity;
  Opportunity: OpportunityEntity;
  Contract: ContractEntity;
  Subscription: SubscriptionEntity;
  Product: ProductEntity;
  Order: OrderEntity;
  Invoice: InvoiceEntity;
  Ticket: TicketEntity;
  Interaction: InteractionEntity;
  Task: TaskEntity;
  Project: ProjectEntity;
  Campaign: CampaignEntity;
  Employee: EmployeeEntity;
  Feature: FeatureEntity;
  EngineeringIssue: EngineeringIssueEntity;
  Release: ReleaseEntity;
  KnowledgeRecord: KnowledgeRecordEntity;
};
