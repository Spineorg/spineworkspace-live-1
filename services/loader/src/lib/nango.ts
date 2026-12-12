/**
 * @deprecated Legacy Nango API Client
 *
 * ARCHITECTURAL NOTICE (Host-Connected Paradigm):
 * SpineWorkspace does NOT custody customer third-party credentials or rely on
 * centralized OAuth brokers like Nango for user tool execution.
 * Instead, Spine employs the Host-Connected Architecture (ChatGPT, Claude Desktop,
 * Cursor, etc.):
 *   1. External tools (Salesforce, GitHub, Jira, Slack, etc.) remain authenticated
 *      directly in the user's host environment.
 *   2. Spine provides the governed contextual operating layer and capability resolution.
 *   3. Consequential tool execution routes via `owner_executes` or governed MCP/Hermes.
 *
 * This client is preserved strictly for backwards compatibility with legacy webhooks
 * and will not be used for new host-connected integrations.
 */

export interface NangoEnv {
  NANGO_SECRET_KEY: string;
  NANGO_BASE_URL?: string; // for nango dev: e.g. http://localhost:3003 ; defaults to prod
}

const getNangoBaseUrl = (env: NangoEnv): string => {
  return env.NANGO_BASE_URL || "https://api.nango.dev";
};

// ─── Connect Session ─────────────────────────────────────────────────────────

interface ConnectSessionParams {
  /** Nango integration ID — e.g. "slack", "jira", "notion" */
  integrationId: string;
  /** Our tenant ID — used as Nango's connectionId */
  connectionId: string;
  /** Optional: prefill metadata stored on the Nango connection */
  metadata?: Record<string, string>;
}

interface ConnectSessionResponse {
  token: string;
  expires_at: string;
}

/**
 * Create a short-lived Nango Connect session token.
 * Call this from the backend — return the token to the frontend.
 * Frontend uses it to open Nango Connect UI.
 */
export async function createConnectSession(
  env: NangoEnv,
  params: ConnectSessionParams
): Promise<ConnectSessionResponse> {
  const res = await fetch(`${getNangoBaseUrl(env)}/connect/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.NANGO_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      end_user: {
        id: params.connectionId,
      },
      allowed_integrations: [params.integrationId],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "unknown");
    throw new Error(`[Nango] createConnectSession failed ${res.status}: ${body}`);
  }

  const data = (await res.json()) as { data: ConnectSessionResponse };
  return data.data;
}

// ─── Get Connection Token ─────────────────────────────────────────────────────

interface NangoConnection {
  id: string;
  provider_config_key: string;
  connection_id: string;
  credentials: {
    type: string;
    access_token: string;
    scopes?: string[];
    raw?: { scopes?: unknown };
    refresh_token?: string;
    expires_at?: string;
  };
  metadata?: Record<string, unknown>;
  tags?: Record<string, unknown>;
}

/**
 * Get a valid (auto-refreshed) access token for a connection.
 * Nango refreshes the token if it's expired before returning.
 * This replaces getValidAccessToken() entirely.
 *
 * @param integrationId - Nango integration key (e.g. "slack")
 * @param connectionId  - Our tenant ID (used as Nango's connectionId)
 */
export async function getConnectionToken(
  env: NangoEnv,
  integrationId: string,
  connectionId: string
): Promise<string> {
  const details = await getConnectionDetails(env, integrationId, connectionId);
  if (!details.credentials?.access_token) {
    throw new Error(`[Nango] No access_token in connection ${integrationId}/${connectionId}`);
  }
  return details.credentials.access_token;
}

/**
 * Get full connection details including granted_scopes.
 * Use this when you need scopes for capability-fabric registration.
 */
export async function getConnectionDetails(
  env: NangoEnv,
  integrationId: string,
  connectionId: string
): Promise<NangoConnection & { granted_scopes?: string[] }> {
  const res = await fetch(
    `${getNangoBaseUrl(env)}/connection/${encodeURIComponent(connectionId)}?provider_config_key=${encodeURIComponent(integrationId)}`,
    {
      headers: {
        Authorization: `Bearer ${env.NANGO_SECRET_KEY}`,
      },
      signal: AbortSignal.timeout(8_000),
    }
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "unknown");
    throw new Error(
      `[Nango] getConnection failed ${res.status} for ${integrationId}/${connectionId}: ${body}`
    );
  }

  return (await res.json()) as NangoConnection & { granted_scopes?: string[] };
}

// ─── Delete Connection ────────────────────────────────────────────────────────

/**
 * Delete a Nango connection — call when user disconnects a tool.
 */
export async function deleteNangoConnection(
  env: NangoEnv,
  integrationId: string,
  connectionId: string
): Promise<void> {
  const res = await fetch(
    `${getNangoBaseUrl(env)}/connection/${connectionId}?provider_config_key=${integrationId}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${env.NANGO_SECRET_KEY}`,
      },
    }
  );

  if (!res.ok && res.status !== 404) {
    const body = await res.text().catch(() => "unknown");
    console.error(
      `[Nango] deleteConnection failed ${res.status} for ${integrationId}/${connectionId}: ${body}`
    );
  }
}

// ─── Webhook Signature Verification ──────────────────────────────────────────

/**
 * Verify the HMAC-SHA256 signature Nango sends on every webhook.
 * Nango sends the signature in the `X-Nango-Signature` header.
 */
export async function verifyNangoWebhook(
  secret: string,
  rawBody: string,
  signature: string
): Promise<boolean> {
  try {
    const encoder = new TextEncoder();
    const keyData = encoder.encode(secret);
    const msgData = encoder.encode(rawBody);

    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyData,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signatureBuffer = await crypto.subtle.sign("HMAC", cryptoKey, msgData);
    const computed = Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    return computed === signature.replace("sha256=", "");
  } catch {
    return false;
  }
}

// ─── Nango Integration ID Map ─────────────────────────────────────────────────
// Maps our internal provider names → Nango integration IDs
// Add more as you enable them in the Nango dashboard

export const NANGO_INTEGRATION_MAP: Record<string, string> = {
  // CRM / Sales
  hubspot: "hubspot",
  salesforce: "salesforce",
  pipedrive: "pipedrive",
  "zoho-crm": "zoho-crm",
  copper: "copper",
  "close.com": "close",
  attio: "attio",

  // Project Management / Work
  jira: "jira",
  asana: "asana",
  linear: "linear",
  monday: "monday",
  clickup: "clickup",
  notion: "notion",
  trello: "trello",
  basecamp: "basecamp",

  // Communication
  slack: "slack",
  discord: "discord",
  teams: "microsoft-teams",
  zoom: "zoom",
  "google-meet": "google-meet",

  // Productivity / Docs
  gmail: "google-mail",
  outlook: "outlook",
  "google-calendar": "google-calendar",
  "google-drive": "google-drive",
  onedrive: "one-drive",
  "one-drive": "one-drive",
  dropbox: "dropbox",
  box: "box",
  "microsoft-excel": "microsoft-excel",

  // Engineering / Dev
  github: "github",
  gitlab: "gitlab",
  bitbucket: "bitbucket",
  "github-issues": "github",

  // Support / Helpdesk
  zendesk: "zendesk",
  intercom: "intercom",
  freshdesk: "freshdesk",
  helpscout: "help-scout",
  front: "front",
  gorgias: "gorgias",

  // Finance / Billing / Accounting
  stripe: "stripe",
  quickbooks: "quickbooks",
  xero: "xero",
  netsuite: "netsuite",
  "sage-intacct": "sage-intacct",
  chargebee: "chargebee",

  // Marketing / Automation
  mailchimp: "mailchimp",
  klaviyo: "klaviyo",
  "hubspot-marketing": "hubspot",
  activecampaign: "activecampaign",
  marketo: "marketo",

  // Analytics / BI
  "google-analytics": "google-analytics",
  mixpanel: "mixpanel",
  segment: "segment",
  amplitude: "amplitude",

  // Design / Creative
  figma: "figma",
  "adobe-sign": "adobe-sign",

  // Storage / Docs / DBs
  airtable: "airtable",
  "google-sheets": "google-sheets",
  coda: "coda",

  // HR / Recruiting
  greenhouse: "greenhouse",
  lever: "lever",
  "bamboo-hr": "bamboohr",

  // Ecom / Payments
  shopify: "shopify",
  woocommerce: "woocommerce",

  // Other common
  typeform: "typeform",
  calendly: "calendly",
  webflow: "webflow",
};

/**
 * Resolve our internal provider name to a Nango integration ID.
 * Falls back to the provider name itself (works for most).
 */
export function toNangoIntegrationId(provider: string): string {
  return NANGO_INTEGRATION_MAP[provider] ?? provider;
}
