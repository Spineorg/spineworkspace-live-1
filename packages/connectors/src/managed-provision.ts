/**
 * The 100 connectors the platform provisions through the managed-provider
 * plane. Credentials stay with that plane. HubSpot is excluded: it uses its
 * own authority path and is not a generic managed OAuth provider.
 */

import type { Department, Industry } from "./catalog-types";

export type ManagedConnectorCategory =
  | "AI"
  | "Analytics"
  | "Commerce"
  | "Communication"
  | "Content"
  | "Data"
  | "Developer"
  | "Productivity"
  | "Other";

/** Business domain a managed connector belongs to; the grouping people browse by. */
export type ManagedConnectorDomain =
  | "crm"
  | "support"
  | "communication"
  | "productivity"
  | "marketing"
  | "finance"
  | "analytics"
  | "engineering"
  | "commerce"
  | "hr"
  | "legal"
  | "data";

/** Display order and labels for the managed catalog's business domains. */
export const MANAGED_CONNECTOR_DOMAINS: readonly { id: ManagedConnectorDomain; label: string }[] = [
  { id: "crm", label: "CRM & Sales" },
  { id: "support", label: "Support" },
  { id: "communication", label: "Communication" },
  { id: "productivity", label: "Productivity" },
  { id: "marketing", label: "Marketing" },
  { id: "finance", label: "Finance" },
  { id: "analytics", label: "Analytics" },
  { id: "engineering", label: "Engineering" },
  { id: "commerce", label: "Commerce" },
  { id: "hr", label: "HR & People" },
  { id: "legal", label: "Legal" },
  { id: "data", label: "Data Platforms" },
];

export interface ManagedConnectorProvision {
  id: string;
  name: string;
  description: string;
  category: ManagedConnectorCategory;
  domain: ManagedConnectorDomain;
  departments: Department[];
  industries: Industry[];
}

const saas: Industry[] = ["SaaS / Technology"];
const services: Industry[] = ["Professional Services"];
const retail: Industry[] = ["Retail / Commerce"];

export const MANAGED_CONNECTOR_PROVISION: readonly ManagedConnectorProvision[] = [
  { id: "salesforce", name: "Salesforce", description: "CRM accounts, contacts, and opportunities.", category: "Other", domain: "crm", departments: ["Sales", "RevOps"], industries: saas },
  { id: "pipedrive", name: "Pipedrive", description: "Pipeline deals, contacts, and activities.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "zoho-crm", name: "Zoho CRM", description: "Leads, accounts, and deals.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "zendesk", name: "Zendesk", description: "Support tickets, users, and organizations.", category: "Other", domain: "support", departments: ["Support"], industries: saas },
  { id: "intercom", name: "Intercom", description: "Conversations, contacts, and articles.", category: "Communication", domain: "communication", departments: ["Support", "Customer Success"], industries: saas },
  { id: "helpscout", name: "Help Scout", description: "Shared inbox conversations and customers.", category: "Other", domain: "support", departments: ["Support"], industries: saas },
  { id: "front", name: "Front", description: "Shared inbox and customer messages.", category: "Communication", domain: "communication", departments: ["Support"], industries: saas },
  { id: "kustomer", name: "Kustomer", description: "Customer conversations and timelines.", category: "Other", domain: "support", departments: ["Support", "Customer Success"], industries: saas },
  { id: "slack", name: "Slack", description: "Channels, messages, and workspace alerts.", category: "Communication", domain: "communication", departments: ["Sales", "Support", "Engineering"], industries: saas },
  { id: "microsoft-teams", name: "Microsoft Teams", description: "Team chats, meetings, and channels.", category: "Communication", domain: "communication", departments: ["Engineering", "Support"], industries: saas },
  { id: "zoom", name: "Zoom", description: "Meetings, webinars, and recordings.", category: "Communication", domain: "communication", departments: ["Sales", "Customer Success"], industries: saas },
  { id: "discord", name: "Discord", description: "Community servers, channels, and messages.", category: "Communication", domain: "communication", departments: ["Marketing", "Support"], industries: saas },
  { id: "gmail", name: "Gmail", description: "Mailbox threads and customer email.", category: "Communication", domain: "communication", departments: ["Sales", "Support"], industries: saas },
  { id: "outlook", name: "Microsoft Outlook", description: "Mailbox, calendar, and contacts.", category: "Communication", domain: "communication", departments: ["Sales", "Support"], industries: services },
  { id: "google-calendar", name: "Google Calendar", description: "Events and scheduling.", category: "Productivity", domain: "productivity", departments: ["Sales", "Customer Success"], industries: saas },
  { id: "mailchimp", name: "Mailchimp", description: "Campaigns, audiences, and email activity.", category: "Content", domain: "marketing", departments: ["Marketing"], industries: retail },
  { id: "marketo", name: "Marketo", description: "Marketing programs, leads, and campaigns.", category: "Content", domain: "marketing", departments: ["Marketing", "RevOps"], industries: saas },
  { id: "quickbooks", name: "QuickBooks", description: "Invoices, payments, and customers.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "xero", name: "Xero", description: "Invoices, contacts, and accounting activity.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "freshbooks", name: "Freshbooks", description: "Invoices, expenses, and clients.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "stripe", name: "Stripe", description: "Payments, customers, and subscriptions.", category: "Commerce", domain: "finance", departments: ["Finance", "RevOps"], industries: saas },
  { id: "vyapar", name: "Vyapar", description: "Invoices and small-business books.", category: "Commerce", domain: "finance", departments: ["Finance"], industries: retail },
  { id: "google-analytics", name: "Google Analytics 4", description: "Traffic, conversions, and audiences.", category: "Analytics", domain: "analytics", departments: ["Marketing", "Product"], industries: saas },
  { id: "tableau", name: "Tableau", description: "Dashboards and workbook data.", category: "Analytics", domain: "analytics", departments: ["RevOps", "Finance"], industries: saas },
  { id: "github", name: "GitHub", description: "Repositories, issues, and pull requests.", category: "Developer", domain: "engineering", departments: ["Engineering", "Product"], industries: saas },
  { id: "gitlab", name: "GitLab", description: "Repositories, merge requests, and pipelines.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "bitbucket", name: "Bitbucket", description: "Repositories and pull requests.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "jira", name: "Jira", description: "Issues, projects, and sprints.", category: "Developer", domain: "engineering", departments: ["Engineering", "Product"], industries: saas },
  { id: "linear", name: "Linear", description: "Issues, projects, and cycles.", category: "Developer", domain: "engineering", departments: ["Engineering", "Product"], industries: saas },
  { id: "notion", name: "Notion", description: "Pages, databases, and workspace docs.", category: "Productivity", domain: "productivity", departments: ["Product", "Engineering"], industries: saas },
  { id: "google-drive", name: "Google Drive", description: "Files, folders, and shared drives.", category: "Productivity", domain: "productivity", departments: ["Product", "Legal"], industries: saas },
  { id: "google-sheets", name: "Google Sheets", description: "Spreadsheets and operational tables.", category: "Productivity", domain: "productivity", departments: ["RevOps", "Finance"], industries: saas },
  { id: "dropbox", name: "Dropbox", description: "Files and shared folders.", category: "Productivity", domain: "productivity", departments: ["Product", "Legal"], industries: services },
  { id: "onedrive", name: "Microsoft OneDrive", description: "Files and Microsoft 365 documents.", category: "Productivity", domain: "productivity", departments: ["Product", "Legal"], industries: services },
  { id: "airtable", name: "Airtable", description: "Bases, tables, and records.", category: "Productivity", domain: "productivity", departments: ["RevOps", "Product"], industries: saas },
  { id: "calendly", name: "Calendly", description: "Scheduling, event types, and invitees.", category: "Productivity", domain: "productivity", departments: ["Sales"], industries: saas },
  { id: "shopify", name: "Shopify", description: "Orders, customers, and products.", category: "Commerce", domain: "commerce", departments: ["Sales", "Marketing"], industries: retail },
  { id: "bigcommerce", name: "BigCommerce", description: "Catalog, orders, and customers.", category: "Commerce", domain: "commerce", departments: ["Sales"], industries: retail },
  { id: "workday", name: "Workday", description: "Workers, organizations, and HR records.", category: "Other", domain: "hr", departments: ["HR"], industries: services },
  { id: "bamboohr", name: "BambooHR", description: "Employees, time off, and org records.", category: "Other", domain: "hr", departments: ["HR"], industries: saas },
  { id: "greenhouse", name: "Greenhouse", description: "Jobs, candidates, and interviews.", category: "Other", domain: "hr", departments: ["HR"], industries: saas },
  { id: "lever", name: "Lever", description: "Candidates, postings, and interviews.", category: "Other", domain: "hr", departments: ["HR"], industries: saas },
  { id: "gusto", name: "Gusto", description: "Payroll, benefits, and employee records.", category: "Other", domain: "hr", departments: ["HR", "Finance"], industries: saas },
  { id: "rippling", name: "Rippling", description: "Employees, devices, and payroll records.", category: "Other", domain: "hr", departments: ["HR"], industries: saas },
  { id: "deel", name: "Deel", description: "Contracts, invoices, and contractor records.", category: "Other", domain: "hr", departments: ["HR", "Finance"], industries: saas },
  { id: "lattice", name: "Lattice", description: "Reviews, goals, and engagement records.", category: "Other", domain: "hr", departments: ["HR"], industries: saas },
  { id: "copper", name: "Copper", description: "CRM people, companies, and opportunities.", category: "Other", domain: "crm", departments: ["Sales"], industries: services },
  { id: "attio", name: "Attio", description: "CRM people, companies, and lists.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "outreach", name: "Outreach", description: "Sequences, prospects, and sales activity.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "gong", name: "Gong", description: "Call recordings and conversation activity.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "apollo", name: "Apollo", description: "Contacts, accounts, and sequences.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "dynamics-365", name: "Dynamics 365", description: "CRM accounts, contacts, and opportunities.", category: "Other", domain: "crm", departments: ["Sales", "Service Operations"], industries: services },
  { id: "asana", name: "Asana", description: "Tasks, projects, and portfolios.", category: "Productivity", domain: "productivity", departments: ["Product", "Marketing"], industries: saas },
  { id: "monday", name: "monday.com", description: "Boards, items, and workspaces.", category: "Productivity", domain: "productivity", departments: ["Product", "RevOps"], industries: saas },
  { id: "trello", name: "Trello", description: "Boards, lists, and cards.", category: "Productivity", domain: "productivity", departments: ["Product"], industries: saas },
  { id: "clickup", name: "ClickUp", description: "Tasks, spaces, and docs.", category: "Productivity", domain: "productivity", departments: ["Product", "Engineering"], industries: saas },
  { id: "basecamp", name: "Basecamp", description: "Projects, messages, and to-dos.", category: "Productivity", domain: "productivity", departments: ["Product"], industries: services },
  { id: "confluence", name: "Confluence", description: "Spaces, pages, and team documentation.", category: "Content", domain: "productivity", departments: ["Product", "Engineering"], industries: saas },
  { id: "azure-devops", name: "Azure DevOps", description: "Work items, repositories, and pipelines.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "klaviyo", name: "Klaviyo", description: "Profiles, lists, and campaigns.", category: "Content", domain: "marketing", departments: ["Marketing"], industries: retail },
  { id: "webflow", name: "Webflow", description: "Sites, collections, and form submissions.", category: "Content", domain: "marketing", departments: ["Marketing", "Product"], industries: saas },
  { id: "linkedin", name: "LinkedIn", description: "Organization pages and published posts.", category: "Content", domain: "marketing", departments: ["Marketing", "Sales"], industries: saas },
  { id: "canva", name: "Canva", description: "Designs, brand templates, and folders.", category: "Content", domain: "marketing", departments: ["Marketing"], industries: saas },
  { id: "gorgias", name: "Gorgias", description: "Support tickets and customer conversations.", category: "Other", domain: "support", departments: ["Support"], industries: retail },
  { id: "servicenow", name: "ServiceNow", description: "Incidents, requests, and service records.", category: "Other", domain: "support", departments: ["Support", "Service Operations"], industries: services },
  { id: "netsuite", name: "NetSuite", description: "Customers, invoices, and financial records.", category: "Other", domain: "finance", departments: ["Finance"], industries: saas },
  { id: "brex", name: "Brex", description: "Cards, expenses, and transactions.", category: "Other", domain: "finance", departments: ["Finance"], industries: saas },
  { id: "expensify", name: "Expensify", description: "Expenses, reports, and reimbursements.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "bill-com", name: "Bill.com", description: "Bills, vendors, and payments.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "sage", name: "Sage", description: "Invoices, contacts, and accounting activity.", category: "Other", domain: "finance", departments: ["Finance"], industries: services },
  { id: "ramp", name: "Ramp", description: "Cards, bills, and spend records.", category: "Other", domain: "finance", departments: ["Finance"], industries: saas },
  { id: "box", name: "Box", description: "Files, folders, and shared content.", category: "Productivity", domain: "productivity", departments: ["Legal", "Product"], industries: services },
  { id: "coda", name: "Coda", description: "Docs, tables, and automations.", category: "Productivity", domain: "productivity", departments: ["Product", "RevOps"], industries: saas },
  { id: "sharepoint", name: "SharePoint", description: "Sites, document libraries, and lists.", category: "Productivity", domain: "productivity", departments: ["Legal", "Product"], industries: services },
  { id: "figma", name: "Figma", description: "Files, projects, and design comments.", category: "Content", domain: "productivity", departments: ["Product"], industries: saas },
  { id: "miro", name: "Miro", description: "Boards and collaborative workspace items.", category: "Productivity", domain: "productivity", departments: ["Product"], industries: saas },
  { id: "docusign", name: "Docusign", description: "Envelopes, templates, and agreement status.", category: "Other", domain: "legal", departments: ["Legal", "Sales"], industries: services },
  { id: "typeform", name: "Typeform", description: "Forms and response records.", category: "Content", domain: "marketing", departments: ["Marketing", "Product"], industries: saas },
  { id: "snowflake", name: "Snowflake", description: "Warehouse databases, schemas, and tables.", category: "Data", domain: "data", departments: ["RevOps", "Engineering"], industries: saas },
  { id: "databricks", name: "Databricks", description: "Lakehouse catalogs, jobs, and notebooks.", category: "Data", domain: "data", departments: ["Engineering", "Product"], industries: saas },
  { id: "looker", name: "Looker", description: "Looks, dashboards, and explores.", category: "Analytics", domain: "analytics", departments: ["RevOps", "Finance"], industries: saas },
  { id: "power-bi", name: "Power BI", description: "Reports, datasets, and dashboards.", category: "Analytics", domain: "analytics", departments: ["Finance", "RevOps"], industries: services },
  { id: "okta", name: "Okta", description: "Users, groups, and identity applications.", category: "Developer", domain: "engineering", departments: ["Engineering", "HR"], industries: saas },
  { id: "workos", name: "WorkOS", description: "Directories, SSO connections, and events.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "datadog", name: "Datadog", description: "Monitors, dashboards, and service signals.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "sentry", name: "Sentry", description: "Projects, issues, and release health.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "pagerduty", name: "PagerDuty", description: "Incidents, services, and on-call schedules.", category: "Developer", domain: "engineering", departments: ["Engineering", "Support"], industries: saas },
  { id: "circleci", name: "CircleCI", description: "Pipelines, workflows, and build status.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "cloudflare", name: "Cloudflare", description: "Zones, deployments, and account resources.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "grafana", name: "Grafana", description: "Dashboards, alerts, and data sources.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "new-relic", name: "New Relic", description: "Applications, alerts, and service signals.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "postman", name: "Postman", description: "Collections, workspaces, and API definitions.", category: "Developer", domain: "engineering", departments: ["Engineering"], industries: saas },
  { id: "todoist", name: "Todoist", description: "Tasks, projects, and personal work lists.", category: "Productivity", domain: "productivity", departments: ["Product"], industries: saas },
  { id: "harvest", name: "Harvest", description: "Time entries, projects, and invoices.", category: "Other", domain: "finance", departments: ["Finance", "Service Operations"], industries: services },
  { id: "egnyte", name: "Egnyte", description: "Files, folders, and content governance.", category: "Productivity", domain: "productivity", departments: ["Legal"], industries: services },
  { id: "zoominfo", name: "ZoomInfo", description: "Companies, contacts, and intent records.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "salesloft", name: "Salesloft", description: "Cadences, people, and sales activity.", category: "Other", domain: "crm", departments: ["Sales"], industries: saas },
  { id: "n8n", name: "n8n", description: "Workflows and execution records.", category: "Developer", domain: "engineering", departments: ["Engineering", "RevOps"], industries: saas },
  { id: "netlify", name: "Netlify", description: "Sites, deploys, and form submissions.", category: "Developer", domain: "engineering", departments: ["Engineering", "Marketing"], industries: saas },
  { id: "microsoft-365", name: "Microsoft 365", description: "Users, mail, and workplace files.", category: "Productivity", domain: "productivity", departments: ["HR", "Product"], industries: services },
];

/**
 * Transitional seed catalog ids that name the same provider as a managed id
 * under an older spelling. The seed keeps its existing row for these.
 */
export const MANAGED_CONNECTOR_SEED_ALIASES: Readonly<Record<string, string>> = {
  "zoho-crm": "zoho_crm",
  "microsoft-teams": "microsoft_teams",
  "google-analytics": "google_analytics",
  monday: "monday_com",
};

/** Row the transitional catalog seeds write for a managed registration. */
export interface ManagedConnectorSeedRow {
  id: string;
  name: string;
  category: string;
  provider: string;
  auth_type: "oauth2";
  status: "beta";
  description: string;
  supported_entities: string[];
  capabilities: string[];
  connection_plane: "managed";
}

/**
 * Seed rows for the managed registrations a seed catalog does not already
 * list. Derived from MANAGED_CONNECTOR_PROVISION so the managed list is
 * written once. Rows are `beta`: provisioned, not production-verified.
 */
export function managedConnectorSeedRows(existingIds: Iterable<string>): ManagedConnectorSeedRow[] {
  const existing = new Set(existingIds);
  return MANAGED_CONNECTOR_PROVISION.filter(
    (entry) =>
      !existing.has(entry.id) && !existing.has(MANAGED_CONNECTOR_SEED_ALIASES[entry.id] ?? entry.id)
  ).map((entry) => ({
    id: entry.id,
    name: entry.name,
    category: entry.domain,
    provider: entry.id,
    auth_type: "oauth2",
    status: "beta",
    description: entry.description,
    supported_entities: [entry.name],
    capabilities: ["read_entities"],
    connection_plane: "managed",
  }));
}
