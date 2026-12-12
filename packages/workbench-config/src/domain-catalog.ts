/**
 * Domain Catalog — single source of truth for all entry surfaces.
 *
 * This is the routing authority. Every subdomain, every landing page,
 * every projection family resolves through this catalog.
 *
 * Surface classes:
 *   work-domain  → business-domain landing + projection intent
 *   platform     → shared product infrastructure
 *   identity     → Descope authentication surface
 *   activation   → onboarding/connection activation
 *   internal     → docs, blog, changelog, etc.
 *
 * Authority: ADR-2026-09-24-01 + founder domain-routing canon.
 */

// ── Types ─────────────────────────────────────────────────────────────────

export type SurfaceClass =
  | "work-domain"
  | "platform"
  | "identity"
  | "activation"
  | "internal";

export interface DomainFeature {
  icon: string;
  title: string;
  description: string;
}

export interface DomainLandingDefinition {
  slug: string;
  title: string;
  headline: string;
  description: string;
  features: DomainFeature[];
  metrics?: { label: string; value: string }[];
  ctaText?: string;
}

export interface SurfaceDefinition {
  class: SurfaceClass;
  host: string;
  slug: string;
  /** Internal projection family (may differ from public slug). */
  projectionFamily?: string;
  landing?: DomainLandingDefinition;
  /** Where this surface routes after auth. */
  destination?: string;
  description: string;
}

// ── Work Domain Landings ──────────────────────────────────────────────────

const ACCOUNT_SUCCESS: DomainLandingDefinition = {
  slug: "account-success",
  title: "Account Success",
  headline: "Every customer relationship, governed and continuous.",
  description:
    "Account health, renewals, expansion, escalations, and commitments — all connected to the same Business Context across every host and tool your team already uses.",
  features: [
    { icon: "HeartPulse", title: "Account Health", description: "Real-time health scores from usage, support, billing, and engagement signals." },
    { icon: "RefreshCw", title: "Renewals", description: "Upcoming renewals with risk signals, intervention windows, and executive sync schedules." },
    { icon: "TrendingUp", title: "Expansion", description: "Identify expansion opportunities from usage patterns and stakeholder engagement." },
    { icon: "AlertTriangle", title: "Risk Register", description: "Converging risk signals across support, billing, product, and engagement." },
    { icon: "Users", title: "Stakeholder Map", description: "Decision makers, champions, and influencers mapped to each account." },
    { icon: "Shield", title: "Success Plans", description: "Governed success plans with milestones, owners, and evidence." },
  ],
  metrics: [
    { label: "Health Score", value: "Real-time" },
    { label: "Renewals Tracked", value: "All" },
    { label: "Risk Signals", value: "Auto-detected" },
  ],
};

const SALES: DomainLandingDefinition = {
  slug: "sales",
  title: "Sales",
  headline: "Pipeline, forecast, and deals — governed by real context.",
  description:
    "Revenue goals, pipeline health, deal progression, and quota attainment — connected to the same Business Context that Finance, CS, and Product see.",
  features: [
    { icon: "TrendingUp", title: "Pipeline", description: "Active pipeline with stage progression, velocity, and health signals." },
    { icon: "Target", title: "Forecast", description: "Commit, best case, and pipeline forecasts grounded in real deal signals." },
    { icon: "DollarSign", title: "Deals", description: "Deal workspace with contacts, activities, documents, and next actions." },
    { icon: "BarChart", title: "Quota", description: "Quota attainment by rep, team, and segment with trend analysis." },
    { icon: "Users", title: "Contacts", description: "Unified contact view across CRM, email, calendar, and meetings." },
    { icon: "Activity", title: "Activities", description: "All sales activities — calls, emails, meetings — linked to deals and accounts." },
  ],
  metrics: [
    { label: "Pipeline Value", value: "Real-time" },
    { label: "Win Rate", value: "Tracked" },
    { label: "Forecast Accuracy", value: "Measured" },
  ],
};

const FINANCE: DomainLandingDefinition = {
  slug: "finance",
  title: "Finance",
  headline: "Revenue, expenses, and financial health — governed and reconciled.",
  description:
    "Financial operations from invoicing to forecasting — connected to the same Business Context that Sales, CS, and Operations depend on.",
  features: [
    { icon: "DollarSign", title: "Revenue", description: "ARR, MRR, expansion, and churn tracked against targets." },
    { icon: "FileText", title: "Invoices", description: "Invoice lifecycle from creation to payment with overdue tracking." },
    { icon: "TrendingUp", title: "Forecasting", description: "Revenue and expense forecasts grounded in pipeline and contract data." },
    { icon: "BarChart", title: "Budget", description: "Budget vs actuals by department, project, and cost center." },
    { icon: "Shield", title: "Compliance", description: "Financial compliance checks and audit trail." },
    { icon: "Activity", title: "Reports", description: "Automated financial reports with drill-down capability." },
  ],
};

const BUSINESSOPS: DomainLandingDefinition = {
  slug: "businessops",
  title: "Business Operations",
  headline: "Cross-functional operations — strategy to execution.",
  description:
    "The operations center for founders, COOs, and business leaders — connecting strategy, execution, and outcomes across every department.",
  features: [
    { icon: "Target", title: "Strategic Hub", description: "Company objectives, key results, and strategic initiatives in one view." },
    { icon: "Activity", title: "Operations Center", description: "Real-time operational health across all departments." },
    { icon: "Users", title: "Cross-Functional", description: "Sales, CS, Finance, Engineering — unified operational context." },
    { icon: "BarChart", title: "Business Intelligence", description: "Dashboards and analytics spanning all business domains." },
    { icon: "Shield", title: "Governance", description: "Policy compliance, approval workflows, and audit trails." },
    { icon: "Zap", title: "Automation", description: "Workflow automation for recurring operational processes." },
  ],
};

const MARKETING: DomainLandingDefinition = {
  slug: "marketing",
  title: "Marketing",
  headline: "Campaigns, content, and pipeline — governed by real outcomes.",
  description:
    "Marketing operations from campaign planning to pipeline attribution — connected to Sales and CS for full-funnel visibility.",
  features: [
    { icon: "Megaphone", title: "Campaigns", description: "Campaign planning, execution, and performance tracking." },
    { icon: "FileText", title: "Content", description: "Content library with performance metrics and engagement data." },
    { icon: "Users", title: "Leads", description: "Lead lifecycle from capture to qualification to handoff." },
    { icon: "BarChart", title: "Attribution", description: "Multi-touch attribution connecting marketing to pipeline." },
    { icon: "Activity", title: "Analytics", description: "Marketing analytics spanning channels, campaigns, and content." },
    { icon: "Globe", title: "Channels", description: "Email, social, blog, website — unified channel management." },
  ],
};

const PRODUCT_ENGINEERING: DomainLandingDefinition = {
  slug: "productengineering",
  title: "Product & Engineering",
  headline: "Roadmap to release — governed delivery.",
  description:
    "Product planning, engineering delivery, and release management — connected to customer feedback and business outcomes.",
  features: [
    { icon: "Map", title: "Roadmap", description: "Product roadmap with priorities, dependencies, and progress." },
    { icon: "Code", title: "Features", description: "Feature lifecycle from ideation to delivery to adoption." },
    { icon: "Zap", title: "Sprints", description: "Sprint planning, velocity tracking, and retrospective insights." },
    { icon: "Rocket", title: "Releases", description: "Release planning, deployment status, and rollback capability." },
    { icon: "AlertTriangle", title: "Incidents", description: "Incident management with root cause analysis and SLA tracking." },
    { icon: "BarChart", title: "Engineering Metrics", description: "Velocity, quality, and delivery metrics across teams." },
  ],
};

const SERVICE: DomainLandingDefinition = {
  slug: "service",
  title: "Service & Support",
  headline: "Customer issues, resolved and learned from.",
  description:
    "Ticket management, SLA compliance, customer satisfaction, and knowledge — connected to Account Success and Product for closed-loop resolution.",
  features: [
    { icon: "LifeBuoy", title: "Tickets", description: "Ticket lifecycle from intake to resolution with SLA tracking." },
    { icon: "HeartPulse", title: "CSAT", description: "Customer satisfaction scores tied to resolution quality." },
    { icon: "Shield", title: "SLA Compliance", description: "SLA monitoring with breach alerts and escalation paths." },
    { icon: "Book", title: "Knowledge", description: "Knowledge base with search, relevance scoring, and freshness." },
    { icon: "Activity", title: "Analytics", description: "Support analytics spanning volume, resolution time, and satisfaction." },
    { icon: "Users", title: "Team", description: "Agent workload, specialization, and performance tracking." },
  ],
};

const REVOPS: DomainLandingDefinition = {
  slug: "revops",
  title: "Revenue Operations",
  headline: "Revenue intelligence — pipeline to cash.",
  description:
    "Revenue operations spanning pipeline, forecast, quota, and cohort analysis — the connective tissue between Sales, Finance, and CS.",
  features: [
    { icon: "TrendingUp", title: "Pipeline", description: "Pipeline health, velocity, and conversion analysis." },
    { icon: "Target", title: "Forecast", description: "Multi-scenario forecasting with confidence intervals." },
    { icon: "BarChart", title: "Quota", description: "Quota planning, attainment tracking, and gap analysis." },
    { icon: "Users", title: "Cohorts", description: "Customer cohort analysis for retention and expansion patterns." },
    { icon: "Activity", title: "Metrics", description: "Revenue metrics spanning pipeline, conversion, and retention." },
    { icon: "Shield", title: "Decision Log", description: "Revenue decisions with rationale and outcome tracking." },
  ],
};

const PERSONAL: DomainLandingDefinition = {
  slug: "personal",
  title: "Personal",
  headline: "Your personal workspace — notes, knowledge, and focus.",
  description:
    "Private personal context that stays within your boundary. Notes, knowledge, brainstorming, and activity — never silently shared.",
  features: [
    { icon: "FileText", title: "Notes", description: "Personal notes linked to your work context." },
    { icon: "Book", title: "Knowledge", description: "Personal knowledge base with search and organization." },
    { icon: "Lightbulb", title: "Brainstorming", description: "Ideation sessions with AI-assisted exploration." },
    { icon: "Activity", title: "Activity", description: "Personal activity timeline and focus tracking." },
  ],
};

const FOUNDER: DomainLandingDefinition = {
  slug: "founder",
  title: "Founder",
  headline: "Company-wide context, from strategy to execution.",
  description:
    "The founder's view of the entire business \u2014 revenue, pipeline, team health, strategic priorities, and operational status in one governed workspace.",
  features: [
    { icon: "Target", title: "Strategic Priorities", description: "Company objectives and key results with progress tracking." },
    { icon: "BarChart", title: "Revenue", description: "Revenue, pipeline, and forecast at company level." },
    { icon: "Users", title: "Team Health", description: "Headcount, engagement, and attrition signals across departments." },
    { icon: "Activity", title: "Operations", description: "Cross-functional operational health in real time." },
    { icon: "Shield", title: "Governance", description: "Approval workflows, policy compliance, and audit trails." },
    { icon: "Zap", title: "Command Center", description: "Live signals, KPIs, and attention items requiring founder input." },
  ],
};

const HUMANRESOURCES: DomainLandingDefinition = {
  slug: "humanresources",
  title: "Human Resources",
  headline: "People operations \u2014 hiring, engagement, and compliance.",
  description:
    "Employee lifecycle from hiring to offboarding \u2014 connected to Finance for compensation, to Operations for headcount planning, and to the rest of the business for cross-functional visibility.",
  features: [
    { icon: "Users", title: "Employees", description: "Employee directory with roles, departments, and reporting lines." },
    { icon: "Target", title: "Open Positions", description: "Hiring pipeline with requisitions, candidates, and stage tracking." },
    { icon: "HeartPulse", title: "Engagement", description: "Employee engagement signals from surveys, reviews, and activity." },
    { icon: "Shield", title: "Compliance", description: "HR policy compliance, certifications, and regulatory tracking." },
    { icon: "BarChart", title: "Compensation", description: "Compensation bands, equity, and pay-equity analysis." },
    { icon: "Activity", title: "Onboarding", description: "Onboarding workflows with task tracking and completion signals." },
  ],
};

const LEGAL: DomainLandingDefinition = {
  slug: "legal",
  title: "Legal",
  headline: "Contracts, compliance, and risk \u2014 governed and traceable.",
  description:
    "Contract lifecycle, compliance tracking, risk registers, and regulatory obligations \u2014 connected to Finance for commercial terms and to Sales for deal support.",
  features: [
    { icon: "FileText", title: "Contracts", description: "Contract lifecycle from draft to execution to renewal." },
    { icon: "Shield", title: "Compliance", description: "Regulatory compliance tracking with obligation mapping." },
    { icon: "AlertTriangle", title: "Risk", description: "Risk register with severity, likelihood, and mitigation tracking." },
    { icon: "Book", title: "Regulatory", description: "Regulatory obligations and deadlines with evidence collection." },
    { icon: "Activity", title: "IP & Patents", description: "Intellectual property portfolio with filing and renewal tracking." },
    { icon: "Users", title: "Disputes", description: "Dispute and litigation tracking with status and resolution." },
  ],
};

const OPS: DomainLandingDefinition = {
  slug: "ops",
  title: "Operations",
  headline: "Operational infrastructure \u2014 systems, incidents, and security.",
  description:
    "IT and operational infrastructure management \u2014 systems health, incidents, security posture, and device management.",
  features: [
    { icon: "Activity", title: "Systems", description: "System health and uptime monitoring across infrastructure." },
    { icon: "AlertTriangle", title: "Incidents", description: "Incident management with severity, response, and resolution tracking." },
    { icon: "Shield", title: "Security", description: "Security posture, vulnerability tracking, and compliance." },
    { icon: "Code", title: "Devices", description: "Device inventory and management with compliance status." },
    { icon: "Globe", title: "Network", description: "Network monitoring with topology and performance metrics." },
    { icon: "FileText", title: "Certificates", description: "SSL/TLS certificate tracking with expiry and renewal alerts." },
  ],
};

const PRODUCT: DomainLandingDefinition = {
  slug: "product",
  title: "Product",
  headline: "Product strategy, roadmap, and adoption \u2014 governed delivery.",
  description:
    "Product planning from roadmap to feature adoption \u2014 connected to Engineering for delivery, to CS for customer feedback, and to Sales for market signals.",
  features: [
    { icon: "Map", title: "Roadmap", description: "Product roadmap with priorities, timelines, and dependencies." },
    { icon: "Code", title: "Features", description: "Feature lifecycle from ideation to delivery to adoption tracking." },
    { icon: "Rocket", title: "Releases", description: "Release planning, changelog, and deployment coordination." },
    { icon: "BarChart", title: "Adoption", description: "Feature adoption metrics connected to customer health." },
    { icon: "Lightbulb", title: "Feedback", description: "Customer feedback pipeline from CS, Sales, and direct channels." },
    { icon: "Target", title: "Priorities", description: "Priority scoring with business impact, effort, and urgency." },
  ],
};

const ENGINEERING: DomainLandingDefinition = {
  slug: "engineering",
  title: "Engineering",
  headline: "Delivery, sprints, and deployments \u2014 governed engineering.",
  description:
    "Engineering delivery from sprint planning to production deployment \u2014 connected to Product for roadmap alignment and to Support for incident response.",
  features: [
    { icon: "Zap", title: "Sprints", description: "Sprint planning, velocity tracking, and retrospective insights." },
    { icon: "Rocket", title: "Deployments", description: "Deployment pipeline with status, rollback, and release coordination." },
    { icon: "Code", title: "Code Reviews", description: "Pull request tracking with review status and quality signals." },
    { icon: "AlertTriangle", title: "Incidents", description: "Incident response with root cause analysis and SLA tracking." },
    { icon: "BarChart", title: "Velocity", description: "Engineering velocity, quality, and delivery metrics." },
    { icon: "Shield", title: "Reliability", description: "SLA/SLO tracking with error budgets and burn rate." },
  ],
};

const BUSINESS_INTELLIGENCE: DomainLandingDefinition = {
  slug: "business-intelligence",
  title: "Business Intelligence",
  headline: "Cross-domain analytics \u2014 every signal, one view.",
  description:
    "Business intelligence spanning every department \u2014 dashboards, reports, data exploration, and metric analysis in one governed workspace.",
  features: [
    { icon: "BarChart", title: "Dashboards", description: "Role-specific dashboards with real-time data and drill-down." },
    { icon: "FileText", title: "Reports", description: "Automated reports with scheduling, distribution, and archival." },
    { icon: "Activity", title: "Data Explorer", description: "Self-service data exploration with governed access controls." },
    { icon: "Globe", title: "Data Sources", description: "Connected data sources with freshness, quality, and lineage." },
    { icon: "Target", title: "Metrics", description: "Canonical metric definitions with calculation and attribution." },
    { icon: "Shield", title: "Governance", description: "Data governance with access policies and audit trails." },
  ],
};

const CAMPAIGNS: DomainLandingDefinition = {
  slug: "campaigns",
  title: "Campaigns",
  headline: "Campaign lifecycle \u2014 plan, execute, measure.",
  description:
    "Campaign planning, execution, and performance measurement \u2014 connected to Content for assets, to Sales for pipeline attribution, and to CS for customer engagement.",
  features: [
    { icon: "Megaphone", title: "Active Campaigns", description: "Running campaigns with status, reach, and engagement metrics." },
    { icon: "Zap", title: "Campaign Builder", description: "Campaign creation with audience targeting, scheduling, and A/B testing." },
    { icon: "FileText", title: "Content Library", description: "Campaign assets with version control and performance data." },
    { icon: "Globe", title: "Email", description: "Email campaign management with deliverability and engagement tracking." },
    { icon: "Users", title: "Social", description: "Social media campaign coordination with scheduling and analytics." },
    { icon: "BarChart", title: "Audience", description: "Audience segmentation with behavioral and demographic targeting." },
  ],
};

const KNOWLEDGE_MANAGEMENT: DomainLandingDefinition = {
  slug: "knowledge-management",
  title: "Knowledge Management",
  headline: "Institutional knowledge \u2014 captured, searchable, governed.",
  description:
    "Organizational knowledge from documents to policies \u2014 searchable, versioned, and connected to the teams and processes that depend on it.",
  features: [
    { icon: "Book", title: "Knowledge Hub", description: "Central knowledge repository with search and categorization." },
    { icon: "FileText", title: "Articles", description: "Knowledge articles with versioning, review, and publishing workflows." },
    { icon: "Shield", title: "Policies", description: "Policy documents with compliance tracking and acknowledgment." },
    { icon: "Activity", title: "Procedures", description: "Standard operating procedures with step-by-step guidance." },
    { icon: "Lightbulb", title: "Taxonomy", description: "Knowledge taxonomy with tagging, relationships, and discovery." },
    { icon: "Globe", title: "Distribution", description: "Knowledge distribution with access controls and delivery tracking." },
  ],
};

const BOOK_OF_RECORDS: DomainLandingDefinition = {
  slug: "book-of-records",
  title: "Book of Records",
  headline: "Every entity, every decision, every change \u2014 recorded.",
  description:
    "The authoritative record of business entities, decisions, episodes, and data lineage \u2014 the governed audit trail for everything that matters.",
  features: [
    { icon: "Book", title: "Entities", description: "Canonical entity registry with relationships and lifecycle state." },
    { icon: "FileText", title: "Decisions", description: "Decision log with rationale, context, and outcome tracking." },
    { icon: "Activity", title: "Episodes", description: "Business episodes with timeline, participants, and evidence." },
    { icon: "Shield", title: "Audit Trail", description: "Immutable audit trail for every change with who/what/when/why." },
    { icon: "Globe", title: "Data Lineage", description: "Data lineage from source through transformation to consumption." },
    { icon: "Lightbulb", title: "Learnings", description: "Institutional learnings captured from decisions and outcomes." },
  ],
};


// ── Surface Catalog ───────────────────────────────────────────────────────

export const SURFACE_CATALOG: Record<string, SurfaceDefinition> = {
  // Work domains
  founder: {
    class: "work-domain",
    host: "founder.spineworkspace.com",
    slug: "founder",
    projectionFamily: "founderops",
    landing: FOUNDER,
    description: "Founder \u2014 company-wide strategic view across all domains.",
  },
  cs: {
    class: "work-domain",
    host: "cs.spineworkspace.com",
    slug: "cs",
    projectionFamily: "account-success",
    landing: ACCOUNT_SUCCESS,
    description: "Customer Success \u2014 alias for Account Success.",
  },
  "account-success": {
    class: "work-domain",
    host: "account-success.spineworkspace.com",
    slug: "account-success",
    projectionFamily: "account-success",
    landing: ACCOUNT_SUCCESS,
    description: "Account Success — customer health, renewals, expansion, escalations.",
  },
  "technical-account-success": {
    class: "work-domain",
    host: "technical-account-success.spineworkspace.com",
    slug: "technical-account-success",
    projectionFamily: "account-success",
    landing: ACCOUNT_SUCCESS,
    description: "Technical Account Success — technical health, API usage, integrations.",
  },
  sales: {
    class: "work-domain",
    host: "sales.spineworkspace.com",
    slug: "sales",
    projectionFamily: "salesops",
    landing: SALES,
    description: "Sales — pipeline, forecast, deals, quota.",
  },
  operations: {
    class: "work-domain",
    host: "operations.spineworkspace.com",
    slug: "operations",
    projectionFamily: "bizops",
    landing: BUSINESSOPS,
    description: "Operations \u2014 cross-functional business operations.",
  },
  businessops: {
    class: "work-domain",
    host: "businessops.spineworkspace.com",
    slug: "businessops",
    projectionFamily: "bizops",
    landing: BUSINESSOPS,
    description: "Business Operations — cross-functional strategy to execution.",
  },
  finance: {
    class: "work-domain",
    host: "finance.spineworkspace.com",
    slug: "finance",
    projectionFamily: "finance",
    landing: FINANCE,
    description: "Finance — revenue, expenses, invoicing, forecasting.",
  },
  revops: {
    class: "work-domain",
    host: "revops.spineworkspace.com",
    slug: "revops",
    projectionFamily: "revops",
    landing: REVOPS,
    description: "Revenue Operations — pipeline to cash intelligence.",
  },
  marketing: {
    class: "work-domain",
    host: "marketing.spineworkspace.com",
    slug: "marketing",
    projectionFamily: "marketing",
    landing: MARKETING,
    description: "Marketing — campaigns, content, attribution.",
  },
  campaigns: {
    class: "work-domain",
    host: "campaigns.spineworkspace.com",
    slug: "campaigns",
    projectionFamily: "marketing",
    landing: CAMPAIGNS,
    description: "Campaigns \u2014 campaign lifecycle management.",
  },
  content: {
    class: "work-domain",
    host: "content.spineworkspace.com",
    slug: "content",
    projectionFamily: "marketing",
    landing: MARKETING,
    description: "Content — content operations within Marketing.",
  },
  service: {
    class: "work-domain",
    host: "service.spineworkspace.com",
    slug: "service",
    projectionFamily: "service",
    landing: SERVICE,
    description: "Service & Support — tickets, SLA, CSAT, knowledge.",
  },
  support: {
    class: "work-domain",
    host: "support.spineworkspace.com",
    slug: "support",
    projectionFamily: "service",
    landing: SERVICE,
    description: "Support — alias for Service domain.",
  },
  product: {
    class: "work-domain",
    host: "product.spineworkspace.com",
    slug: "product",
    projectionFamily: "product-engineering",
    landing: PRODUCT,
    description: "Product \u2014 roadmap, features, adoption, and feedback.",
  },
  engineering: {
    class: "work-domain",
    host: "engineering.spineworkspace.com",
    slug: "engineering",
    projectionFamily: "product-engineering",
    landing: ENGINEERING,
    description: "Engineering \u2014 sprints, deployments, code reviews, incidents.",
  },
  productengineering: {
    class: "work-domain",
    host: "productengineering.spineworkspace.com",
    slug: "productengineering",
    projectionFamily: "product-engineering",
    landing: PRODUCT_ENGINEERING,
    description: "Product & Engineering — roadmap, features, sprints, releases.",
  },
  "knowledge-management": {
    class: "work-domain",
    host: "knowledge-management.spineworkspace.com",
    slug: "knowledge-management",
    projectionFamily: "bizops",
    landing: KNOWLEDGE_MANAGEMENT,
    description: "Knowledge Management \u2014 institutional knowledge capture and search.",
  },
  personal: {
    class: "work-domain",
    host: "personal.spineworkspace.com",
    slug: "personal",
    projectionFamily: "personal",
    landing: PERSONAL,
    description: "Personal — private workspace, notes, knowledge.",
  },
  "business-intelligence": {
    class: "work-domain",
    host: "business-intelligence.spineworkspace.com",
    slug: "business-intelligence",
    projectionFamily: "bizops",
    landing: BUSINESS_INTELLIGENCE,
    description: "Business Intelligence \u2014 cross-domain analytics and reporting.",
  },
  "book-of-records": {
    class: "work-domain",
    host: "book-of-records.spineworkspace.com",
    slug: "book-of-records",
    projectionFamily: "bizops",
    landing: BOOK_OF_RECORDS,
    description: "Book of Records \u2014 entity registry, decisions, audit trail.",
  },
  humanresources: {
    class: "work-domain",
    host: "humanresources.spineworkspace.com",
    slug: "humanresources",
    projectionFamily: "bizops",
    landing: HUMANRESOURCES,
    description: "Human Resources — people operations (composed from Business Operations).",
  },
  legal: {
    class: "work-domain",
    host: "legal.spineworkspace.com",
    slug: "legal",
    projectionFamily: "procurement",
    landing: LEGAL,
    description: "Legal — contracts, compliance, procurement (composed from Procurement).",
  },
  founderops: {
    class: "work-domain",
    host: "founderops.spineworkspace.com",
    slug: "founderops",
    projectionFamily: "bizops",
    landing: FOUNDER,
    description: "Founder Operations — CEO/COO/CIO views (composed from Business Operations).",
  },
  ops: {
    class: "work-domain",
    host: "ops.spineworkspace.com",
    slug: "ops",
    projectionFamily: "it-admin",
    landing: OPS,
    description: "Operations — operational infrastructure (distinct from IT Admin).",
  },

  // Identity
  auth: {
    class: "identity",
    host: "auth.spineworkspace.com",
    slug: "auth",
    destination: "/login",
    description: "Authentication — Descope sign-up-or-in.",
  },

  // Activation
  onboarding: {
    class: "activation",
    host: "onboarding.spineworkspace.com",
    slug: "onboarding",
    destination: "/onboarding",
    description: "Onboarding — connect existing host environment.",
  },
  activation: {
    class: "activation",
    host: "activation.spineworkspace.com",
    slug: "activation",
    destination: "/onboarding",
    description: "Activation — alias for onboarding.",
  },

  // Platform
  connector: {
    class: "platform",
    host: "connector.spineworkspace.com",
    slug: "connector",
    destination: "/platform/integration-manager",
    description: "Connector management — connect and manage integrations.",
  },
  platform: {
    class: "platform",
    host: "platform.spineworkspace.com",
    slug: "platform",
    destination: "/platform",
    description: "Platform console — integration manager, capability manager, governance.",
  },
  mcp: {
    class: "platform",
    host: "mcp.spineworkspace.com",
    slug: "mcp",
    destination: "/platform/mcp-pool",
    description: "MCP Pool — managed MCP server routing.",
  },
  marketplace: {
    class: "platform",
    host: "marketplace.spineworkspace.com",
    slug: "marketplace",
    destination: "/marketplace",
    description: "Connector marketplace — discover and install capabilities.",
  },
  admin: {
    class: "platform",
    host: "admin.spineworkspace.com",
    slug: "admin",
    destination: "/admin",
    description: "Administration — organizations, users, roles, billing.",
  },

  // Internal
  docs: {
    class: "internal",
    host: "docs.spineworkspace.com",
    slug: "docs",
    destination: "/docs",
    description: "Documentation — developer and product docs.",
  },
  brandstore: {
    class: "internal",
    host: "brandstore.spineworkspace.com",
    slug: "brandstore",
    destination: "/brandstore",
    description: "Brand store — brand assets and templates.",
  },
  orgmemory: {
    class: "internal",
    host: "orgmemory.spineworkspace.com",
    slug: "orgmemory",
    destination: "/orgmemory",
    description: "Organizational memory — governed institutional knowledge.",
  },
  portfolio: {
    class: "internal",
    host: "portfolio.spineworkspace.com",
    slug: "portfolio",
    destination: "/portfolio",
    description: "Portfolio — project and initiative portfolio.",
  },
  changelog: {
    class: "internal",
    host: "changelog.spineworkspace.com",
    slug: "changelog",
    destination: "/changelog",
    description: "Changelog — release notes and change history.",
  },
  blog: {
    class: "internal",
    host: "blog.spineworkspace.com",
    slug: "blog",
    destination: "/blog",
    description: "Blog — product updates and insights.",
  },
};

// ── Helpers ───────────────────────────────────────────────────────────────

/** Resolve a slug to its surface definition. */
export function resolveSurface(slug: string): SurfaceDefinition | undefined {
  return SURFACE_CATALOG[slug];
}

/** Resolve a slug to its internal projection family. */
export function resolveProjectionFamily(slug: string): string | undefined {
  return SURFACE_CATALOG[slug]?.projectionFamily;
}

/** Get all work-domain surfaces. */
export function getWorkDomains(): SurfaceDefinition[] {
  return Object.values(SURFACE_CATALOG).filter((s) => s.class === "work-domain");
}

/** Get all surface slugs by class. */
export function getSurfacesByClass(cls: SurfaceClass): string[] {
  return Object.entries(SURFACE_CATALOG)
    .filter(([, v]) => v.class === cls)
    .map(([k]) => k);
}

/** Check if a slug is a valid work-domain surface. */
export function isWorkDomain(slug: string): boolean {
  return SURFACE_CATALOG[slug]?.class === "work-domain";
}

/** Check if a slug is a valid surface at all. */
export function isValidSurface(slug: string): boolean {
  return slug in SURFACE_CATALOG;
}
