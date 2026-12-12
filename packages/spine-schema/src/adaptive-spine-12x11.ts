/**
 * Adaptive Spine 12 Functional Domains x 11 Industry Verticals Matrix
 *
 * Implements the full database matrix from:
 * - 050_adaptive_spine_12_domains.sql
 * - 055_adaptive_spine_12x11_full.sql
 *
 * All domain tables and industry extension tables hang off the universal
 * Account Anchor (spine.account), providing progressive disclosure and
 * tenant-configurable operational depth.
 */

// ─── Global Status & Severity Enums ─────────────────────────────────────────

export type GlobalStatus =
  | "DRAFT"
  | "PENDING"
  | "ACTIVE"
  | "PAUSED"
  | "ENDED"
  | "OPEN"
  | "IN_PROGRESS"
  | "RESOLVED"
  | "CLOSED"
  | "ON_TRACK"
  | "AT_RISK"
  | "ACHIEVED"
  | "OFF_TRACK"
  | "APPROVED"
  | "DENIED"
  | "REVIEWED"
  | "HIGH"
  | "MEDIUM"
  | "LOW"
  | "CRITICAL"
  | "WARNING"
  | "INFO";

export type GlobalSeverity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type GlobalChannel = "EMAIL" | "WHATSAPP" | "SMS" | "SOCIAL" | "PUSH" | "ADS";

// ─── 12 Functional Domains ──────────────────────────────────────────────────

export const ADAPTIVE_FUNCTIONAL_DOMAINS = [
  "sales",
  "marketing",
  "revops",
  "cs",
  "support",
  "eng",
  "product",
  "finance",
  "legal",
  "hr",
  "sc",
  "svc",
] as const;

export type AdaptiveFunctionalDomain = (typeof ADAPTIVE_FUNCTIONAL_DOMAINS)[number];

// ─── 11 Industry Verticals ──────────────────────────────────────────────────

export const INDUSTRY_VERTICALS = [
  "saas",
  "professional_services",
  "healthcare",
  "education",
  "manufacturing",
  "automotive",
  "retail",
  "financial_services",
  "logistics",
  "media",
  "public_sector",
] as const;

export type IndustryVertical = (typeof INDUSTRY_VERTICALS)[number];

// ─── Domain 1: Sales ────────────────────────────────────────────────────────

export interface SpineDeal {
  deal_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  amount: number;
  stage: string; // "Prospect", "Discovery", "Proposal", "Closed-Won", "Closed-Lost"
  close_date?: string;
  owner_id?: string;
  created_at?: string;
  updated_at?: string;
  goal_refs?: string[];
}

export interface SpineOpportunity {
  opportunity_id: string;
  tenant_id: string;
  account_id: string;
  deal_id?: string;
  name: string;
  pipeline_stage: string;
  estimated_revenue: number;
  probability_pct: number;
  created_at?: string;
  updated_at?: string;
}

// ─── Domain 2: Marketing ────────────────────────────────────────────────────

export interface SpineCampaign {
  campaign_id: string;
  tenant_id: string;
  name: string;
  budget?: number;
  spend?: number;
  status: GlobalStatus;
  start_date?: string;
  end_date?: string;
  created_at?: string;
  updated_at?: string;
  goal_refs?: string[];
}

export interface SpineCampaignBlock {
  block_id: string;
  campaign_id: string;
  channel: GlobalChannel;
  title: string;
  scheduled_at?: string;
  status: GlobalStatus;
  created_at?: string;
}

export interface SpineAudience {
  audience_id: string;
  tenant_id: string;
  name: string;
  criteria: Record<string, unknown>;
  size?: number;
  created_at?: string;
}

export interface SpineInteractionEvent {
  event_id: string;
  tenant_id: string;
  account_id: string;
  contact_id?: string;
  channel: GlobalChannel;
  event_type: string; // "open", "click", "reply", "visit"
  timestamp: string;
}

export interface SpineDelivery {
  delivery_id: string;
  tenant_id: string;
  campaign_id: string;
  recipient_email: string;
  status: "SENT" | "DELIVERED" | "BOUNCED" | "FAILED";
  delivered_at?: string;
}

// ─── Domain 3: RevOps ───────────────────────────────────────────────────────

export interface SpineQuota {
  quota_id: string;
  tenant_id: string;
  rep_id: string;
  period: string; // "2026-Q1"
  target_amount: number;
  attained_amount: number;
  attainment_pct: number;
  created_at?: string;
}

export interface SpineForecast {
  forecast_id: string;
  tenant_id: string;
  period: string;
  commit_amount: number;
  best_case_amount: number;
  pipeline_amount: number;
  weighted_amount: number;
  created_at?: string;
}

export interface SpineKpi {
  kpi_id: string;
  tenant_id: string;
  name: string;
  domain: AdaptiveFunctionalDomain;
  target_value?: number;
  current_value: number;
  unit: string;
  trend: "UP" | "DOWN" | "FLAT";
  recorded_at: string;
}

// ─── Domain 4: Customer Success (CS) ────────────────────────────────────────

export interface SpineAccountHealth {
  health_id: string;
  tenant_id: string;
  account_id: string;
  score: number; // 0 to 100
  trend: "improving" | "stable" | "declining";
  reasons?: string[];
  evaluated_at: string;
}

export interface SpineRenewal {
  renewal_id: string;
  tenant_id: string;
  account_id: string;
  renewal_date: string;
  contract_value: number;
  likelihood_pct: number;
  status: "UPCOMING" | "COMMITTED" | "AT_RISK" | "CLOSED";
}

export interface SpineOutcome {
  outcome_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  status: GlobalStatus;
  delivered_at?: string;
}

export interface SpineRiskRegister {
  risk_id: string;
  tenant_id: string;
  account_id: string;
  category: string;
  severity: GlobalSeverity;
  likelihood: "LOW" | "MEDIUM" | "HIGH";
  mitigation?: string;
  status: GlobalStatus;
}

// ─── Domain 5: Support ──────────────────────────────────────────────────────

export interface SpineTicket {
  ticket_id: string;
  tenant_id: string;
  account_id: string;
  contact_id?: string;
  subject: string;
  priority: "P0" | "P1" | "P2" | "P3";
  status: GlobalStatus;
  assigned_to?: string;
  created_at?: string;
  resolved_at?: string;
}

export interface SpineCsat {
  csat_id: string;
  tenant_id: string;
  account_id: string;
  ticket_id?: string;
  score: number; // 1 to 5
  feedback?: string;
  submitted_at: string;
}

// ─── Domain 6: Engineering (Eng) ────────────────────────────────────────────

export interface SpineSprint {
  sprint_id: string;
  tenant_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: GlobalStatus;
  points_planned: number;
  points_completed: number;
}

export interface SpineIncident {
  incident_id: string;
  tenant_id: string;
  title: string;
  severity: GlobalSeverity;
  status: GlobalStatus;
  started_at: string;
  resolved_at?: string;
  root_cause?: string;
}

export interface SpineDeploy {
  deploy_id: string;
  tenant_id: string;
  service_name: string;
  version: string;
  environment: "production" | "staging" | "development";
  deployed_by: string;
  status: "SUCCESS" | "FAILED" | "ROLLED_BACK";
  deployed_at: string;
}

// ─── Domain 7: Product ──────────────────────────────────────────────────────

export interface SpineFeature {
  feature_id: string;
  tenant_id: string;
  name: string;
  description?: string;
  stage: "Discovery" | "In_Development" | "Beta" | "GA" | "Deprecated";
  release_target?: string;
  created_at?: string;
}

export interface SpineUsageMetric {
  usage_metric_id: string;
  tenant_id: string;
  account_id: string;
  feature_id?: string;
  metric_name: string;
  metric_value: number;
  timestamp: string;
}

// ─── Domain 8: Finance ──────────────────────────────────────────────────────

export interface SpineInvoice {
  invoice_id: string;
  tenant_id: string;
  account_id: string;
  invoice_number: string;
  amount: number;
  currency: string;
  due_date: string;
  status: "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "VOID";
}

export interface SpinePayment {
  payment_id: string;
  tenant_id: string;
  invoice_id: string;
  amount: number;
  payment_method: string;
  paid_at: string;
}

export interface SpineRevRecSchedule {
  schedule_id: string;
  tenant_id: string;
  account_id: string;
  period: string;
  recognized_amount: number;
  deferred_amount: number;
}

export interface SpineCashFlow {
  cash_flow_id: string;
  tenant_id: string;
  period: string;
  inflow: number;
  outflow: number;
  net_cash: number;
}

// ─── Domain 9: Legal ────────────────────────────────────────────────────────

export interface SpineContract {
  contract_id: string;
  tenant_id: string;
  account_id: string;
  title: string;
  contract_type: "MSA" | "NDA" | "SOW" | "DPA" | "Order Form";
  effective_date: string;
  expiration_date?: string;
  status: GlobalStatus;
}

export interface SpineClause {
  clause_id: string;
  contract_id: string;
  clause_type: string; // "indemnification", "limitation_of_liability", "sla"
  content: string;
  is_standard: boolean;
}

export interface SpineObligation {
  obligation_id: string;
  contract_id: string;
  responsible_party: "SpineWorkspace" | "Customer" | "Mutual";
  description: string;
  due_date?: string;
  status: GlobalStatus;
}

// ─── Domain 10: People / HR ─────────────────────────────────────────────────

export interface SpineEmployee {
  employee_id: string;
  tenant_id: string;
  full_name: string;
  email: string;
  department: string;
  role: string;
  start_date: string;
  status: "ACTIVE" | "ON_LEAVE" | "TERMINATED";
}

export interface SpineCompBand {
  band_id: string;
  tenant_id: string;
  role_family: string;
  level: string;
  min_salary: number;
  mid_salary: number;
  max_salary: number;
  currency: string;
}

export interface SpineEngagement {
  engagement_survey_id: string;
  tenant_id: string;
  survey_date: string;
  e_nps_score: number;
  participation_rate: number;
}

export interface SpineAttritionRisk {
  risk_id: string;
  tenant_id: string;
  department: string;
  risk_level: GlobalSeverity;
  primary_driver: string;
}

// ─── Domain 11: Supply Chain (SC) ───────────────────────────────────────────

export interface SpineOrder {
  order_id: string;
  tenant_id: string;
  account_id: string;
  order_number: string;
  total_amount: number;
  status: GlobalStatus;
  ordered_at: string;
}

export interface SpineInventory {
  inventory_id: string;
  tenant_id: string;
  sku: string;
  warehouse_location: string;
  quantity_on_hand: number;
  reorder_threshold: number;
}

export interface SpineSupplier {
  supplier_id: string;
  tenant_id: string;
  name: string;
  reliability_rating: number; // 0 to 100
  payment_terms: string;
}

export interface SpineFulfilment {
  fulfilment_id: string;
  order_id: string;
  tracking_number: string;
  carrier: string;
  status: "PICKING" | "PACKED" | "SHIPPED" | "DELIVERED";
  shipped_at?: string;
}

// ─── Domain 12: Service Ops (Svc) ───────────────────────────────────────────

export interface SpineWorkOrder {
  work_order_id: string;
  tenant_id: string;
  account_id: string;
  technician_id?: string;
  scheduled_date: string;
  status: GlobalStatus;
  service_description: string;
}

export interface SpineAsset {
  asset_id: string;
  tenant_id: string;
  account_id: string;
  serial_number: string;
  model: string;
  install_date: string;
  maintenance_status: "HEALTHY" | "SERVICE_DUE" | "DECOMMISSIONED";
}

export interface SpineFieldTechnician {
  technician_id: string;
  tenant_id: string;
  full_name: string;
  territory: string;
  skills: string[];
  status: "AVAILABLE" | "DISPATCHED" | "OFF_DUTY";
}

// ─── 11 Industry Vertical Extensions ────────────────────────────────────────

// 1. SaaS
export interface IndustrySaasProductUsage {
  usage_id: string;
  tenant_id: string;
  account_id: string;
  feature_id: string;
  usage_count: number;
  period_start?: string;
  period_end?: string;
}

export interface IndustrySaasSubscription {
  subscription_id: string;
  tenant_id: string;
  account_id: string;
  plan_name: string;
  start_at?: string;
  end_at?: string;
  renewal_date?: string;
  status: GlobalStatus;
}

// 2. Professional Services
export interface IndustryPsProject {
  project_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  code?: string;
  start_date?: string;
  end_date?: string;
  margin_percent?: number;
  status: GlobalStatus;
}

export interface IndustryPsResourceAllocation {
  allocation_id: string;
  project_id: string;
  employee_id: string;
  allocation_pct: number;
  period_start?: string;
  period_end?: string;
}

// 3. Healthcare
export interface IndustryHcPatient {
  patient_id: string;
  tenant_id: string;
  medical_record_number: string;
  care_status: string;
}

export interface IndustryHcClaim {
  claim_id: string;
  tenant_id: string;
  patient_id: string;
  billed_amount: number;
  status: "SUBMITTED" | "APPROVED" | "DENIED" | "PAID";
}

export interface IndustryHcProvider {
  provider_id: string;
  tenant_id: string;
  npi_number: string;
  specialty: string;
}

// 4. Education
export interface IndustryEduStudent {
  student_id: string;
  tenant_id: string;
  student_number: string;
  academic_standing: string;
}

export interface IndustryEduEnrollment {
  enrollment_id: string;
  student_id: string;
  course_code: string;
  grade?: string;
  status: GlobalStatus;
}

// 5. Manufacturing
export interface IndustryMfgBom {
  bom_id: string;
  product_sku: string;
  component_sku: string;
  quantity_required: number;
}

export interface IndustryMfgProductionOrder {
  order_id: string;
  bom_id: string;
  units_target: number;
  units_completed: number;
  status: GlobalStatus;
}

// 6. Automotive
export interface IndustryAutoVehicle {
  vehicle_id: string;
  vin: string;
  make: string;
  model: string;
  year: number;
}

export interface IndustryAutoServiceRecord {
  service_id: string;
  vehicle_id: string;
  mileage: number;
  service_type: string;
  performed_at: string;
}

// 7. Retail
export interface IndustryRetailSku {
  sku_id: string;
  barcode: string;
  category: string;
  retail_price: number;
  cost_price: number;
}

export interface IndustryRetailPosTransaction {
  transaction_id: string;
  store_id: string;
  total_items: number;
  total_usd: number;
  transacted_at: string;
}

// 8. Financial Services
export interface IndustryFinancialPortfolio {
  portfolio_id: string;
  account_id: string;
  total_aum: number;
  risk_profile: "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE";
}

export interface IndustryFinancialKycRecord {
  kyc_id: string;
  account_id: string;
  status: "VERIFIED" | "PENDING" | "REJECTED";
  verified_at?: string;
}

// 9. Logistics
export interface IndustryLogisticsShipment {
  shipment_id: string;
  origin_hub: string;
  destination_hub: string;
  weight_kg: number;
  status: "IN_TRANSIT" | "DELIVERED" | "EXCEPTION";
}

export interface IndustryLogisticsRoute {
  route_id: string;
  origin: string;
  destination: string;
  estimated_transit_hours: number;
}

// 10. Media
export interface IndustryMediaContentAsset {
  asset_id: string;
  title: string;
  format: "VIDEO" | "AUDIO" | "ARTICLE" | "GRAPHIC";
  licensing_terms: string;
}

export interface IndustryMediaMetric {
  metric_id: string;
  asset_id: string;
  views_count: number;
  engagement_time_sec: number;
}

// 11. Public Sector
export interface IndustryPublicCitizen {
  citizen_id: string;
  jurisdiction: string;
  service_tier: string;
}

export interface IndustryPublicGrant {
  grant_id: string;
  grant_name: string;
  funded_amount: number;
  compliance_status: GlobalStatus;
}

export interface IndustryPublicProject {
  project_id: string;
  public_sponsor: string;
  budget_allocated: number;
  status: GlobalStatus;
}

// ─── Tenant Spine Depth Configuration ───────────────────────────────────────

export interface TenantSpineConfig {
  tenant_id: string;
  industry_vertical: IndustryVertical;
  active_domains: AdaptiveFunctionalDomain[];
  depth_matrix: Record<AdaptiveFunctionalDomain, "L1_CORE" | "L2_OPERATIONAL" | "L3_DEEP">;
  updated_at?: string;
}

/**
 * Checks whether a functional domain is active for a given tenant.
 */
export function isDomainActive(
  config: TenantSpineConfig,
  domain: AdaptiveFunctionalDomain
): boolean {
  return config.active_domains.includes(domain);
}

/**
 * Checks whether an industry vertical is configured for a given tenant.
 */
export function isVerticalActive(config: TenantSpineConfig, vertical: IndustryVertical): boolean {
  return config.industry_vertical === vertical;
}
