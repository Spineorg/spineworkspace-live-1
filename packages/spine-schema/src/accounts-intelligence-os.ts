/**
 * Accounts Intelligence OS — Schema Specification
 *
 * Implements the full relational blueprint from:
 * - 002_accounts_intelligence_os.sql
 * - 033_spine_accounts_intelligence.sql
 *
 * Provides the complete 15-table relational architecture for department-agnostic
 * Account Intelligence across Sales, CS, Marketing, Product, Finance, and Ops.
 */

// ─── 1. People Team (Internal, External, Partner) ───────────────────────────

export type PersonaType = "Internal" | "External" | "Partner";

export interface PeopleTeamMember {
  person_id: string;
  full_name: string;
  email: string;
  role?: string;
  department?: string;
  region?: string;
  slack_user_id?: string;
  active_status: boolean;
  persona_type: PersonaType;
  created_at?: string;
}

// ─── 2. Account Master (Universal Account Core) ──────────────────────────────

export type CompanySizeBand = "1-50" | "51-200" | "201-1000" | "1001-5000" | "5000+";
export type AccountContractType = "Annual" | "Multi-Year" | "Monthly" | "Usage-Based";
export type AccountMasterStatus = "Prospect" | "Active" | "At Risk" | "Churned" | "Onboarding";
export type HealthBand = "Red" | "Yellow" | "Green";

export interface AccountMaster {
  account_id: string;
  account_name: string;
  parent_account_id?: string;
  csm_narrative?: string;
  industry_vertical?: string;
  industry_sub_sector?: string;
  company_size_band?: CompanySizeBand;
  region?: string;
  contract_type?: AccountContractType;
  contract_start_date?: string;
  contract_end_date?: string;
  commercial_owner_id?: string;
  csm_owner_id?: string;
  primary_slack_channel?: string;
  status: AccountMasterStatus;
  arr_current?: number;
  mrr_current?: number;
  health_score?: number; // 0 to 100
  health_band?: HealthBand;
  created_at?: string;
  updated_at?: string;
}

// ─── 3. Account People Roles (Stakeholder Mapping) ──────────────────────────

export type StakeholderAccountRole =
  | "Decision Maker"
  | "Champion"
  | "Influencer"
  | "User"
  | "Executive Sponsor";

export interface AccountPeopleRole {
  account_id: string;
  person_id: string;
  account_role: StakeholderAccountRole;
  is_primary: boolean;
  created_at?: string;
}

// ─── 4. Business Context (Strategic Narrative & Operating Drivers) ──────────

export interface AccountBusinessContext {
  context_id: string;
  account_id: string;
  business_model?: string;
  key_markets?: string[];
  revenue_profile?: string;
  current_stage?: string;
  context_summary?: string;
  change_drivers?: string[]; // M&A, org restructuring, cloud migration, macro factors
  updated_at?: string;
}

// ─── 5. Strategic Objectives (Cross-Functional Goals) ───────────────────────

export type StrategicObjectiveType =
  | "Revenue"
  | "Efficiency"
  | "Risk"
  | "Expansion"
  | "Product"
  | "CX";

export type TimeHorizon = "Q1" | "Q2" | "Q3" | "Q4" | "H1" | "H2" | "Annual" | "Multi-Year";

export type ObjectiveStatus = "On Track" | "At Risk" | "Behind" | "Achieved";

export interface StrategicObjective {
  objective_id: string;
  account_id: string;
  objective_name: string;
  objective_type: StrategicObjectiveType;
  owner_person_id?: string;
  time_horizon?: TimeHorizon;
  target_metric?: string;
  target_value?: string | number;
  current_value?: string | number;
  status: ObjectiveStatus;
  notes?: string;
  created_at?: string;
}

// ─── 6. Platform Health Metrics (Technical & Operational Telemetry) ──────────

export type MetricCategory = "Reliability" | "Performance" | "Usage" | "Cost";

export interface PlatformHealthMetric {
  metric_row_id: string;
  account_id: string;
  metric_name: string; // e.g., "Error Rate", "Uptime", "Latency", "Ticket Volume"
  metric_category: MetricCategory;
  metric_value: number;
  metric_unit: string; // "%", "ms", "count", "$", etc.
  metric_date: string;
  source_system?: string;
  notes?: string;
}

// ─── 7. Value Streams (Business Capabilities & Delivery Flows) ──────────────

export type ValueStreamPriority = "High" | "Medium" | "Low";
export type ValueStreamStatus = "Active" | "Planned" | "Deprecated";

export interface ValueStream {
  value_stream_id: string;
  account_id: string;
  name: string;
  description?: string;
  business_owner_id?: string;
  technical_owner_id?: string;
  priority: ValueStreamPriority;
  status: ValueStreamStatus;
  created_at?: string;
}

// ─── 8. API Portfolio (Integration & Connectivity Health) ───────────────────

export type ApiLifecycleStatus = "Discovery" | "Beta" | "GA" | "Deprecated";
export type ApiCriticality = "P0" | "P1" | "P2";

export interface ApiPortfolioItem {
  api_id: string;
  account_id: string;
  api_name: string;
  api_domain: string; // e.g., "Payments", "Identity", "Orders"
  lifecycle_status: ApiLifecycleStatus;
  consumers?: string[];
  owner_team?: string;
  criticality: ApiCriticality;
  notes?: string;
  created_at?: string;
}

// ─── 9. Initiatives (Projects, Plays, Experiments) ──────────────────────────

export type InitiativeType = "Project" | "Play" | "Success Plan" | "Experiment";
export type InitiativeStatus = "Not Started" | "In Progress" | "Completed" | "Blocked";
export type InitiativeRiskLevel = "Low" | "Medium" | "High";

export interface AccountInitiative {
  initiative_id: string;
  account_id: string;
  name: string;
  type: InitiativeType;
  owner_person_id?: string;
  start_date?: string;
  target_end_date?: string;
  status: InitiativeStatus;
  linked_strategic_objective_id?: string;
  risk_level?: InitiativeRiskLevel;
  created_at?: string;
}

// ─── 10. Risk Register (Threats, Debt, Security & Governance) ───────────────

export type RiskCategory =
  | "Technical_Debt"
  | "Process"
  | "Organizational"
  | "Contractual"
  | "Security";

export type RiskSeverity = "Low" | "Medium" | "High" | "Critical";
export type RiskLikelihood = "Low" | "Medium" | "High";
export type RiskStatus = "Open" | "Mitigating" | "Resolved" | "Accepted";

export interface AccountRiskItem {
  risk_id: string;
  account_id: string;
  title: string;
  category: RiskCategory;
  severity: RiskSeverity;
  likelihood: RiskLikelihood;
  impact?: string;
  mitigation_plan?: string;
  owner_person_id?: string;
  status: RiskStatus;
  created_at?: string;
}

// ─── 11. Engagement Log (Multi-Channel Interaction History) ─────────────────

export type EngagementType =
  | "Meeting"
  | "Email"
  | "Support"
  | "QBR"
  | "Slack"
  | "Workshop"
  | "NPS"
  | "Incident";

export interface EngagementLogEntry {
  engagement_id: string;
  account_id: string;
  date: string;
  type: EngagementType;
  channel?: string;
  participants?: string[];
  summary: string;
  action_items?: string[];
  owner_person_id?: string;
  source_system?: string;
  created_at?: string;
}

// ─── 12. Stakeholder Outcomes ("What Success Looks Like") ───────────────────

export type StakeholderOutcomeStatus = "On Track" | "At Risk" | "Delivered" | "Blocked";

export interface StakeholderOutcome {
  outcome_id: string;
  account_id: string;
  stakeholder_person_id: string;
  outcome_statement: string; // The stakeholder's definition of victory
  metric?: string;
  target_value?: string | number;
  current_status: StakeholderOutcomeStatus;
  last_updated: string;
  notes?: string;
}

// ─── 13. Success Plan Tracker ───────────────────────────────────────────────

export type SuccessPlanStatus = "Draft" | "Active" | "On Hold" | "Completed";

export interface SuccessPlanTracker {
  plan_id: string;
  account_id: string;
  name: string;
  plan_template?: string;
  owner_person_id?: string;
  start_date?: string;
  target_end_date?: string;
  status: SuccessPlanStatus;
  health_impact?: string;
  notes?: string;
  created_at?: string;
}

// ─── 14. Task Manager (Actionable Work Items) ───────────────────────────────

export type TaskStatus = "Open" | "In Progress" | "Completed" | "Blocked";
export type TaskPriority = "P0" | "P1" | "P2" | "P3";
export type TaskSource = "Situation" | "Plan" | "Engagement" | "Manual";

export interface AccountTask {
  task_id: string;
  account_id: string;
  title: string;
  description?: string;
  owner_person_id?: string;
  due_date?: string;
  status: TaskStatus;
  priority: TaskPriority;
  source: TaskSource;
  created_at?: string;
}

// ─── 15. Generated Insights (Cognitive Intelligence Plane) ──────────────────

export type InsightWorkspace = "Sales" | "CS" | "Product" | "Ops" | "Finance" | "Executive";
export type InsightType = "Risk" | "Opportunity" | "Anomaly" | "Trend";
export type InsightStatus = "New" | "Reviewed" | "Acted Upon" | "Dismissed";

export interface GeneratedInsight {
  insight_id: string;
  account_id: string;
  workspace: InsightWorkspace;
  title: string;
  insight_type: InsightType;
  context_summary: string;
  why_it_matters: string;
  recommended_action: string;
  confidence: number; // 0.0 to 1.0
  source: string;
  status: InsightStatus;
  linked_situation_id?: string;
  created_at?: string;
}

// ─── Unified Accounts Intelligence OS Aggregate ────────────────────────────

export interface AccountsIntelligenceOSRecord {
  account: AccountMaster;
  people: {
    members: PeopleTeamMember[];
    roles: AccountPeopleRole[];
  };
  context?: AccountBusinessContext;
  strategic_objectives: StrategicObjective[];
  platform_health_metrics: PlatformHealthMetric[];
  value_streams: ValueStream[];
  api_portfolio: ApiPortfolioItem[];
  initiatives: AccountInitiative[];
  risk_register: AccountRiskItem[];
  engagement_log: EngagementLogEntry[];
  stakeholder_outcomes: StakeholderOutcome[];
  success_plans: SuccessPlanTracker[];
  tasks: AccountTask[];
  generated_insights: GeneratedInsight[];
}

/**
 * Validates the health band calculation based on health score.
 */
export function computeHealthBand(score: number): HealthBand {
  if (score >= 75) return "Green";
  if (score >= 50) return "Yellow";
  return "Red";
}
