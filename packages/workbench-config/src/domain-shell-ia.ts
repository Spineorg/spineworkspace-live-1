/**
 * Domain Shell IA — Full-Parity v2 (founder-locked 2026-10-26).
 *
 * Blank-First Workspace & Canvas Rule (LOCKED):
 * Every domain Dashboard, My Work / My Team / My Organization view, and Canvas
 * surface renders clean and blank by default (zero hardcoded demo rows, zero
 * fabricated metrics, zero synthetic accounts). Users create, connect, and
 * maintain live operational workspace over authorized Spine Fabric context.
 *
 * Zero-Thin-Domain Parity: all 13 domains share the same 5-layer anatomy:
 * Today & Command → Core Records & 360 → Health, SLA & Risk → Execution &
 * Bridge Context → Value Streams, Insights & Growth — plus 5 domain canvases
 * and 4+ dedicated agents across 17 My Twin facets.
 *
 * This module is IA / routing inventory only. It does not grant Gateway view
 * authority or prove L1 components exist.
 */

export const DOMAIN_SHELL_IA_VERSION = "domain-shell-ia.v2-full-parity" as const;

export type DomainShellViewStatus = "blank";

export interface DomainShellView {
  readonly id: string;
  readonly label: string;
  /** Full-Parity v2: all domain Work surfaces start blank for user maintenance. */
  readonly status: DomainShellViewStatus;
}

export interface DomainShellTwinPack {
  readonly coordinator: string;
  readonly agents: readonly string[];
}

export interface DomainShellWorkMenu {
  readonly domainId: CanonicalDomainShellId;
  readonly host: string;
  readonly aliases: readonly string[];
  readonly primaryAnchors: readonly string[];
  readonly myWork: readonly DomainShellView[];
  readonly myTeam: readonly DomainShellView[];
  readonly myOrganization: readonly DomainShellView[];
  readonly domainCanvases: readonly string[];
  readonly twin: DomainShellTwinPack;
}

/** Persistent top 8-mode bar (`?mode=`). */
export const WORKBENCH_MODES_V2 = ["Workbench","Table","Canvas","Documents","Graph","Analytics","Automations","Twin"] as const;

/** 12 shared cross-domain blank canvas blueprints (structural frames only). */
export const SHARED_BLANK_CANVAS_BLUEPRINTS = ["Freeform Workspace Canvas","Brainstorming & Ideation","Strategy & Objectives","System & Process Flow","Account / Entity 360 Frame","Initiative & Milestone Map","Risk Matrix & Mitigation","Root Cause Analysis (RCA)","Decision & Trade-Off Frame","Stakeholder & Org Map","Executive / QBR Prep","Human + Twin Co-Working Canvas"] as const;

/** 17 fixed My Twin facets — domain-mapped content, fixed nav. */
export const MY_TWIN_FACETS_V2 = ["agents","ai-models","knowledge","connected","mcp","workflows","automation","memory","continuity","capability","governance","api-keys","skills","plugins","proposals","executions","handoff"] as const;

export const SHARED_SHELL_NAV = {
  home: ["Home"],
  recents: ["Inbox", "Tasks", "My Queue", "Approvals", "Notifications", "Recent Work", "Favorites"],
  communications: ["Activity Feed", "Email", "Calendar", "Meetings", "Chat", "Calls", "Documents Shared"],
  personal: ["Notes", "Knowledge Base", "Brainstorming Sessions", "Activity"],
  twin: [
    "Agents", "AI Models", "Knowledge", "Connected", "MCP", "Workflows", "Automation",
    "Memory", "Continuity", "Capability", "Governance", "API Keys", "Skills", "Plugins",
    "Proposals", "Executions", "Handoff",
  ],
  platform: [
    "Integrations Manager", "Connector Marketplace", "Activation Hub",
    "Capability Manager", "Pipelines", "Observability",
  ],
  administration: [
    "Organizations", "Users", "Roles", "Permissions", "Audit", "Billing", "Deployments", "Security",
  ],
  profile: [
    "My Profile", "Preferences", "Notifications", "Security & Sessions",
    "Personal AI & Memory Preferences", "Connected Accounts", "Plan & Usage", "Help & Support", "Sign Out",
  ],
  settings: [
    "My Profile", "Preferences", "Notifications", "Security & Sessions",
    "Personal AI & Memory Preferences", "Connected Accounts", "Plan & Usage",
    "Help & Support", "Keyboard shortcuts",
  ],
} as const;

/** Canonical route templates for the fixed left rail. */
export const SHARED_SHELL_ROUTES = {
  home: "/workspace/home",
  inbox: "/workspace/inbox",
  tasks: "/workspace/tasks",
  queue: "/workspace/queue",
  approvals: "/workspace/approvals",
  notifications: "/workspace/notifications",
  recentWork: "/workspace/recent-work",
  favorites: "/workspace/favorites",
  communications: "/workspace/communications/{channel}",
  personal: "/workspace/personal/{surface}",
  myWork: "/workspace/work/{domain}/{view}",
  myTeam: "/workspace/work/{domain}/team/{view}",
  myOrganization: "/workspace/work/{domain}/organization/{view}",
  twin: "/workspace/twin?tab={facet}",
  platform: "/platform/{section}",
  admin: "/admin/{section}",
  profile: "/workspace/profile",
  settings: "/workspace/settings?tab={slug}",
} as const;

/**
 * Pure Platform apps. Domain workbenches are separate repositories.
 * Account Success stays the live Human Workbench and is not edited here.
 */
export const PURE_PLATFORM_APPS = [
  { id: "platform", directory: "apps/platform", host: "platform.spineworkspace.com" },
  { id: "agentic-home", directory: "apps/agentic-home", host: "ai.spineworkspace.com" },
  { id: "admin", directory: "apps/admin", host: "admin.spineworkspace.com" },
] as const;

export const DOMAIN_WORKBENCH_CONSUMER = {
  id: "account-success",
  repository: "NirmalPrinceJ/account-success",
  host: "cs.spineworkspace.com",
  editable: false,
} as const;

export const CANONICAL_DOMAIN_SHELL_IDS = [
  "account-success",
  "technical-account-success",
  "sales",
  "revops",
  "marketing",
  "content",
  "service",
  "support",
  "productengineering",
  "finance",
  "humanresources",
  "legal",
  "founderops",
] as const;

export type CanonicalDomainShellId = (typeof CANONICAL_DOMAIN_SHELL_IDS)[number];

export const DOMAIN_SHELL_WORK_MENUS: Readonly<Record<CanonicalDomainShellId, DomainShellWorkMenu>> = {
  "account-success": {
    domainId: "account-success",
    host: "account-success.spineworkspace.com",
    aliases: ["cs", "customer-success"] as const,
    primaryAnchors: ["Account", "Health", "Renewal", "Outcome", "Risk", "Contact"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "cs-today", label: "CS Today", status: "blank" as const },
      { id: "csm-accounts-hub", label: "CSM Accounts Hub", status: "blank" as const },
      { id: "intelligence-center", label: "Intelligence Center", status: "blank" as const },
      { id: "accounts", label: "Accounts", status: "blank" as const },
      { id: "account-master", label: "Account Master", status: "blank" as const },
      { id: "contacts", label: "Contacts", status: "blank" as const },
      { id: "customer-onboarding", label: "Customer Onboarding & Implementation", status: "blank" as const },
      { id: "adoption-usage", label: "Adoption & Usage", status: "blank" as const },
      { id: "executive-business-reviews", label: "Executive Business Reviews (QBR)", status: "blank" as const },
      { id: "account-health", label: "Account Health", status: "blank" as const },
      { id: "at-risk", label: "At Risk", status: "blank" as const },
      { id: "risk-matrix", label: "Risk Matrix", status: "blank" as const },
      { id: "risk-register", label: "Risk Register", status: "blank" as const },
      { id: "platform-health", label: "Platform Health", status: "blank" as const },
      { id: "engagement-log", label: "Engagement Log", status: "blank" as const },
      { id: "initiatives", label: "Initiatives", status: "blank" as const },
      { id: "business-context", label: "Business Context", status: "blank" as const },
      { id: "projects", label: "Projects", status: "blank" as const },
      { id: "tasks", label: "Tasks", status: "blank" as const },
      { id: "task-manager", label: "Task Manager", status: "blank" as const },
      { id: "value-streams", label: "Value Streams", status: "blank" as const },
      { id: "insights", label: "Insights", status: "blank" as const },
      { id: "company-growth", label: "Company Growth", status: "blank" as const },
    ],
    myTeam: [
      { id: "account-master", label: "Account Master", status: "blank" as const },
      { id: "account-team", label: "Account Team", status: "blank" as const },
      { id: "people-team", label: "People & Team", status: "blank" as const },
      { id: "renewals", label: "Renewals", status: "blank" as const },
      { id: "success-plans", label: "Success Plans", status: "blank" as const },
    ],
    myOrganization: [
      { id: "strategic-objectives", label: "Strategic Objectives", status: "blank" as const },
      { id: "stakeholder-outcomes", label: "Stakeholder Outcomes", status: "blank" as const },
      { id: "company-growth", label: "Company Growth", status: "blank" as const },
      { id: "retention-analytics", label: "Retention & NRR Cohorts", status: "blank" as const },
    ],
    domainCanvases: [
      "Account 360 Canvas",
      "Customer Health Canvas",
      "Renewal Playbook Canvas",
      "Joint Success Plan Canvas",
      "Customer Journey Canvas",
    ] as const,
    twin: {
      coordinator: "Account Twin",
      agents: [
      "Customer Intelligence Agent",
      "Renewal Risk Agent",
      "Onboarding & Adoption Agent",
      "Success Plan Agent",
      ] as const,
    },
  },
  "technical-account-success": {
    domainId: "technical-account-success",
    host: "technical-account-success.spineworkspace.com",
    aliases: ["tam", "tas", "technical-success"] as const,
    primaryAnchors: ["Account", "TechnicalAccountProfile", "SolutionArchitecture", "IntegrationLandscape", "PlatformHealth"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "tas-today", label: "TAS Today", status: "blank" as const },
      { id: "technical-accounts-hub", label: "Technical Accounts Hub", status: "blank" as const },
      { id: "intelligence-center", label: "Technical Intelligence Center", status: "blank" as const },
      { id: "accounts", label: "Accounts", status: "blank" as const },
      { id: "account-master", label: "Account Master", status: "blank" as const },
      { id: "technical-account-360", label: "Technical Account 360", status: "blank" as const },
      { id: "solution-architecture", label: "Solution Architecture", status: "blank" as const },
      { id: "integration-landscape", label: "Integration Landscape", status: "blank" as const },
      { id: "api-portfolio", label: "API Portfolio & Webhooks", status: "blank" as const },
      { id: "capability-assessment", label: "Capability Assessment", status: "blank" as const },
      { id: "platform-health", label: "Platform Health", status: "blank" as const },
      { id: "technical-health-checks", label: "Technical Health Checks", status: "blank" as const },
      { id: "escalations", label: "Escalations", status: "blank" as const },
      { id: "risk-matrix", label: "Risk Matrix", status: "blank" as const },
      { id: "risk-register", label: "Technical Debt & Risk Register", status: "blank" as const },
      { id: "poc-pilots", label: "Proof of Concept & Pilots", status: "blank" as const },
      { id: "architecture-reviews", label: "Architecture Reviews & Decisions", status: "blank" as const },
      { id: "engagement-log", label: "Engagement Log", status: "blank" as const },
      { id: "initiatives", label: "Initiatives", status: "blank" as const },
      { id: "business-context", label: "Business Context", status: "blank" as const },
      { id: "tasks", label: "Tasks & Milestones", status: "blank" as const },
      { id: "value-streams", label: "Value Streams & Insights", status: "blank" as const },
    ],
    myTeam: [
      { id: "account-master", label: "Account Master", status: "blank" as const },
      { id: "account-team", label: "Technical Account Team", status: "blank" as const },
      { id: "escalations", label: "Escalations Queue", status: "blank" as const },
      { id: "success-plans", label: "Technical Success Plans", status: "blank" as const },
      { id: "architecture-reviews", label: "Architecture Review Board", status: "blank" as const },
    ],
    myOrganization: [
      { id: "strategic-objectives", label: "Strategic Objectives", status: "blank" as const },
      { id: "stakeholder-outcomes", label: "Stakeholder Outcomes", status: "blank" as const },
      { id: "platform-health", label: "Platform Reliability Posture", status: "blank" as const },
      { id: "api-portfolio", label: "API & Integration Adoption", status: "blank" as const },
    ],
    domainCanvases: [
      "Technical Account 360 Canvas",
      "Solution Architecture Canvas",
      "Integration Topology Canvas",
      "Escalation & RCA Canvas",
      "Technical Adoption Roadmap Canvas",
    ] as const,
    twin: {
      coordinator: "Technical Twin",
      agents: [
      "Architecture Readiness Agent",
      "Integration & API Health Agent",
      "Technical Escalation Agent",
      "POC & Migration Agent",
      ] as const,
    },
  },
  "sales": {
    domainId: "sales",
    host: "sales.spineworkspace.com",
    aliases: ["salesops"] as const,
    primaryAnchors: ["Opportunity", "Deal", "Account", "Contact"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "sales-today", label: "Sales Today", status: "blank" as const },
      { id: "sales-hub", label: "Sales Hub", status: "blank" as const },
      { id: "deal-intelligence", label: "Deal Intelligence Center", status: "blank" as const },
      { id: "pipeline", label: "Pipeline", status: "blank" as const },
      { id: "deals", label: "Deals", status: "blank" as const },
      { id: "opportunities", label: "Opportunities", status: "blank" as const },
      { id: "leads", label: "Leads & Qualification", status: "blank" as const },
      { id: "prospecting", label: "Prospecting", status: "blank" as const },
      { id: "accounts", label: "Accounts", status: "blank" as const },
      { id: "clients", label: "Clients", status: "blank" as const },
      { id: "client-detail", label: "Client 360", status: "blank" as const },
      { id: "contacts", label: "Contacts", status: "blank" as const },
      { id: "stakeholders", label: "Stakeholders & Buying Committee", status: "blank" as const },
      { id: "account-plans", label: "Account Plans", status: "blank" as const },
      { id: "sequences", label: "Sales Sequences", status: "blank" as const },
      { id: "activities", label: "Activities", status: "blank" as const },
      { id: "meetings", label: "Meetings", status: "blank" as const },
      { id: "quotes", label: "Quotes & Proposals", status: "blank" as const },
      { id: "pricing-discounts", label: "Pricing & Discounts", status: "blank" as const },
      { id: "contracts", label: "Contracts & Negotiations", status: "blank" as const },
      { id: "risks", label: "Deal Risks & Competitor Tracking", status: "blank" as const },
      { id: "business-context", label: "Business Context & Playbooks", status: "blank" as const },
      { id: "analytics", label: "Sales Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "pipeline", label: "Team Pipeline", status: "blank" as const },
      { id: "forecast", label: "Forecast", status: "blank" as const },
      { id: "territory", label: "Territory", status: "blank" as const },
      { id: "deal-approvals", label: "Deal Approvals", status: "blank" as const },
      { id: "performance", label: "Sales Performance & Coaching", status: "blank" as const },
    ],
    myOrganization: [
      { id: "revenue-commitments", label: "Revenue Commitments", status: "blank" as const },
      { id: "win-loss", label: "Win / Loss Analysis", status: "blank" as const },
      { id: "partner-channel", label: "Partner & Channel Sales", status: "blank" as const },
      { id: "cs-handoffs", label: "Customer Success Handoffs", status: "blank" as const },
    ],
    domainCanvases: [
      "Account Pursuit Canvas",
      "Pipeline Review Canvas",
      "Opportunity MEDDPICC Canvas",
      "Deal Desk & Mutual Action Canvas",
      "Forecast Commit Canvas",
    ] as const,
    twin: {
      coordinator: "Sales Twin",
      agents: [
      "Prospecting Agent",
      "Account Research Agent",
      "Deal Analysis Agent",
      "Sales Follow-Up Agent",
      ] as const,
    },
  },
  "revops": {
    domainId: "revops",
    host: "revops.spineworkspace.com",
    aliases: ["revenue-ops"] as const,
    primaryAnchors: ["Forecast", "Quota", "Territory", "Funnel", "KPI"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "revops-today", label: "RevOps Today", status: "blank" as const },
      { id: "revenue-command-center", label: "Revenue Command Center", status: "blank" as const },
      { id: "revenue-intelligence", label: "Revenue Intelligence", status: "blank" as const },
      { id: "revenue-lifecycle", label: "Revenue Lifecycle", status: "blank" as const },
      { id: "funnel-management", label: "Funnel Management", status: "blank" as const },
      { id: "pipeline", label: "Pipeline", status: "blank" as const },
      { id: "deals", label: "Deals", status: "blank" as const },
      { id: "lead-routing", label: "Lead Routing & SLA", status: "blank" as const },
      { id: "forecasting", label: "Forecasting", status: "blank" as const },
      { id: "forecast", label: "Forecast Scenarios", status: "blank" as const },
      { id: "quotas", label: "Quotas", status: "blank" as const },
      { id: "territories", label: "Territory Planning", status: "blank" as const },
      { id: "capacity", label: "Capacity Modeling", status: "blank" as const },
      { id: "commissions", label: "Commissions & Compensation Ops", status: "blank" as const },
      { id: "pricing-operations", label: "Pricing Operations", status: "blank" as const },
      { id: "health", label: "Pipeline Health", status: "blank" as const },
      { id: "data-quality", label: "Revenue Data Quality", status: "blank" as const },
      { id: "reconciliation", label: "Revenue Reconciliation", status: "blank" as const },
      { id: "pending-review", label: "Pending Review", status: "blank" as const },
      { id: "decision-log", label: "Decision Log", status: "blank" as const },
      { id: "cohorts", label: "Cohorts, Attribution & Metrics", status: "blank" as const },
    ],
    myTeam: [
      { id: "quota", label: "Quota Attainment", status: "blank" as const },
      { id: "territories", label: "Territory Assignments", status: "blank" as const },
      { id: "handoff", label: "Cross-Team Handoffs", status: "blank" as const },
      { id: "team", label: "RevOps Team", status: "blank" as const },
      { id: "process-governance", label: "Revenue Process Governance", status: "blank" as const },
    ],
    myOrganization: [
      { id: "revenue-planning", label: "Revenue Planning & Annual Targets", status: "blank" as const },
      { id: "metrics", label: "GTM Funnel & Magic Number", status: "blank" as const },
      { id: "cohorts", label: "Net Revenue Retention Cohorts", status: "blank" as const },
      { id: "revenue-systems", label: "Revenue Systems Architecture", status: "blank" as const },
    ],
    domainCanvases: [
      "Revenue Architecture Canvas",
      "GTM Funnel Conversion Canvas",
      "Forecast Rollup Canvas",
      "Territory Carve Canvas",
      "Revenue Intelligence Canvas",
    ] as const,
    twin: {
      coordinator: "RevOps Twin",
      agents: [
      "Forecast Agent",
      "Funnel Analysis Agent",
      "Revenue Reconciliation Agent",
      "Territory Optimization Agent",
      ] as const,
    },
  },
  "marketing": {
    domainId: "marketing",
    host: "marketing.spineworkspace.com",
    aliases: ["demand", "growth"] as const,
    primaryAnchors: ["Campaign", "Audience", "InteractionEvent", "Lead"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "marketing-today", label: "Marketing Today", status: "blank" as const },
      { id: "marketing-strategy", label: "Marketing Strategy & Plans", status: "blank" as const },
      { id: "marketing-intelligence", label: "Marketing Intelligence", status: "blank" as const },
      { id: "campaigns", label: "Campaigns", status: "blank" as const },
      { id: "launches", label: "Product Launches", status: "blank" as const },
      { id: "events-webinars", label: "Events & Webinars", status: "blank" as const },
      { id: "marketing-calendar", label: "Marketing Calendar", status: "blank" as const },
      { id: "audiences", label: "Audiences", status: "blank" as const },
      { id: "segmentation", label: "Customer Segmentation", status: "blank" as const },
      { id: "leads", label: "Leads", status: "blank" as const },
      { id: "lead-scoring", label: "Lead Scoring", status: "blank" as const },
      { id: "lead-nurturing", label: "Lead Nurturing", status: "blank" as const },
      { id: "forms", label: "Forms & Conversion Optimization", status: "blank" as const },
      { id: "email", label: "Email", status: "blank" as const },
      { id: "email-studio", label: "Email Studio", status: "blank" as const },
      { id: "social", label: "Social", status: "blank" as const },
      { id: "content", label: "Content", status: "blank" as const },
      { id: "blog", label: "Blog", status: "blank" as const },
      { id: "website", label: "Website & SEO Performance", status: "blank" as const },
      { id: "marketing-automation", label: "Marketing Automation", status: "blank" as const },
      { id: "attribution", label: "Attribution", status: "blank" as const },
      { id: "analytics", label: "Analytics & Business Context", status: "blank" as const },
    ],
    myTeam: [
      { id: "marketing-calendar", label: "Campaign Calendar", status: "blank" as const },
      { id: "launches", label: "Product Launches", status: "blank" as const },
      { id: "campaign-approvals", label: "Campaign Approvals", status: "blank" as const },
      { id: "budget-spend", label: "Budget & Spend", status: "blank" as const },
      { id: "leads", label: "Marketing-to-Sales Handoffs", status: "blank" as const },
    ],
    myOrganization: [
      { id: "attribution", label: "Pipeline Attribution", status: "blank" as const },
      { id: "analytics", label: "Demand Generation ROI", status: "blank" as const },
      { id: "website", label: "Brand & Market Reach", status: "blank" as const },
      { id: "competitive-intelligence", label: "Competitive & Market Intelligence", status: "blank" as const },
    ],
    domainCanvases: [
      "Campaign Architecture Canvas",
      "Audience & ICP Segmentation Canvas",
      "Multi-Touch Attribution Canvas",
      "Product Launch GTM Canvas",
      "Demand Generation Funnel Canvas",
    ] as const,
    twin: {
      coordinator: "Marketing Twin",
      agents: [
      "Campaign Analysis Agent",
      "Demand Generation Agent",
      "Attribution Agent",
      "Launch Coordination Agent",
      ] as const,
    },
  },
  "content": {
    domainId: "content",
    host: "content.spineworkspace.com",
    aliases: ["editorial"] as const,
    primaryAnchors: ["ContentAsset", "Article", "EditorialCalendar", "ContentPerformance"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "content-today", label: "Content Today", status: "blank" as const },
      { id: "editorial-hub", label: "Editorial Hub", status: "blank" as const },
      { id: "content-intelligence", label: "Content Intelligence", status: "blank" as const },
      { id: "content-strategy", label: "Content Strategy & Pillars", status: "blank" as const },
      { id: "topic-research", label: "Topic Clusters & SEO Research", status: "blank" as const },
      { id: "editorial-briefs", label: "Editorial Briefs", status: "blank" as const },
      { id: "calendar", label: "Content Calendar", status: "blank" as const },
      { id: "publishing-queue", label: "Publishing Queue", status: "blank" as const },
      { id: "articles", label: "Articles & Long-Form", status: "blank" as const },
      { id: "content-library", label: "Content Library", status: "blank" as const },
      { id: "assets", label: "Assets & Media", status: "blank" as const },
      { id: "media-studio", label: "Media & Video Studio", status: "blank" as const },
      { id: "templates", label: "Templates & Snippets", status: "blank" as const },
      { id: "guidelines", label: "Brand Guidelines", status: "blank" as const },
      { id: "messaging-matrix", label: "Messaging & Voice Matrix", status: "blank" as const },
      { id: "campaigns", label: "Campaign Assets", status: "blank" as const },
      { id: "sales-collateral", label: "Sales Enablement Collateral", status: "blank" as const },
      { id: "knowledge-assets", label: "Product & Help Documentation", status: "blank" as const },
      { id: "reviews", label: "Editorial Reviews & Approvals", status: "blank" as const },
      { id: "distribution", label: "Distribution & Repurposing", status: "blank" as const },
      { id: "analytics", label: "Content Performance & Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "calendar", label: "Editorial Calendar", status: "blank" as const },
      { id: "reviews", label: "Review & Approval Queue", status: "blank" as const },
      { id: "creative-intake", label: "Creative Requests & Intake", status: "blank" as const },
      { id: "assignments", label: "Contributor & Writer Assignments", status: "blank" as const },
      { id: "asset-refresh", label: "Asset Refresh & Decay Queue", status: "blank" as const },
    ],
    myOrganization: [
      { id: "guidelines", label: "Brand Narrative & Guidelines", status: "blank" as const },
      { id: "articles", label: "Published Knowledge Footprint", status: "blank" as const },
      { id: "campaigns", label: "Pipeline-Influenced Content", status: "blank" as const },
      { id: "analytics", label: "Audience Engagement Impact", status: "blank" as const },
    ],
    domainCanvases: [
      "Editorial Strategy Canvas",
      "Story & Narrative Arc Canvas",
      "Brand Voice & Messaging Canvas",
      "Campaign Creative Storyboard Canvas",
      "Multi-Channel Repurposing Canvas",
    ] as const,
    twin: {
      coordinator: "Content Twin",
      agents: [
      "Editorial Planning Agent",
      "Brand Voice & Governance Agent",
      "Content Repurposing Agent",
      "Content Performance Agent",
      ] as const,
    },
  },
  "service": {
    domainId: "service",
    host: "service.spineworkspace.com",
    aliases: ["services", "ps", "delivery"] as const,
    primaryAnchors: ["ServiceProject", "ServiceDelivery", "Milestone", "ResourceUtilization"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "services-today", label: "Services Today", status: "blank" as const },
      { id: "delivery-hub", label: "Delivery Command Hub", status: "blank" as const },
      { id: "delivery-intelligence", label: "Delivery Intelligence", status: "blank" as const },
      { id: "customers", label: "Customers", status: "blank" as const },
      { id: "sow-scoping", label: "Statements of Work (SOW)", status: "blank" as const },
      { id: "projects", label: "Engagements & Projects", status: "blank" as const },
      { id: "implementation-plans", label: "Onboarding & Implementation Plans", status: "blank" as const },
      { id: "milestones", label: "Milestones & Deliverables", status: "blank" as const },
      { id: "resource-plan", label: "Resource & Staffing Plan", status: "blank" as const },
      { id: "timecards", label: "Timecards & Billable Utilization", status: "blank" as const },
      { id: "tickets", label: "Service Requests & Tickets", status: "blank" as const },
      { id: "change-orders", label: "Change Orders & Scope Control", status: "blank" as const },
      { id: "sla-dashboard", label: "SLA Dashboard", status: "blank" as const },
      { id: "escalations", label: "Escalations", status: "blank" as const },
      { id: "risk-register", label: "Delivery Risks & Blockers", status: "blank" as const },
      { id: "sessions", label: "Delivery Sessions & Workshops", status: "blank" as const },
      { id: "go-live-readiness", label: "Cutover & Go-Live Readiness", status: "blank" as const },
      { id: "business-context", label: "Business Context", status: "blank" as const },
      { id: "knowledge", label: "Delivery Knowledge & Playbooks", status: "blank" as const },
      { id: "satisfaction", label: "Customer Satisfaction (CSAT)", status: "blank" as const },
      { id: "analytics", label: "Time-to-Value & Margin Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "utilization", label: "Resource Utilization & Bench", status: "blank" as const },
      { id: "schedule", label: "Delivery Schedule & Capacity", status: "blank" as const },
      { id: "escalations", label: "Active Escalations", status: "blank" as const },
      { id: "milestone-approvals", label: "Milestone Sign-Off Approvals", status: "blank" as const },
      { id: "customers", label: "Sales-to-Services & CS Handoffs", status: "blank" as const },
    ],
    myOrganization: [
      { id: "analytics", label: "Services Revenue & Delivery Margin", status: "blank" as const },
      { id: "satisfaction", label: "Customer Time-to-Value", status: "blank" as const },
      { id: "sla-dashboard", label: "Cross-Account SLA Posture", status: "blank" as const },
      { id: "knowledge", label: "Delivery Methodology & Standards", status: "blank" as const },
    ],
    domainCanvases: [
      "Engagement Delivery Canvas",
      "Implementation & Go-Live Roadmap Canvas",
      "Resource & Staffing Allocation Canvas",
      "Dependency & Blocker Resolution Canvas",
      "Sales-to-Services-to-CS Handover Canvas",
    ] as const,
    twin: {
      coordinator: "Service Twin",
      agents: [
      "Delivery Orchestration Agent",
      "Milestone & SOW Risk Agent",
      "Resource Allocation Agent",
      "Onboarding Handover Agent",
      ] as const,
    },
  },
  "support": {
    domainId: "support",
    host: "support.spineworkspace.com",
    aliases: ["customer-support", "helpdesk"] as const,
    primaryAnchors: ["Ticket", "Case", "SLA", "CSAT"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "support-today", label: "Support Today", status: "blank" as const },
      { id: "omnichannel-inbox", label: "Omnichannel Inbox", status: "blank" as const },
      { id: "support-intelligence", label: "Support Intelligence", status: "blank" as const },
      { id: "tickets", label: "Ticket Queue", status: "blank" as const },
      { id: "case-management", label: "Case Management", status: "blank" as const },
      { id: "ticket-assignment", label: "Ticket Assignment & Routing", status: "blank" as const },
      { id: "customers", label: "Customers & Account Context", status: "blank" as const },
      { id: "sessions", label: "Support Sessions", status: "blank" as const },
      { id: "sla-tracker", label: "SLA Dashboard", status: "blank" as const },
      { id: "sla-policies", label: "SLA Policies & Entitlements", status: "blank" as const },
      { id: "escalations", label: "Escalations", status: "blank" as const },
      { id: "incident-management", label: "Incident Management", status: "blank" as const },
      { id: "problem-management", label: "Problem Management", status: "blank" as const },
      { id: "root-cause-analysis", label: "Root Cause Analysis", status: "blank" as const },
      { id: "resolution-verification", label: "Resolution Verification", status: "blank" as const },
      { id: "knowledge", label: "Knowledge Base", status: "blank" as const },
      { id: "support-playbooks", label: "Support Playbooks & Macros", status: "blank" as const },
      { id: "support-automation", label: "Support Automation & Deflection", status: "blank" as const },
      { id: "quality-assurance", label: "Quality Assurance", status: "blank" as const },
      { id: "satisfaction", label: "CSAT & Customer Sentiment", status: "blank" as const },
      { id: "analytics", label: "Support Performance & Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "tickets", label: "Team Queue & Assignments", status: "blank" as const },
      { id: "workforce-management", label: "Workforce & Shift Coverage", status: "blank" as const },
      { id: "escalations", label: "Escalation Triage", status: "blank" as const },
      { id: "quality-assurance", label: "Quality Assurance Reviews", status: "blank" as const },
      { id: "knowledge", label: "KB Gap & Authoring Queue", status: "blank" as const },
    ],
    myOrganization: [
      { id: "satisfaction", label: "Customer Sentiment & CSAT", status: "blank" as const },
      { id: "sla-tracker", label: "Enterprise SLA Compliance Posture", status: "blank" as const },
      { id: "escalations", label: "Account-Impacting Escalations", status: "blank" as const },
      { id: "analytics", label: "Product Defect Feedback Loop", status: "blank" as const },
    ],
    domainCanvases: [
      "Ticket Investigation Canvas",
      "Escalation War-Room Canvas",
      "SLA Posture Canvas",
      "Customer Support Context Canvas",
      "Root Cause & Resolution Canvas",
    ] as const,
    twin: {
      coordinator: "Support Twin",
      agents: [
      "Ticket Triage Agent",
      "Resolution Research Agent",
      "Escalation Agent",
      "Support Quality Agent",
      ] as const,
    },
  },
  "productengineering": {
    domainId: "productengineering",
    host: "productengineering.spineworkspace.com",
    aliases: ["engineering", "product", "product-engineering"] as const,
    primaryAnchors: ["Feature", "Sprint", "Deployment", "Incident"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "engineering-today", label: "Product & Engineering Today", status: "blank" as const },
      { id: "product-portfolio", label: "Product Portfolio & Strategy", status: "blank" as const },
      { id: "feedback", label: "Customer Feedback & Insights", status: "blank" as const },
      { id: "requirements-prds", label: "Requirements & PRDs", status: "blank" as const },
      { id: "roadmap", label: "Roadmap", status: "blank" as const },
      { id: "prioritization", label: "Feature Prioritization", status: "blank" as const },
      { id: "features", label: "Features", status: "blank" as const },
      { id: "backlog", label: "Product Backlog", status: "blank" as const },
      { id: "projects", label: "Projects", status: "blank" as const },
      { id: "sprints", label: "Sprints", status: "blank" as const },
      { id: "tasks", label: "Tasks", status: "blank" as const },
      { id: "bugs", label: "Bugs", status: "blank" as const },
      { id: "architecture", label: "Architecture & Technical Design", status: "blank" as const },
      { id: "adr-log", label: "Architecture Decisions (ADRs)", status: "blank" as const },
      { id: "code-reviews", label: "Code Reviews", status: "blank" as const },
      { id: "qa-testing", label: "QA, Testing & Validation", status: "blank" as const },
      { id: "runs", label: "Job Runs & CI/CD", status: "blank" as const },
      { id: "releases", label: "Releases", status: "blank" as const },
      { id: "deployments", label: "Deployments", status: "blank" as const },
      { id: "incident-queue", label: "Incident Queue", status: "blank" as const },
      { id: "data-flow", label: "Data Flow", status: "blank" as const },
      { id: "logs", label: "Logs & Telemetry", status: "blank" as const },
      { id: "tech-debt", label: "Technical Debt & Dependencies", status: "blank" as const },
      { id: "analytics", label: "Adoption, DORA & Engineering Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "sprints", label: "Active Sprints", status: "blank" as const },
      { id: "releases", label: "Release Readiness", status: "blank" as const },
      { id: "code-reviews", label: "Code Review Queue", status: "blank" as const },
      { id: "incident-queue", label: "Incident Response & On-Call", status: "blank" as const },
      { id: "projects", label: "Engineering Capacity & Velocity", status: "blank" as const },
    ],
    myOrganization: [
      { id: "roadmap", label: "Product Roadmap Commitments", status: "blank" as const },
      { id: "feedback", label: "Feature Adoption & Customer Impact", status: "blank" as const },
      { id: "incident-queue", label: "System Reliability & Security Posture", status: "blank" as const },
      { id: "analytics", label: "Developer Productivity & DORA", status: "blank" as const },
    ],
    domainCanvases: [
      "Engineering Command Canvas",
      "System Architecture & ADR Canvas",
      "Product Roadmap & Bet Canvas",
      "Sprint & Release Delivery Canvas",
      "Incident Timeline & Postmortem Canvas",
    ] as const,
    twin: {
      coordinator: "Engineering Twin & Product Twin",
      agents: [
      "Coding Agent",
      "Code Review Agent",
      "Testing Agent",
      "Incident Investigation Agent",
      "Feedback Synthesis Agent",
      "Product Prioritization Agent",
      "Adoption Analysis Agent",
      "Roadmap Intelligence Agent",
      ] as const,
    },
  },
  "finance": {
    domainId: "finance",
    host: "finance.spineworkspace.com",
    aliases: ["finops", "fpna", "accounting"] as const,
    primaryAnchors: ["Invoice", "Payment", "RevRecSchedule", "Budget"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "finance-today", label: "Finance Today", status: "blank" as const },
      { id: "fpa-hub", label: "Financial Planning & Analysis (FP&A)", status: "blank" as const },
      { id: "forecasting", label: "Forecasting & Scenario Models", status: "blank" as const },
      { id: "budgets", label: "Budgets", status: "blank" as const },
      { id: "profitability", label: "Profitability & Unit Economics", status: "blank" as const },
      { id: "revenue", label: "Revenue & RevRec Schedules", status: "blank" as const },
      { id: "subscriptions", label: "Subscriptions & Billing", status: "blank" as const },
      { id: "accounts-receivable", label: "Accounts Receivable", status: "blank" as const },
      { id: "invoices", label: "Invoices", status: "blank" as const },
      { id: "invoice-approvals", label: "Invoice Approvals", status: "blank" as const },
      { id: "collections", label: "Collections & Dunning", status: "blank" as const },
      { id: "accounts-payable", label: "Accounts Payable", status: "blank" as const },
      { id: "expenses", label: "Expenses", status: "blank" as const },
      { id: "spend", label: "Procurement & Spend", status: "blank" as const },
      { id: "purchase-orders", label: "Purchase Orders", status: "blank" as const },
      { id: "vendors", label: "Vendor Management", status: "blank" as const },
      { id: "general-ledger", label: "General Ledger", status: "blank" as const },
      { id: "banking", label: "Banking & Cash Flow", status: "blank" as const },
      { id: "payroll", label: "Payroll", status: "blank" as const },
      { id: "tax", label: "Tax", status: "blank" as const },
      { id: "compliance", label: "Financial Close & Reconciliation", status: "blank" as const },
      { id: "reports", label: "Financial Statements & Reports", status: "blank" as const },
    ],
    myTeam: [
      { id: "compliance", label: "Monthly Close Checklist", status: "blank" as const },
      { id: "invoice-approvals", label: "Invoice & PO Approval Queue", status: "blank" as const },
      { id: "collections", label: "Collections & AR Aging", status: "blank" as const },
      { id: "budgets", label: "Department Budget Reviews", status: "blank" as const },
      { id: "vendors", label: "Vendor Renewals & Spend Controls", status: "blank" as const },
    ],
    myOrganization: [
      { id: "reports", label: "Financial Statements", status: "blank" as const },
      { id: "revenue", label: "ARR, Burn & Runway Posture", status: "blank" as const },
      { id: "forecasting", label: "Budget vs. Actuals", status: "blank" as const },
      { id: "audit-controls", label: "Audit & Financial Risk Posture", status: "blank" as const },
    ],
    domainCanvases: [
      "Financial Account & Order-to-Cash Canvas",
      "Revenue & RevRec Waterfall Canvas",
      "Invoice & Collections Triage Canvas",
      "FP&A Runway & Scenario Canvas",
      "Month-End Close Dependency Canvas",
    ] as const,
    twin: {
      coordinator: "Finance Twin",
      agents: [
      "Reconciliation Agent",
      "Financial Analysis Agent",
      "Collections Support Agent",
      "Expense Exception Agent",
      ] as const,
    },
  },
  "humanresources": {
    domainId: "humanresources",
    host: "humanresources.spineworkspace.com",
    aliases: ["hr", "people", "talent"] as const,
    primaryAnchors: ["Employee", "Position", "CompBand", "Engagement"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "people-today", label: "People Today", status: "blank" as const },
      { id: "people", label: "People Hub", status: "blank" as const },
      { id: "employees", label: "Employee Directory", status: "blank" as const },
      { id: "org-structure", label: "Organization Structure", status: "blank" as const },
      { id: "workforce-planning", label: "Workforce & Headcount Planning", status: "blank" as const },
      { id: "positions", label: "Open Positions & Requisitions", status: "blank" as const },
      { id: "recruitment", label: "Recruitment Campaigns", status: "blank" as const },
      { id: "candidates", label: "Candidate Pipeline", status: "blank" as const },
      { id: "onboarding", label: "Employee Onboarding", status: "blank" as const },
      { id: "offboarding", label: "Employee Offboarding", status: "blank" as const },
      { id: "leave", label: "Attendance & Leave", status: "blank" as const },
      { id: "performance", label: "Performance Management", status: "blank" as const },
      { id: "goals-development", label: "Goals & Career Development", status: "blank" as const },
      { id: "learning-training", label: "Learning & Training", status: "blank" as const },
      { id: "compensation", label: "Compensation & Benefits", status: "blank" as const },
      { id: "succession-planning", label: "Succession Planning", status: "blank" as const },
      { id: "engagement", label: "Employee Engagement & Pulse", status: "blank" as const },
      { id: "employee-relations", label: "Employee Relations", status: "blank" as const },
      { id: "human-resources", label: "HR Policies", status: "blank" as const },
      { id: "hr-compliance", label: "HR Compliance", status: "blank" as const },
      { id: "people-analytics", label: "People Analytics & Retention", status: "blank" as const },
    ],
    myTeam: [
      { id: "positions", label: "Hiring & Interview Pipeline", status: "blank" as const },
      { id: "onboarding", label: "Onboarding & Offboarding Checklists", status: "blank" as const },
      { id: "performance", label: "Performance Review Cycles", status: "blank" as const },
      { id: "approvals", label: "HR Approvals", status: "blank" as const },
      { id: "service-queue", label: "People Ops Service Queue", status: "blank" as const },
    ],
    myOrganization: [
      { id: "workforce-planning", label: "Workforce & Headcount Plan", status: "blank" as const },
      { id: "org-structure", label: "Organization Design & Span", status: "blank" as const },
      { id: "engagement", label: "Engagement & Retention Health", status: "blank" as const },
      { id: "succession-planning", label: "Leadership & Succession Readiness", status: "blank" as const },
    ],
    domainCanvases: [
      "Workforce & Headcount Canvas",
      "Recruitment Funnel & Rubric Canvas",
      "Employee 30/60/90 Lifecycle Canvas",
      "Performance & Calibration Canvas",
      "Organization Design Canvas",
    ] as const,
    twin: {
      coordinator: "HR Twin",
      agents: [
      "Recruitment Coordination Agent",
      "Onboarding Agent",
      "Workforce Planning Agent",
      "People Operations Agent",
      ] as const,
    },
  },
  "legal": {
    domainId: "legal",
    host: "legal.spineworkspace.com",
    aliases: ["contracts", "compliance", "counsel"] as const,
    primaryAnchors: ["Contract", "Clause", "Obligation", "LegalMatter"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "legal-today", label: "Legal Today", status: "blank" as const },
      { id: "requests", label: "Legal Requests & Intake", status: "blank" as const },
      { id: "legal-decisions", label: "Legal Decisions & Opinions", status: "blank" as const },
      { id: "contracts", label: "Contracts", status: "blank" as const },
      { id: "contract-repository", label: "Contract Repository", status: "blank" as const },
      { id: "contract-lifecycle", label: "Contract Lifecycle & Redlines", status: "blank" as const },
      { id: "contract-approvals", label: "Contract Approvals", status: "blank" as const },
      { id: "customer-agreements", label: "Customer Agreements (MSA / DPA / Order Forms)", status: "blank" as const },
      { id: "vendor-agreements", label: "Vendor Agreements", status: "blank" as const },
      { id: "obligations", label: "Obligations & Contract Commitments", status: "blank" as const },
      { id: "legal-compliance", label: "Legal Compliance", status: "blank" as const },
      { id: "compliance-obligations", label: "Compliance Obligations", status: "blank" as const },
      { id: "privacy", label: "Data Privacy & DPA Posture", status: "blank" as const },
      { id: "policy-management", label: "Policy Management", status: "blank" as const },
      { id: "regulatory", label: "Regulatory Calendar & Filings", status: "blank" as const },
      { id: "audit-evidence", label: "Audit Evidence", status: "blank" as const },
      { id: "legal-matters", label: "Legal Matters & Disputes", status: "blank" as const },
      { id: "intellectual-property", label: "Intellectual Property & Trademarks", status: "blank" as const },
      { id: "corporate-governance", label: "Corporate Governance", status: "blank" as const },
      { id: "entity-management", label: "Entity Management", status: "blank" as const },
      { id: "risk", label: "Legal Risk Register", status: "blank" as const },
    ],
    myTeam: [
      { id: "requests", label: "Legal Intake & Review Queue", status: "blank" as const },
      { id: "contract-approvals", label: "Pending Contract Approvals", status: "blank" as const },
      { id: "contract-lifecycle", label: "Redline & Negotiation Tracker", status: "blank" as const },
      { id: "audit-evidence", label: "Compliance Audits", status: "blank" as const },
      { id: "legal-matters", label: "Matter & Outside Counsel Workload", status: "blank" as const },
    ],
    myOrganization: [
      { id: "obligations", label: "Enterprise Obligation & Renewal Exposure", status: "blank" as const },
      { id: "corporate-governance", label: "Corporate & Board Governance", status: "blank" as const },
      { id: "risk", label: "Enterprise Legal Risk Register", status: "blank" as const },
      { id: "privacy", label: "Regulatory & Privacy Posture", status: "blank" as const },
    ],
    domainCanvases: [
      "Contract Redline & Fallback Canvas",
      "Compliance Framework Mapping Canvas",
      "Account Obligation & SLA Lineage Canvas",
      "Legal Matter Strategy Canvas",
      "Regulatory & Privacy Risk Canvas",
    ] as const,
    twin: {
      coordinator: "Legal Twin",
      agents: [
      "Contract Analysis Agent",
      "Obligation Monitoring Agent",
      "Legal Review Support Agent",
      "Compliance Intelligence Agent",
      ] as const,
    },
  },
  "founderops": {
    domainId: "founderops",
    host: "founderops.spineworkspace.com",
    aliases: ["founder", "businessops", "operations", "ops"] as const,
    primaryAnchors: ["Organization", "StrategicObjective", "Initiative", "Cross-Department Work"] as const,
    myWork: [
      { id: "dashboard", label: "Dashboard", status: "blank" as const },
      { id: "bizops-today", label: "Founder & BizOps Today", status: "blank" as const },
      { id: "command-center", label: "Executive Command Center", status: "blank" as const },
      { id: "operations-center", label: "Operations Center & Cockpit", status: "blank" as const },
      { id: "company-overview", label: "Company Overview & Org 360", status: "blank" as const },
      { id: "founder-ops", label: "Founder Ops", status: "blank" as const },
      { id: "ceo", label: "CEO Brief", status: "blank" as const },
      { id: "coo-ops", label: "COO Operations", status: "blank" as const },
      { id: "cio-cto", label: "CIO / CTO Systems View", status: "blank" as const },
      { id: "strategic-hub", label: "Strategic Hub", status: "blank" as const },
      { id: "strategy-leadership", label: "Strategy & Leadership", status: "blank" as const },
      { id: "priorities", label: "Company Goals & OKRs", status: "blank" as const },
      { id: "initiatives", label: "Strategic Initiatives", status: "blank" as const },
      { id: "projects", label: "Cross-Functional Projects", status: "blank" as const },
      { id: "process-management", label: "Process Management & Mapping", status: "blank" as const },
      { id: "workflows", label: "Workflows & Playbooks", status: "blank" as const },
      { id: "resource-allocation", label: "Resource & Capacity Allocation", status: "blank" as const },
      { id: "dependencies", label: "Cross-Team Dependencies & Bottlenecks", status: "blank" as const },
      { id: "partnerships", label: "Vendor & Partnership Operations", status: "blank" as const },
      { id: "revenue", label: "Revenue & Customer Pulse", status: "blank" as const },
      { id: "governance", label: "Governance & Executive Decision Log", status: "blank" as const },
      { id: "commitments", label: "Executive Commitments", status: "blank" as const },
      { id: "metrics", label: "Business Intelligence & Metrics", status: "blank" as const },
      { id: "analytics", label: "Strategic Forecasting & Analytics", status: "blank" as const },
    ],
    myTeam: [
      { id: "strategy-leadership", label: "Leadership Cadence & Staff Meetings", status: "blank" as const },
      { id: "initiatives", label: "Cross-Functional Initiatives", status: "blank" as const },
      { id: "resource-allocation", label: "Resource & Capacity Allocation", status: "blank" as const },
      { id: "dependencies", label: "Cross-Team Handoffs & Dependencies", status: "blank" as const },
      { id: "exceptions", label: "Operational Exceptions & SLAs", status: "blank" as const },
    ],
    myOrganization: [
      { id: "priorities", label: "Company OKRs & Strategic Priorities", status: "blank" as const },
      { id: "board-investor", label: "Board & Investor Relations", status: "blank" as const },
      { id: "department-performance", label: "Department Performance Scorecard", status: "blank" as const },
      { id: "capital-allocation", label: "Capital & Resource Allocation", status: "blank" as const },
      { id: "governance", label: "Enterprise Risk & Governance Posture", status: "blank" as const },
    ],
    domainCanvases: [
      "Executive Command Canvas",
      "Company Strategy & OKR Canvas",
      "Cross-Department Process & Dependency Canvas",
      "Board & Investor Narrative Canvas",
      "Enterprise Risk & Scenario Canvas",
    ] as const,
    twin: {
      coordinator: "Strategy Twin & Ops Twin",
      agents: [
      "Executive Intelligence Agent",
      "Strategy & Objectives Agent",
      "Leadership Briefing Agent",
      "Enterprise Risk Agent",
      "Workflow Orchestration Agent",
      "Bottleneck Analysis Agent",
      "Dependency Coordination Agent",
      "Operations Briefing Agent",
      ] as const,
    },
  },
};

export function domainShellWorkMenu(domainId: string): DomainShellWorkMenu | null {
  const key = domainId.trim().toLowerCase() as CanonicalDomainShellId;
  return DOMAIN_SHELL_WORK_MENUS[key] ?? null;
}

export function domainShellViewCount(domainId: string): number {
  const menu = domainShellWorkMenu(domainId);
  if (!menu) return 0;
  return menu.myWork.length + menu.myTeam.length + menu.myOrganization.length;
}

/** Full-Parity v2 floor: ≥22 My Work, exactly 5 My Team, ≥4 My Org, 5 canvases, ≥4 agents. */
export const DOMAIN_SHELL_SUFFICIENCY_FLOOR = {
  myWorkMin: 22,
  myTeamExact: 5,
  myOrgMin: 4,
  canvasesExact: 5,
  agentsMin: 4,
  twinFacetsExact: 17,
} as const;

export function domainShellIsSufficient(domainId: string): boolean {
  const menu = domainShellWorkMenu(domainId);
  if (!menu) return false;
  return (
    menu.myWork.length >= DOMAIN_SHELL_SUFFICIENCY_FLOOR.myWorkMin &&
    menu.myTeam.length === DOMAIN_SHELL_SUFFICIENCY_FLOOR.myTeamExact &&
    menu.myOrganization.length >= DOMAIN_SHELL_SUFFICIENCY_FLOOR.myOrgMin &&
    menu.domainCanvases.length === DOMAIN_SHELL_SUFFICIENCY_FLOOR.canvasesExact &&
    menu.twin.agents.length >= DOMAIN_SHELL_SUFFICIENCY_FLOOR.agentsMin
  );
}

export function domainWorkRoute(domainId: string, viewId: string): string {
  return `/workspace/work/${domainId}/${viewId}`;
}

export function domainTeamRoute(domainId: string, viewId: string): string {
  return `/workspace/work/${domainId}/team/${viewId}`;
}

export function domainOrganizationRoute(domainId: string, viewId: string): string {
  return `/workspace/work/${domainId}/organization/${viewId}`;
}

export function twinFacetRoute(facet: string): string {
  return `/workspace/twin?tab=${facet}`;
}
