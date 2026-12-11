/**
 * Workbench Config — role definitions.
 *
 * Frozen from the Workbench Matrix (July 17, 2026).
 * Each role defines its departmental modules, connected systems,
 * AI capabilities, and operational features.
 */

import type { RoleConfig, ModuleId } from "./types";

/**
 * Platform modules shared by all roles.
 * These are the platform control surfaces — NOT layers, NOT the Twin,
 * NOT sidebar destinations that open separate "workspaces".
 *
 * - integrations  → Integration Manager (connectors, sync, webhooks, schemas)
 * - configuration → Configuration Manager (tenant schema, depth matrix, policies)
 * - activation    → Activation Hub (onboarding completion, intelligence activation)
 * - governance    → Governance (approvals, audit, policy gates)
 * - continuity    → Continuity (memory, context)
 * - network-graphs → Network Graphs (Spine entity relationship graph)
 */
export const PLATFORM_MODULES: ModuleId[] = [
  "integrations",
  "configuration",
  "activation",
  "governance",
  "continuity",
  "network-graphs",
];

// ─── Founder (Customer Zero) ──────────────────────────────────────────────────

export const founderConfig: RoleConfig = {
  id: "founder",
  label: "Founder (Customer Zero)",
  shortLabel: "Founder",
  description: "Executive Console — Portfolio, Strategy, Org Health. Full platform access.",
  modules: [
    "home",
    "accounts",
    "contacts",
    "meetings",
    "docs",
    "tasks",
    "calendar",
    "risks",
    "expansion",
    "analytics",
    "pipeline",
    "knowledge-space",
    "projects",
    "notes",
    "team",
    ...PLATFORM_MODULES,
    "operations",
    "admin",
    "settings",
    "profile",
  ],
  connectorCategories: [
    "crm",
    "billing",
    "finance",
    "communication",
    "productivity",
    "project",
    "engineering",
    "analytics",
    "support",
  ],
  connectedSystems: [
    "salesforce",
    "hubspot",
    "zendesk",
    "slack",
    "gmail",
    "google-calendar",
    "google-analytics",
    "github",
    "jira",
    "stripe",
    "quickbooks",
    "notion",
    "linkedin",
  ],
  aiCapabilities: ["executive-twin", "cross-domain-intelligence", "predictive-insights"],
  operationalFeatures: ["governance", "continuity", "approvals", "kpis", "command-center"],
  mcpCapabilities: [
    "entity360.*",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "pipeline.*",
    "signals.*",
    "projects.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
    "admin.*",
    "billing.*",
    "connectors.*",
    "webhooks.*",
    "schemas.*",
  ],
  spineProjection: "founder",
  defaultRole: "admin",
};

// ─── Customer Success ─────────────────────────────────────────────────────────

export const customerSuccessConfig: RoleConfig = {
  id: "customer-success",
  label: "Customer Success",
  shortLabel: "CS",
  description: "Accounts, Contacts, Success Plans, Meetings, Risks, Renewals.",
  modules: [
    "home",
    "accounts",
    "contacts",
    "meetings",
    "docs",
    "tasks",
    "calendar",
    "risks",
    "expansion",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["crm", "support", "communication", "productivity", "analytics"],
  connectedSystems: [
    "salesforce",
    "hubspot",
    "gainsight",
    "slack",
    "gmail",
    "google-calendar",
    "intercom",
    "zendesk",
  ],
  aiCapabilities: ["risk-prediction", "next-best-action", "meeting-intelligence"],
  operationalFeatures: ["qbrs", "health-scores", "expansion", "renewals"],
  mcpCapabilities: [
    "entity360.account",
    "entity360.contact",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
    "signals.*",
  ],
  spineProjection: "cs",
  defaultRole: "business-ops",
};

// ─── Sales ────────────────────────────────────────────────────────────────────

export const salesConfig: RoleConfig = {
  id: "sales",
  label: "Sales",
  shortLabel: "Sales",
  description: "Pipeline, Opportunities, Accounts, Quotes.",
  modules: [
    "home",
    "pipeline",
    "accounts",
    "contacts",
    "meetings",
    "tasks",
    "calendar",
    "docs",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["crm", "communication", "productivity", "billing"],
  connectedSystems: [
    "salesforce",
    "hubspot",
    "outreach",
    "linkedin",
    "calendly",
    "gmail",
    "google-calendar",
  ],
  aiCapabilities: ["deal-intelligence", "forecasting", "opportunity-scoring"],
  operationalFeatures: ["pipeline-reviews", "forecasting", "approvals"],
  mcpCapabilities: [
    "entity360.account",
    "entity360.contact",
    "entity360.deal",
    "pipeline.*",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
  ],
  spineProjection: "sales",
  defaultRole: "sales",
};

// ─── Support ──────────────────────────────────────────────────────────────────

export const supportConfig: RoleConfig = {
  id: "support",
  label: "Support",
  shortLabel: "Support",
  description: "Tickets, Customers, Knowledge Base, Incidents.",
  modules: [
    "home",
    "accounts",
    "contacts",
    "tasks",
    "calendar",
    "knowledge-space",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["support", "communication", "productivity", "project"],
  connectedSystems: ["zendesk", "freshdesk", "jira", "slack", "intercom", "confluence"],
  aiCapabilities: ["case-summaries", "auto-classification", "suggested-resolution"],
  operationalFeatures: ["sla-tracking", "escalations", "incident-response"],
  mcpCapabilities: [
    "entity360.account",
    "entity360.contact",
    "entity360.ticket",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "calendar.*",
  ],
  spineProjection: "support",
  defaultRole: "business-ops",
};

// ─── Project Management ───────────────────────────────────────────────────────

export const projectManagementConfig: RoleConfig = {
  id: "project-management",
  label: "Project Management",
  shortLabel: "PM",
  description: "Projects, Tasks, Sprints, Roadmaps.",
  modules: [
    "home",
    "projects",
    "tasks",
    "docs",
    "meetings",
    "calendar",
    "knowledge-space",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["project", "engineering", "communication", "productivity"],
  connectedSystems: [
    "jira",
    "linear",
    "asana",
    "github",
    "notion",
    "confluence",
    "slack",
    "google-calendar",
  ],
  aiCapabilities: ["delivery-intelligence", "sprint-analysis"],
  operationalFeatures: ["resource-planning", "dependencies", "risks"],
  mcpCapabilities: [
    "entity360.project",
    "entity360.task",
    "projects.*",
    "tasks.*",
    "connections.*",
    "sync.*",
    "analytics.*",
    "knowledge.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
  ],
  spineProjection: "pm",
  defaultRole: "business-ops",
};

// ─── Marketing ────────────────────────────────────────────────────────────────

export const marketingConfig: RoleConfig = {
  id: "marketing",
  label: "Marketing",
  shortLabel: "Marketing",
  description: "Campaigns, Leads, Content, Analytics.",
  modules: ["home", "analytics", "contacts", "docs", "calendar", ...PLATFORM_MODULES],
  connectorCategories: ["marketing", "analytics", "communication", "productivity"],
  connectedSystems: [
    "hubspot",
    "google-analytics",
    "meta",
    "linkedin",
    "mailchimp",
    "notion",
    "google-drive",
  ],
  aiCapabilities: ["campaign-intelligence", "attribution", "content-assistant"],
  operationalFeatures: ["campaign-planning", "roi-analysis"],
  mcpCapabilities: [
    "entity360.campaign",
    "entity360.contact",
    "connections.*",
    "sync.*",
    "analytics.*",
    "knowledge.*",
    "calendar.*",
    "docs.*",
  ],
  spineProjection: "marketing",
  defaultRole: "business-ops",
};

// ─── Business Operations ──────────────────────────────────────────────────────

export const businessOperationsConfig: RoleConfig = {
  id: "business-operations",
  label: "Business Operations",
  shortLabel: "BizOps",
  description: "Operations, Processes, Workflows, KPIs.",
  modules: [
    "home",
    "projects",
    "accounts",
    "contacts",
    "meetings",
    "docs",
    "tasks",
    "calendar",
    "notes",
    "knowledge-space",
    "team",
    "pipeline",
    "risks",
    "expansion",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["crm", "project", "communication", "productivity", "finance", "hr"],
  connectedSystems: [
    "salesforce",
    "hubspot",
    "slack",
    "jira",
    "notion",
    "google-calendar",
    "gmail",
    "quickbooks",
    "bamboohr",
  ],
  aiCapabilities: ["operational-twin", "process-mining", "cross-domain-intelligence"],
  operationalFeatures: ["cross-functional-coordination", "approvals", "kpis"],
  mcpCapabilities: [
    "entity360.*",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "pipeline.*",
    "signals.*",
    "projects.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
  ],
  spineProjection: "bizops",
  defaultRole: "business-ops",
};

// ─── Technology ───────────────────────────────────────────────────────────────

export const technologyConfig: RoleConfig = {
  id: "technology",
  label: "Technology",
  shortLabel: "Tech",
  description: "Repositories, Services, APIs, Infrastructure.",
  modules: [
    "home",
    "projects",
    "tasks",
    "docs",
    "knowledge-space",
    "analytics",
    ...PLATFORM_MODULES,
  ],
  connectorCategories: ["engineering", "project", "communication", "productivity"],
  connectedSystems: [
    "github",
    "gitlab",
    "jira",
    "linear",
    "cloudflare",
    "kubernetes",
    "slack",
    "notion",
    "confluence",
  ],
  aiCapabilities: ["code-intelligence", "architecture-advisor"],
  operationalFeatures: ["deployments", "incident-response", "change-management"],
  mcpCapabilities: [
    "entity360.project",
    "entity360.task",
    "projects.*",
    "tasks.*",
    "connections.*",
    "sync.*",
    "analytics.*",
    "knowledge.*",
    "docs.*",
  ],
  spineProjection: "tech",
  defaultRole: "business-ops",
};

// ─── Human Resources ──────────────────────────────────────────────────────────

export const humanResourcesConfig: RoleConfig = {
  id: "human-resources",
  label: "Human Resources",
  shortLabel: "HR",
  description: "Employees, Hiring, Performance.",
  modules: ["home", "team", "tasks", "docs", "meetings", "analytics", ...PLATFORM_MODULES],
  connectorCategories: ["hr", "communication", "productivity"],
  connectedSystems: [
    "workday",
    "bamboohr",
    "greenhouse",
    "deel",
    "gusto",
    "slack",
    "google-calendar",
    "notion",
  ],
  aiCapabilities: ["talent-intelligence", "hiring-assistant"],
  operationalFeatures: ["reviews", "onboarding", "compliance"],
  mcpCapabilities: [
    "entity360.employee",
    "entity360.project",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "calendar.*",
    "docs.*",
    "meetings.*",
  ],
  spineProjection: "hr",
  defaultRole: "business-ops",
};

// ─── Finance ──────────────────────────────────────────────────────────────────

export const financeConfig: RoleConfig = {
  id: "finance",
  label: "Finance",
  shortLabel: "Finance",
  description: "Revenue, Expenses, Billing, Forecasting.",
  modules: ["home", "accounts", "docs", "analytics", ...PLATFORM_MODULES],
  connectorCategories: ["finance", "billing", "productivity", "crm"],
  connectedSystems: [
    "netsuite",
    "quickbooks",
    "xero",
    "stripe",
    "chargebee",
    "google-drive",
    "notion",
  ],
  aiCapabilities: ["financial-intelligence", "variance-analysis"],
  operationalFeatures: ["budgeting", "approvals", "close-process"],
  mcpCapabilities: [
    "entity360.account",
    "entity360.invoice",
    "entity360.subscription",
    "connections.*",
    "sync.*",
    "analytics.*",
    "knowledge.*",
    "docs.*",
  ],
  spineProjection: "finance",
  defaultRole: "business-ops",
};

// ─── Legal ────────────────────────────────────────────────────────────────────

export const legalConfig: RoleConfig = {
  id: "legal",
  label: "Legal",
  shortLabel: "Legal",
  description: "Contracts, Policies, Compliance.",
  modules: ["home", "docs", "tasks", "analytics", ...PLATFORM_MODULES],
  connectorCategories: ["security", "productivity", "communication"],
  connectedSystems: ["docusign", "ironclad", "google-drive", "notion", "confluence"],
  aiCapabilities: ["contract-intelligence", "clause-review"],
  operationalFeatures: ["approvals", "compliance"],
  mcpCapabilities: [
    "entity360.contract",
    "connections.*",
    "sync.*",
    "tasks.*",
    "analytics.*",
    "knowledge.*",
    "docs.*",
  ],
  spineProjection: "legal",
  defaultRole: "business-ops",
};

// ─── Personal ─────────────────────────────────────────────────────────────────

export const personalConfig: RoleConfig = {
  id: "personal",
  label: "Personal",
  shortLabel: "Personal",
  description: "Tasks, Calendar, Notes, Goals.",
  modules: ["tasks", "calendar", "notes", "knowledge-space", ...PLATFORM_MODULES],
  connectorCategories: ["productivity", "communication"],
  connectedSystems: [
    "gmail",
    "google-calendar",
    "notion",
    "obsidian",
    "todoist",
    "ticktick",
    "readwise",
  ],
  aiCapabilities: ["personal-twin", "daily-briefing"],
  operationalFeatures: ["personal-productivity"],
  mcpCapabilities: ["tasks.*", "calendar.*", "knowledge.*", "connections.*"],
  spineProjection: "personal",
  defaultRole: "developer",
};
