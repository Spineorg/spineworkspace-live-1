/**
 * App marks come from the Simple Icons CDN.
 * Salesforce Lightning is the work-record plane.
 * MuleSoft Anypoint is the API-led connection plane.
 * A catalog entry is not a live connection.
 */

/** Pinned Simple Icons release. Later releases drop Salesforce, MuleSoft, and other marks. */
export const APP_LOGO_CDN = "https://cdn.jsdelivr.net/npm/simple-icons@15.22.0/icons";
/** Favicon CDN for catalog apps that Simple Icons does not publish. */
export const APP_FAVICON_CDN = "https://www.google.com/s2/favicons";

export type ApiLayer = "experience" | "process" | "system";

export interface CatalogApp {
  id: string;
  name: string;
  /** Simple Icons slug. Present when that release publishes the mark. */
  slug?: string;
  /** Public site used by the favicon CDN when no Simple Icons slug exists. */
  domain?: string;
  layer?: ApiLayer;
}

export const DESIGN_PLANES = [
  {
    id: "salesforce",
    name: "Salesforce",
    slug: "salesforce",
  },
  {
    id: "mulesoft",
    name: "MuleSoft",
    slug: "mulesoft",
  },
] as const satisfies readonly CatalogApp[];

export const API_LAYERS: readonly { id: ApiLayer; title: string; body: string }[] = [
  {
    id: "experience",
    title: "Experience API",
    body: "The app a person opens.",
  },
  {
    id: "process",
    title: "Process API",
    body: "The step that prepares work.",
  },
  {
    id: "system",
    title: "System API",
    body: "The system that owns the record.",
  },
];

/** Catalog apps the platform can connect. Logos resolve on the app icon CDN. */
export const PLATFORM_APPS: readonly CatalogApp[] = [
  { id: "gmail", name: "Gmail", slug: "gmail", layer: "experience" },
  { id: "outlook", name: "Outlook", domain: "outlook.live.com", layer: "experience" },
  { id: "slack", name: "Slack", slug: "slack", layer: "experience" },
  { id: "microsoft-teams", name: "Microsoft Teams", domain: "teams.microsoft.com", layer: "experience" },
  { id: "zoom", name: "Zoom", slug: "zoom", layer: "experience" },
  { id: "discord", name: "Discord", slug: "discord", layer: "experience" },
  { id: "whatsapp-business", name: "WhatsApp Business", slug: "whatsapp", layer: "experience" },
  { id: "intercom", name: "Intercom", slug: "intercom", layer: "experience" },
  { id: "front", name: "Front", domain: "front.com", layer: "experience" },
  { id: "calendly", name: "Calendly", slug: "calendly", layer: "experience" },
  { id: "google-calendar", name: "Google Calendar", slug: "googlecalendar", layer: "experience" },

  { id: "jira", name: "Jira", slug: "jira", layer: "process" },
  { id: "linear", name: "Linear", slug: "linear", layer: "process" },
  { id: "github", name: "GitHub", slug: "github", layer: "process" },
  { id: "gitlab", name: "GitLab", slug: "gitlab", layer: "process" },
  { id: "bitbucket", name: "Bitbucket", slug: "bitbucket", layer: "process" },
  { id: "zendesk", name: "Zendesk", slug: "zendesk", layer: "process" },
  { id: "helpscout", name: "Help Scout", slug: "helpscout", layer: "process" },
  { id: "freshdesk", name: "Freshdesk", domain: "freshworks.com", layer: "process" },
  { id: "kustomer", name: "Kustomer", domain: "kustomer.com", layer: "process" },
  { id: "notion", name: "Notion", slug: "notion", layer: "process" },
  { id: "hubspot-marketing", name: "HubSpot Marketing", slug: "hubspot", layer: "process" },
  { id: "mailchimp", name: "Mailchimp", slug: "mailchimp", layer: "process" },
  { id: "marketo", name: "Marketo", domain: "marketo.com", layer: "process" },
  { id: "braze", name: "Braze", domain: "braze.com", layer: "process" },
  { id: "sendgrid", name: "SendGrid", slug: "sendgrid", layer: "process" },
  { id: "customer-io", name: "Customer.io", domain: "customer.io", layer: "process" },
  { id: "segment", name: "Segment", domain: "segment.com", layer: "process" },
  { id: "twilio", name: "Twilio", slug: "twilio", layer: "process" },
  { id: "openai", name: "OpenAI", slug: "openai", layer: "process" },
  { id: "anthropic", name: "Claude", slug: "anthropic", layer: "process" },
  { id: "cohere", name: "Cohere", domain: "cohere.com", layer: "process" },
  { id: "perplexity", name: "Perplexity", slug: "perplexity", layer: "process" },
  { id: "kimi", name: "Kimi", domain: "kimi.com", layer: "process" },

  { id: "salesforce", name: "Salesforce", slug: "salesforce", layer: "system" },
  { id: "hubspot", name: "HubSpot", slug: "hubspot", layer: "system" },
  { id: "pipedrive", name: "Pipedrive", domain: "pipedrive.com", layer: "system" },
  { id: "zoho-crm", name: "Zoho CRM", slug: "zoho", layer: "system" },
  { id: "freshsales", name: "Freshsales", domain: "freshworks.com", layer: "system" },
  { id: "close", name: "Close", domain: "close.com", layer: "system" },
  { id: "stripe", name: "Stripe", slug: "stripe", layer: "system" },
  { id: "quickbooks", name: "QuickBooks", slug: "quickbooks", layer: "system" },
  { id: "xero", name: "Xero", slug: "xero", layer: "system" },
  { id: "freshbooks", name: "FreshBooks", domain: "freshbooks.com", layer: "system" },
  { id: "chargebee", name: "Chargebee", domain: "chargebee.com", layer: "system" },
  { id: "paddle", name: "Paddle", slug: "paddle", layer: "system" },
  { id: "razorpay", name: "Razorpay", slug: "razorpay", layer: "system" },
  { id: "tally", name: "Tally", domain: "tallysolutions.com", layer: "system" },
  { id: "vyapar", name: "Vyapar", domain: "vyapar.com", layer: "system" },
  { id: "khatabook", name: "Khatabook", domain: "khatabook.com", layer: "system" },
  { id: "shopify", name: "Shopify", slug: "shopify", layer: "system" },
  { id: "woocommerce", name: "WooCommerce", slug: "woocommerce", layer: "system" },
  { id: "bigcommerce", name: "BigCommerce", slug: "bigcommerce", layer: "system" },
  { id: "shiprocket", name: "Shiprocket", domain: "shiprocket.in", layer: "system" },
  { id: "google-drive", name: "Google Drive", slug: "googledrive", layer: "system" },
  { id: "google-sheets", name: "Google Sheets", slug: "googlesheets", layer: "system" },
  { id: "dropbox", name: "Dropbox", slug: "dropbox", layer: "system" },
  { id: "onedrive", name: "Microsoft OneDrive", domain: "onedrive.live.com", layer: "system" },
  { id: "airtable", name: "Airtable", slug: "airtable", layer: "system" },
  { id: "google-analytics", name: "Google Analytics", slug: "googleanalytics", layer: "system" },
  { id: "amplitude", name: "Amplitude", domain: "amplitude.com", layer: "system" },
  { id: "heap", name: "Heap", domain: "heap.io", layer: "system" },
  { id: "mixpanel", name: "Mixpanel", slug: "mixpanel", layer: "system" },
  { id: "metabase", name: "Metabase", slug: "metabase", layer: "system" },
  { id: "tableau", name: "Tableau", domain: "tableau.com", layer: "system" },
  { id: "postgres", name: "PostgreSQL", slug: "postgresql", layer: "system" },
];

const BY_ID = new Map<string, CatalogApp>([
  ...DESIGN_PLANES.map((plane) => [plane.id, plane] as const),
  ...PLATFORM_APPS.map((app) => [app.id, app] as const),
]);

export function appLogoUrl(id: string): string {
  const app = BY_ID.get(id.toLowerCase());
  if (app?.slug) {
    return `${APP_LOGO_CDN}/${app.slug}.svg`;
  }
  const domain = app?.domain ?? `${id.toLowerCase()}.com`;
  return `${APP_FAVICON_CDN}?domain=${encodeURIComponent(domain)}&sz=128`;
}

export function appsForLayer(layer: ApiLayer): readonly CatalogApp[] {
  return PLATFORM_APPS.filter((app) => app.layer === layer);
}
