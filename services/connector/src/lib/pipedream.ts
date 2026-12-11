/**
 * Pipedream Connect Adapter
 *
 * Bridges SpineWorkspace's capability fabric to Pipedream Connect REST API.
 *
 * Two modes:
 * 1. Host-Controlled: Platform owns the Pipedream project (PIPEDREAM_CLIENT_ID/SECRET)
 * 2. Host-Connected: Tenant owns the project (connection.api_key)
 *
 * Dispatch: POST /v1/connect/{project_id}/actions/run
 * Observe:  GET  /v1/connect/{project_id}/accounts/{external_user_id}
 * Webhook:  POST /internal/pipedream/webhook (events from Pipedream)
 */

export interface PipedreamEnv {
  PIPEDREAM_CLIENT_ID?: string;
  PIPEDREAM_CLIENT_SECRET?: string;
  PIPEDREAM_PROJECT_ID?: string;
  PIPEDREAM_WEBHOOK_SECRET?: string;
  PIPEDREAM_ENVIRONMENT?: "development" | "production";
}

interface OAuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

interface RunActionRequest {
  id: string;
  external_user_id: string;
  version?: string;
  configured_props?: Record<string, unknown>;
  dynamic_props_id?: string;
  stash_id?: string;
}

interface RunActionResponse {
  exports: Record<string, unknown>;
  os: Array<{
    k: string;
    ts: number;
    err?: { name: string; message: string; stack?: string };
    msg?: string;
  }>;
  ret: unknown;
  stash_id?: string;
}

interface AccountInfo {
  id: string;
  app: string;
  healthy: boolean;
  created_at: string;
  updated_at: string;
}

// ─── Token Cache ──────────────────────────────────────────────────────────────

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getOAuthToken(env: PipedreamEnv): Promise<string> {
  if (!env.PIPEDREAM_CLIENT_ID || !env.PIPEDREAM_CLIENT_SECRET) {
    throw new Error("[Pipedream] Missing PIPEDREAM_CLIENT_ID or PIPEDREAM_CLIENT_SECRET");
  }

  // Return cached token if still valid (with 60s buffer)
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token;
  }

  const res = await fetch("https://api.pipedream.com/v1/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: env.PIPEDREAM_CLIENT_ID,
      client_secret: env.PIPEDREAM_CLIENT_SECRET,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "unknown");
    throw new Error(`[Pipedream] OAuth token failed ${res.status}: ${body}`);
  }

  const data = (await res.json()) as OAuthTokenResponse;
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return cachedToken.token;
}

// ─── API Client ───────────────────────────────────────────────────────────────

function baseUrl(projectId: string): string {
  return `https://api.pipedream.com/v1/connect/${projectId}`;
}

function envHeader(env: PipedreamEnv): string {
  return env.PIPEDREAM_ENVIRONMENT ?? "development";
}

/**
 * Run a Pipedream action.
 *
 * @param env - Platform credentials (host-controlled) or undefined (host-connected)
 * @param params - Action ID, external_user_id, configured_props
 * @param tenantApiKey - If host-connected, the tenant's Pipedream API key
 */
export async function runAction(
  env: PipedreamEnv,
  params: RunActionRequest,
  tenantApiKey?: string
): Promise<RunActionResponse> {
  const projectId = env.PIPEDREAM_PROJECT_ID;
  if (!projectId) throw new Error("[Pipedream] Missing PIPEDREAM_PROJECT_ID");

  const token = tenantApiKey ?? (await getOAuthToken(env));

  const res = await fetch(`${baseUrl(projectId)}/actions/run`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-pd-environment": envHeader(env),
    },
    body: JSON.stringify({
      id: params.id,
      external_user_id: params.external_user_id,
      version: params.version ?? "latest",
      configured_props: params.configured_props ?? {},
      dynamic_props_id: params.dynamic_props_id,
      stash_id: params.stash_id,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "unknown");
    throw new Error(`[Pipedream] runAction failed ${res.status}: ${body}`);
  }

  return (await res.json()) as RunActionResponse;
}

/**
 * Get account info for a connected user.
 * Used by the observe path to verify connection health.
 */
export async function getAccount(
  env: PipedreamEnv,
  externalUserId: string,
  tenantApiKey?: string
): Promise<AccountInfo | null> {
  const projectId = env.PIPEDREAM_PROJECT_ID;
  if (!projectId) return null;

  const token = tenantApiKey ?? (await getOAuthToken(env));

  const res = await fetch(
    `${baseUrl(projectId)}/users/${encodeURIComponent(externalUserId)}/accounts`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "x-pd-environment": envHeader(env),
      },
    }
  );

  if (!res.ok) return null;

  const data = (await res.json()) as { data: AccountInfo[] };
  return data.data?.[0] ?? null;
}

/**
 * Create a Connect token for client-side OAuth flow.
 * Used by host-controlled mode to initiate user connection.
 */
export async function createConnectToken(
  env: PipedreamEnv,
  externalUserId: string
): Promise<{ token: string; expires_at: string }> {
  const projectId = env.PIPEDREAM_PROJECT_ID;
  if (!projectId) throw new Error("[Pipedream] Missing PIPEDREAM_PROJECT_ID");

  const token = await getOAuthToken(env);

  const res = await fetch(`${baseUrl(projectId)}/tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-pd-environment": envHeader(env),
    },
    body: JSON.stringify({ external_user_id: externalUserId }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "unknown");
    throw new Error(`[Pipedream] createConnectToken failed ${res.status}: ${body}`);
  }

  return (await res.json()) as { token: string; expires_at: string };
}

// ─── Webhook Verification ─────────────────────────────────────────────────────

/**
 * Verify Pipedream webhook HMAC-SHA256 signature.
 */
export async function verifyPipedreamWebhook(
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

// ─── Webhook Event Types ──────────────────────────────────────────────────────

export interface PipedreamWebhookEvent {
  event: string;
  data: Record<string, unknown>;
  timestamp: string;
  external_user_id?: string;
  app?: string;
}

/**
 * Parse and classify a Pipedream webhook event.
 * Returns the event type and relevant data for the connector to process.
 */
export function parseWebhookEvent(body: unknown): PipedreamWebhookEvent {
  const raw = body as Record<string, unknown>;
  return {
    event: String(raw.event ?? raw.type ?? "unknown"),
    data: (raw.data ?? raw) as Record<string, unknown>,
    timestamp: String(raw.timestamp ?? new Date().toISOString()),
    external_user_id: raw.external_user_id as string | undefined,
    app: raw.app as string | undefined,
  };
}
