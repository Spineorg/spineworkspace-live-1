// packages/spine-schema/src/lifecycle.ts

// ─── Business Domains (Layer 2 — Classification) ──────────────────────────

export type BusinessDomainId =
  | "domain-revenue"
  | "domain-people"
  | "domain-product"
  | "domain-operations"
  | "domain-finance"
  | "domain-legal"
  | "domain-communications"
  | "domain-knowledge"
  | "domain-platform";

export type DomainSensitivity = "public" | "internal" | "restricted" | "confidential";

export interface BusinessDomain {
  id: BusinessDomainId;
  name: string;
  sensitivity: DomainSensitivity;
  description: string;
  sort_order: number;
  status: "active" | "disabled";
}

export const BUSINESS_DOMAINS: Record<BusinessDomainId, BusinessDomain> = {
  "domain-revenue": {
    id: "domain-revenue",
    name: "Revenue",
    sensitivity: "restricted",
    description: "Sales pipeline, deals, forecasting, quota",
    sort_order: 1,
    status: "active",
  },
  "domain-people": {
    id: "domain-people",
    name: "People",
    sensitivity: "confidential",
    description: "HR, recruiting, compensation, org structure",
    sort_order: 2,
    status: "active",
  },
  "domain-product": {
    id: "domain-product",
    name: "Product",
    sensitivity: "internal",
    description: "Product analytics, roadmap, feature usage",
    sort_order: 3,
    status: "active",
  },
  "domain-operations": {
    id: "domain-operations",
    name: "Operations",
    sensitivity: "internal",
    description: "Process management, compliance, vendor ops",
    sort_order: 4,
    status: "active",
  },
  "domain-finance": {
    id: "domain-finance",
    name: "Finance",
    sensitivity: "confidential",
    description: "Billing, invoicing, ARR, collections",
    sort_order: 5,
    status: "active",
  },
  "domain-legal": {
    id: "domain-legal",
    name: "Legal",
    sensitivity: "confidential",
    description: "Contracts, compliance, regulatory, IP",
    sort_order: 6,
    status: "active",
  },
  "domain-communications": {
    id: "domain-communications",
    name: "Communications",
    sensitivity: "restricted",
    description: "Email, chat, video, meeting transcripts",
    sort_order: 7,
    status: "active",
  },
  "domain-knowledge": {
    id: "domain-knowledge",
    name: "Knowledge",
    sensitivity: "internal",
    description: "Documentation, wiki, institutional memory",
    sort_order: 8,
    status: "active",
  },
  "domain-platform": {
    id: "domain-platform",
    name: "Platform",
    sensitivity: "restricted",
    description: "Identity, infrastructure, CI/CD, observability",
    sort_order: 9,
    status: "active",
  },
};

// ─── App Categories (Layer 1 — Entity Sources) ────────────────────────────

export type AppCategoryId =
  | "cat-crm"
  | "cat-marketing-automation"
  | "cat-revops"
  | "cat-support"
  | "cat-finance-billing"
  | "cat-hris"
  | "cat-recruiting"
  | "cat-product-analytics"
  | "cat-project-tracking"
  | "cat-devops"
  | "cat-observability"
  | "cat-legal-contract"
  | "cat-it-identity"
  | "cat-comms-email"
  | "cat-comms-chat"
  | "cat-comms-video"
  | "cat-knowledge-docs"
  | "cat-executive"
  | "cat-marketplace";

export interface AppCategory {
  id: AppCategoryId;
  name: string;
  business_domain_id: BusinessDomainId;
  description: string;
  primary_app_examples: string[];
}

export const APP_CATEGORIES: Record<AppCategoryId, AppCategory> = {
  "cat-crm": {
    id: "cat-crm",
    name: "CRM",
    business_domain_id: "domain-revenue",
    description: "Customer relationship management",
    primary_app_examples: ["Salesforce", "HubSpot", "Pipedrive", "Close"],
  },
  "cat-marketing-automation": {
    id: "cat-marketing-automation",
    name: "Marketing Automation",
    business_domain_id: "domain-revenue",
    description: "Campaign, lead gen, nurture",
    primary_app_examples: ["HubSpot Marketing", "Marketo", "Mailchimp", "ActiveCampaign"],
  },
  "cat-revops": {
    id: "cat-revops",
    name: "Revenue Operations",
    business_domain_id: "domain-revenue",
    description: "Revenue intelligence, forecasting, quota",
    primary_app_examples: ["Clari", "Gong", "Chorus", "People.ai"],
  },
  "cat-support": {
    id: "cat-support",
    name: "Support & Helpdesk",
    business_domain_id: "domain-operations",
    description: "Ticket management, customer support",
    primary_app_examples: ["Zendesk", "Intercom", "Freshdesk", "Help Scout"],
  },
  "cat-finance-billing": {
    id: "cat-finance-billing",
    name: "Finance & Billing",
    business_domain_id: "domain-finance",
    description: "Invoicing, payments, accounting",
    primary_app_examples: ["Stripe", "QuickBooks", "Xero", "Chargebee"],
  },
  "cat-hris": {
    id: "cat-hris",
    name: "HRIS & People",
    business_domain_id: "domain-people",
    description: "HR information systems, people ops",
    primary_app_examples: ["BambooHR", "Workday", "Gusto", "Rippling"],
  },
  "cat-recruiting": {
    id: "cat-recruiting",
    name: "Recruiting & ATS",
    business_domain_id: "domain-people",
    description: "Applicant tracking, hiring pipeline",
    primary_app_examples: ["Greenhouse", "Lever", "Ashby", "Workable"],
  },
  "cat-product-analytics": {
    id: "cat-product-analytics",
    name: "Product Analytics",
    business_domain_id: "domain-product",
    description: "Usage, funnel, feature analytics",
    primary_app_examples: ["Amplitude", "Mixpanel", "PostHog", "Pendo"],
  },
  "cat-project-tracking": {
    id: "cat-project-tracking",
    name: "Project & Issue Tracking",
    business_domain_id: "domain-operations",
    description: "Task, sprint, issue management",
    primary_app_examples: ["Linear", "Jira", "Asana", "Shortcut"],
  },
  "cat-devops": {
    id: "cat-devops",
    name: "DevOps & CI/CD",
    business_domain_id: "domain-platform",
    description: "Build, deploy, infrastructure",
    primary_app_examples: ["GitHub", "GitLab", "CircleCI", "Cloudflare"],
  },
  "cat-observability": {
    id: "cat-observability",
    name: "Observability & Monitoring",
    business_domain_id: "domain-platform",
    description: "APM, logging, alerting",
    primary_app_examples: ["Datadog", "Sentry", "PagerDuty", "Grafana"],
  },
  "cat-legal-contract": {
    id: "cat-legal-contract",
    name: "Legal & Contract",
    business_domain_id: "domain-legal",
    description: "Contract lifecycle, e-signature, compliance",
    primary_app_examples: ["Ironclad", "DocuSign", "PandaDoc"],
  },
  "cat-it-identity": {
    id: "cat-it-identity",
    name: "IT & Identity",
    business_domain_id: "domain-platform",
    description: "SSO, directory, device management",
    primary_app_examples: ["Okta", "Azure AD", "JumpCloud", "1Password"],
  },
  "cat-comms-email": {
    id: "cat-comms-email",
    name: "Communications — Email",
    business_domain_id: "domain-communications",
    description: "Email, calendar, scheduling",
    primary_app_examples: ["Gmail", "Outlook", "Superhuman", "Front"],
  },
  "cat-comms-chat": {
    id: "cat-comms-chat",
    name: "Communications — Chat",
    business_domain_id: "domain-communications",
    description: "Team messaging, channels",
    primary_app_examples: ["Slack", "Teams", "Discord"],
  },
  "cat-comms-video": {
    id: "cat-comms-video",
    name: "Communications — Video",
    business_domain_id: "domain-communications",
    description: "Video conferencing, meeting records",
    primary_app_examples: ["Zoom", "Google Meet", "Loom", "Around"],
  },
  "cat-knowledge-docs": {
    id: "cat-knowledge-docs",
    name: "Knowledge & Docs",
    business_domain_id: "domain-knowledge",
    description: "Documentation, wiki, knowledge base",
    primary_app_examples: ["Notion", "Confluence", "Coda", "Google Docs"],
  },
  "cat-executive": {
    id: "cat-executive",
    name: "Executive & Board",
    business_domain_id: "domain-revenue",
    description: "Board reporting, exec dashboards",
    primary_app_examples: ["Carta", "Visible", "Causal"],
  },
  "cat-marketplace": {
    id: "cat-marketplace",
    name: "Marketplace & Platform",
    business_domain_id: "domain-platform",
    description: "App store, integrations, ecosystem",
    primary_app_examples: ["Zapier", "Make", "Workato", "Tray.io"],
  },
};

// ─── Organizational Roles ──────────────────────────────────────────────────

export type OrgRoleCategory = "executive" | "management" | "operational" | "platform";

export type OrgRoleId =
  | "role-ceo"
  | "role-cro"
  | "role-cfo"
  | "role-cpo"
  | "role-cto"
  | "role-coo"
  | "role-founder"
  | "role-sales-mgr"
  | "role-cs-mgr"
  | "role-hr-mgr"
  | "role-hr-director"
  | "role-eng-mgr"
  | "role-product-mgr"
  | "role-marketing-mgr"
  | "role-finance-mgr"
  | "role-sales-rep"
  | "role-cs-rep"
  | "role-revops"
  | "role-engineer"
  | "role-designer"
  | "role-recruiter"
  | "role-legal-ops"
  | "role-it-admin"
  | "role-platform-admin"
  | "role-viewer";

export interface OrgRole {
  id: OrgRoleId;
  name: string;
  category: OrgRoleCategory;
  description: string;
  is_system_role: boolean;
}

// ─── User Lifecycle ────────────────────────────────────────────────────────

export type UserLifecycleState = "invited" | "onboarding" | "active" | "suspended" | "offboarded";
export type UserSeniority = "ic" | "lead" | "manager" | "director" | "vp" | "c_level" | "founder";

export interface TenantUser {
  id: string;
  tenant_id: string;
  external_user_id?: string;
  email: string;
  name?: string;
  avatar_url?: string;
  org_role_id?: OrgRoleId;
  department?: string;
  title?: string;
  seniority?: UserSeniority;
  lifecycle_state: UserLifecycleState;
  timezone?: string;
  locale: string;
  last_active_at?: string;
  onboarded_at?: string;
  suspended_at?: string;
  offboarded_at?: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

// ─── Domain Access (RBAC) ──────────────────────────────────────────────────

export type DomainAccessLevel = "full_read" | "partial_read" | "write" | "no_access";

export interface DomainRoleAccess {
  business_domain_id: BusinessDomainId;
  org_role_id: OrgRoleId;
  access_level: DomainAccessLevel;
  field_restrictions: string[];
  conditions?: string;
}

export interface UserDomainAccess {
  tenant_id: string;
  user_id: string;
  business_domain_id: BusinessDomainId;
  access_level: DomainAccessLevel;
  field_restrictions: string[];
  source_role_id: OrgRoleId;
}

// ─── Entity Classification ─────────────────────────────────────────────────

export interface DomainEntityType {
  app_category_id: AppCategoryId;
  business_domain_id: BusinessDomainId;
  entity_type: string;
  canonical_table: string;
  description: string;
}

export interface DomainEventType {
  app_category_id: AppCategoryId;
  business_domain_id: BusinessDomainId;
  event_type: string;
  entity_type: string;
  description: string;
}

export interface EntityDomainClassification {
  tenant_id: string;
  entity_canonical_id: string;
  entity_type: string;
  business_domain_id: BusinessDomainId;
  app_category_id?: AppCategoryId;
  lifecycle_stage_id?: string;
  source_connector_id?: string;
  classified_at: string;
}

// ─── Lifecycle Stages (Layer 3 — Routing) ──────────────────────────────────

export interface LifecycleStage {
  id: string;
  business_domain_id: BusinessDomainId;
  name: string;
  sort_order: number;
  terminal: boolean;
  description: string;
}

// ─── Tenant Activations ────────────────────────────────────────────────────

export interface TenantAppCategoryActivation {
  tenant_id: string;
  app_category_id: AppCategoryId;
  status: "pending" | "active" | "disabled";
  activated_at: string;
  connector_count: number;
}

export interface TenantBusinessDomainActivation {
  tenant_id: string;
  business_domain_id: BusinessDomainId;
  status: "pending" | "active" | "disabled";
  activated_at: string;
  entity_count: number;
}

// ─── Projection Summaries (view shapes returned by Neon) ───────────────────

export interface TenantLifecycleOverview {
  tenant_id: string;
  tenant_name: string;
  tenant_status: string;
  role?: string;
  department?: string;
  industry?: string;
  organization_type?: string;
  onboarding_state: string;
  schema_version: string;
  active_users: number;
  invited_users: number;
  active_categories: number;
  active_domains: number;
  active_connections: number;
  total_entities: number;
}

export interface UserLifecycleSummary {
  user_id: string;
  tenant_id: string;
  email: string;
  name?: string;
  lifecycle_state: UserLifecycleState;
  department?: string;
  title?: string;
  seniority?: UserSeniority;
  primary_role_id?: OrgRoleId;
  primary_role_name?: string;
  role_category?: OrgRoleCategory;
  last_active_at?: string;
  onboarded_at?: string;
  accessible_domains: BusinessDomainId[];
  writable_domains: BusinessDomainId[];
  role_count: number;
}

export interface DomainEntitySummary {
  tenant_id: string;
  business_domain_id: BusinessDomainId;
  domain_name: string;
  sensitivity: DomainSensitivity;
  entity_type: string;
  entity_count: number;
  active_count: number;
  latest_entity_at?: string;
}

export interface AppCategorySummary {
  tenant_id: string;
  app_category_id: AppCategoryId;
  category_name: string;
  business_domain_id: BusinessDomainId;
  domain_name: string;
  status: string;
  connector_count: number;
  activated_at: string;
  entity_type_count: number;
}

// ─── Lookup helpers ────────────────────────────────────────────────────────

export function getDomainForCategory(categoryId: AppCategoryId): BusinessDomain {
  return BUSINESS_DOMAINS[APP_CATEGORIES[categoryId].business_domain_id];
}

export function getCategoriesForDomain(domainId: BusinessDomainId): AppCategory[] {
  return Object.values(APP_CATEGORIES).filter((c) => c.business_domain_id === domainId);
}

export function getDomainsByProperty<K extends keyof BusinessDomain>(
  key: K,
  value: BusinessDomain[K]
): BusinessDomain[] {
  return Object.values(BUSINESS_DOMAINS).filter((d) => d[key] === value);
}
