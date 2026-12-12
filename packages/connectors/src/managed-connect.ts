/**
 * How a person connects each managed connector (ADR-2026-11-15-01).
 *
 * Composio is the default broker for a person's own connections. A connector
 * connects in one click when its Composio toolkit has a managed auth config,
 * asks for the person's own key when the toolkit takes a user credential, and
 * stays unavailable until an auth config is provisioned for it.
 *
 * MANAGED_CONNECT_METHODS mirrors the generated COMPOSIO_TOOLKITS list
 * (scripts/composio/provision.mjs). It is a small table so catalog views do not
 * load the ~1,500-toolkit list; managed-connect.test.ts fails when the two
 * disagree, so refresh this table whenever that list is regenerated.
 */

import type { ComposioConnectTier } from "./composio-toolkits";

export type ManagedConnectMethod = ComposioConnectTier | "unavailable";

/** Managed connector ids whose Composio toolkit slug differs from the id. */
export const MANAGED_CONNECTOR_COMPOSIO_SLUGS: Readonly<Record<string, string>> = {
  "microsoft-teams": "microsoft_teams",
  "google-calendar": "googlecalendar",
  "google-analytics": "google_analytics",
  "google-drive": "googledrive",
  "google-sheets": "googlesheets",
  onedrive: "one_drive",
  "dynamics-365": "dynamics365",
  sharepoint: "share_point",
  "new-relic": "new_relic",
};

/** How each of the 100 managed connectors connects today, keyed by managed id. */
export const MANAGED_CONNECT_METHODS: Readonly<Record<string, ManagedConnectMethod>> = {
  salesforce: "managed",
  pipedrive: "user-credential",
  "zoho-crm": "unavailable",
  zendesk: "managed",
  intercom: "managed",
  helpscout: "unavailable",
  front: "user-credential",
  kustomer: "unavailable",
  slack: "managed",
  "microsoft-teams": "managed",
  zoom: "managed",
  discord: "managed",
  gmail: "managed",
  outlook: "managed",
  "google-calendar": "managed",
  mailchimp: "managed",
  marketo: "unavailable",
  quickbooks: "managed",
  xero: "unavailable",
  freshbooks: "managed",
  stripe: "managed",
  vyapar: "unavailable",
  "google-analytics": "managed",
  tableau: "user-credential",
  github: "managed",
  gitlab: "managed",
  bitbucket: "managed",
  jira: "managed",
  linear: "managed",
  notion: "managed",
  "google-drive": "managed",
  "google-sheets": "managed",
  dropbox: "managed",
  onedrive: "managed",
  airtable: "managed",
  calendly: "managed",
  shopify: "unavailable",
  bigcommerce: "unavailable",
  workday: "unavailable",
  bamboohr: "user-credential",
  greenhouse: "managed",
  lever: "user-credential",
  gusto: "unavailable",
  rippling: "user-credential",
  deel: "unavailable",
  lattice: "unavailable",
  copper: "user-credential",
  attio: "managed",
  outreach: "unavailable",
  gong: "managed",
  apollo: "user-credential",
  "dynamics-365": "managed",
  asana: "managed",
  monday: "managed",
  trello: "managed",
  clickup: "managed",
  basecamp: "managed",
  confluence: "managed",
  "azure-devops": "unavailable",
  klaviyo: "user-credential",
  webflow: "user-credential",
  linkedin: "managed",
  canva: "managed",
  gorgias: "managed",
  servicenow: "user-credential",
  netsuite: "unavailable",
  brex: "user-credential",
  expensify: "unavailable",
  "bill-com": "unavailable",
  sage: "unavailable",
  ramp: "unavailable",
  box: "managed",
  coda: "user-credential",
  sharepoint: "managed",
  figma: "managed",
  miro: "managed",
  docusign: "unavailable",
  typeform: "managed",
  snowflake: "unavailable",
  databricks: "user-credential",
  looker: "unavailable",
  "power-bi": "unavailable",
  okta: "unavailable",
  workos: "user-credential",
  datadog: "user-credential",
  sentry: "managed",
  pagerduty: "managed",
  circleci: "user-credential",
  cloudflare: "user-credential",
  grafana: "user-credential",
  "new-relic": "user-credential",
  postman: "user-credential",
  todoist: "managed",
  harvest: "managed",
  egnyte: "unavailable",
  zoominfo: "unavailable",
  salesloft: "unavailable",
  n8n: "unavailable",
  netlify: "unavailable",
  "microsoft-365": "unavailable",
};

/** How a managed connector connects. Unknown ids are unavailable. */
export function managedConnectMethod(id: string): ManagedConnectMethod {
  return MANAGED_CONNECT_METHODS[id] ?? "unavailable";
}

/** Composio toolkit slug that connects a managed id, or null while it is unavailable. */
export function managedConnectorComposioSlug(id: string): string | null {
  return managedConnectMethod(id) === "unavailable"
    ? null
    : (MANAGED_CONNECTOR_COMPOSIO_SLUGS[id] ?? id);
}
