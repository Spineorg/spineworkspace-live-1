/**
 * Composio sync routes — the loader's only way to sync a Composio-connected
 * account (founder direction 2026-11-17: every credential mode is provided).
 *
 *   POST /internal/composio/sync/binding  → { mode, metadata, accessToken? }
 *   POST /internal/composio/sync/proxy    → { status, data, headers }
 *
 * Callers hold SERVICE_SECRET (connector-sync, connector, loader). Each call is
 * matched to Spine's `managed_connection_intents` record with the Gateway's own
 * authority rule: the owner is still an active, non-viewer member and the
 * workspace still belongs to the tenant. Composio is asked for the newest active
 * account of the pseudonymous user derived from that record, never one named by
 * the caller.
 */
import { Hono } from "hono";
import { z } from "zod";
import { configurationVersion, toolkitConfigs } from "../lib/composio";
import { accountMaterial, activeAccountId, proxyExecute } from "../lib/composio-sync";
import type { Env } from "../types";

/** Loader provider id → Composio toolkit slug, for providers the sync registry supports. */
export const SYNC_TOOLKIT: Record<string, string> = {
  hubspot: "hubspot",
  salesforce: "salesforce",
  pipedrive: "pipedrive",
  "zoho-crm": "zoho",
  freshsales: "freshsales",
  close: "close",
  zendesk: "zendesk",
  freshdesk: "freshdesk",
  intercom: "intercom",
  stripe: "stripe",
  quickbooks: "quickbooks",
  github: "github",
  "google-analytics": "google_analytics",
  mixpanel: "mixpanel",
  linear: "linear",
  jira: "jira",
  gmail: "gmail",
  outlook: "outlook",
  slack: "slack",
  notion: "notion",
  tableau: "tableau",
  "google-drive": "googledrive",
  "google-calendar": "googlecalendar",
};

const hostOf = (value?: string) => {
  if (!value) return undefined;
  try {
    return new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
};

/**
 * Proxy-capable providers (registered adapters with one HTTP client) and the
 * only hosts their requests may reach. Anything else uses token mode.
 */
export const PROXY_HOSTS: Record<
  string,
  (host: string, metadata: Record<string, string>) => boolean
> = {
  hubspot: (h) => h === "api.hubapi.com",
  salesforce: (h, m) => h === hostOf(m.instance_url) && /\.(salesforce|force)\.com$/.test(h),
  pipedrive: (h) => h === "api.pipedrive.com" || /^[a-z0-9-]+\.pipedrive\.com$/.test(h),
  "zoho-crm": (h) => /^www\.zohoapis\.(com|eu|in|com\.au|jp|ca|com\.cn|sa)$/.test(h),
  freshsales: (h) =>
    h === "api.freshsales.io" || /^[a-z0-9-]+\.(myfreshworks\.com|freshsales\.io)$/.test(h),
  close: (h) => h === "api.close.com",
  zendesk: (h, m) =>
    /^[a-z0-9-]{1,63}$/.test(m.subdomain || "") && h === `${m.subdomain}.zendesk.com`,
  freshdesk: (h, m) =>
    /^[a-z0-9-]+\.freshdesk\.com$/.test(h) && (!m.domain || h === hostOf(m.domain)),
  intercom: (h) => ["api.intercom.io", "api.eu.intercom.io", "api.au.intercom.io"].includes(h),
};

const DROPPED_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token|host|content-length|connection|transfer-encoding|accept-encoding|user-agent)$/i;

const id = z.string().min(1).max(200);
const scopeShape = {
  tenantId: id,
  workspaceId: id,
  connectionId: z.string().regex(/^composio:[A-Za-z0-9_-]{1,128}$/),
  provider: z.string().regex(/^[a-z0-9-]{1,64}$/),
};
const bindingInput = z.object(scopeShape).strict();
const proxyInput = z
  .object({
    ...scopeShape,
    request: z
      .object({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
        url: z.string().url().max(4096),
        headers: z.record(z.string(), z.string().max(2048)).default({}),
        body: z.unknown().optional(),
      })
      .strict(),
  })
  .strict();

type Scope = z.infer<typeof bindingInput>;
type Mode = "proxy" | "token";
interface Resolved {
  mode: Mode;
  accountId: string;
  metadata: Record<string, string>;
  accessToken?: string;
}
class Refusal {
  constructor(
    readonly status: 400 | 403 | 409 | 502 | 503,
    readonly error: string
  ) {}
}

/** Same derivation as the Gateway's composioUserId (services/gateway/src/managed-provider-connections.ts). */
export async function pseudonymousUser(
  environment: string,
  tenantId: string,
  workspaceId: string,
  actorId: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(["sw1", environment, tenantId, workspaceId, actorId]))
  );
  return `sw1_${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 40)}`;
}

const CURRENT_RECORD = `SELECT owner_actor_id, configuration_version, version FROM managed_connection_intents
  WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND provider_key = ? AND environment = ? AND enabled = 1
  AND EXISTS (SELECT 1 FROM tenant_users m WHERE m.tenant_id = managed_connection_intents.tenant_id
    AND (m.principal_id = managed_connection_intents.owner_actor_id OR
      (m.id = managed_connection_intents.owner_actor_id AND COALESCE(m.principal_id, '') = ''))
    AND m.status = 'active' AND lower(trim(m.role)) IN ('owner','admin','member','integrator'))
  AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = managed_connection_intents.workspace_id
    AND w.tenant_id = managed_connection_intents.tenant_id)`;

/**
 * Only the Composio-side lookup (which account, which mode) is cached, and only for the exact
 * intent version, configuration and owner it was resolved for. Spine's authorization is read
 * from D1 on every dispatch, so a revocation, which disables the intent and moves its version
 * in one write, stops the very next proxy request (no cached binding outlives it).
 */
/** Exported for tests: the authorization query run before every dispatch. */
export const CURRENT_RECORD_FOR_TEST = CURRENT_RECORD;
const PROXY_CACHE_MS = 60_000;
const proxyCache = new Map<
  string,
  { expires: number; intentVersion: number | null; configurationVersion: string | null; owner: string; value: Resolved }
>();
/** Test hook: forget cached proxy bindings. */
export function resetComposioSyncCache() {
  proxyCache.clear();
}

interface CurrentRecord {
  owner_actor_id: string;
  configuration_version: string | null;
  version: number | null;
}

/** Spine's current authorization for this exact connection; refuses unless it is enabled now. */
async function currentRecord(env: Env, scope: Scope): Promise<CurrentRecord> {
  const environment = env.MANAGED_CONNECTION_ENVIRONMENT;
  if (!env.COMPOSIO_API_KEY?.trim() || !environment || !env.EDGE_DB)
    throw new Refusal(503, "composio_sync_unavailable");
  const toolkit = SYNC_TOOLKIT[scope.provider];
  if (!toolkit) throw new Refusal(400, "unsupported_provider");
  const row = await env.EDGE_DB.prepare(CURRENT_RECORD)
    .bind(
      scope.connectionId.slice("composio:".length),
      scope.tenantId,
      scope.workspaceId,
      `composio:${toolkit}`,
      environment
    )
    .first<CurrentRecord>();
  if (!row?.owner_actor_id) throw new Refusal(403, "sync_binding_denied");
  return row;
}

async function resolve(
  env: Env,
  scope: Scope,
  includeToken: boolean,
  known?: CurrentRecord
): Promise<Resolved> {
  const row = known ?? (await currentRecord(env, scope));
  const environment = env.MANAGED_CONNECTION_ENVIRONMENT!;
  const toolkit = SYNC_TOOLKIT[scope.provider]!;

  const config = (await toolkitConfigs(env, [toolkit])).get(toolkit);
  if (!config) throw new Refusal(409, "not_configured");
  if (row.configuration_version !== (await configurationVersion(environment, toolkit, config)))
    throw new Refusal(409, "reauthorization_required");

  const user = await pseudonymousUser(
    environment,
    scope.tenantId,
    scope.workspaceId,
    row.owner_actor_id
  );
  const accountId = await activeAccountId(env, {
    user,
    toolkit,
    authConfigId: config.authConfigId,
  });
  if (!accountId) throw new Refusal(409, "not_connected");

  const mode: Mode = PROXY_HOSTS[scope.provider] ? "proxy" : "token";
  const material = await accountMaterial(env, accountId, includeToken && mode === "token");
  if (includeToken && mode === "token" && !material.accessToken)
    throw new Refusal(409, "token_unavailable");
  return {
    mode,
    accountId,
    metadata: material.metadata,
    ...(material.accessToken ? { accessToken: material.accessToken } : {}),
  };
}

function refuse(error: unknown) {
  if (error instanceof Refusal)
    return Response.json({ error: error.error }, { status: error.status, headers: NO_STORE });
  return Response.json({ error: "broker_unavailable" }, { status: 502, headers: NO_STORE });
}
const NO_STORE = { "cache-control": "private, no-store" };

const app = new Hono<{ Bindings: Env }>();

app.use("/internal/composio/sync/*", async (c, next) => {
  const secret = c.env.SERVICE_SECRET?.trim();
  if (!secret || c.req.header("x-service-secret") !== secret)
    return c.json({ error: "unauthorized" }, 401);
  await next();
});

app.post("/internal/composio/sync/binding", async (c) => {
  const input = bindingInput.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_request" }, 400);
  try {
    const resolved = await resolve(c.env, input.data, true);
    return Response.json(
      {
        mode: resolved.mode,
        metadata: resolved.metadata,
        ...(resolved.mode === "token" ? { accessToken: resolved.accessToken } : {}),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    return refuse(error);
  }
});

app.post("/internal/composio/sync/proxy", async (c) => {
  const input = proxyInput.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_request" }, 400);
  const { request, ...scope } = input.data;
  try {
    const key = JSON.stringify([
      scope.tenantId,
      scope.workspaceId,
      scope.connectionId,
      scope.provider,
    ]);
    // Fail closed: re-read Spine's authorization before every dispatch, cached or not.
    let row: CurrentRecord;
    try {
      row = await currentRecord(c.env, scope);
    } catch (error) {
      proxyCache.delete(key);
      throw error;
    }
    const cached = proxyCache.get(key);
    let resolved =
      cached &&
      cached.expires > Date.now() &&
      cached.intentVersion === (row.version ?? null) &&
      cached.configurationVersion === row.configuration_version &&
      cached.owner === row.owner_actor_id
        ? cached.value
        : null;
    if (!resolved) {
      resolved = await resolve(c.env, scope, false, row);
      proxyCache.set(key, {
        expires: Date.now() + PROXY_CACHE_MS,
        intentVersion: row.version ?? null,
        configurationVersion: row.configuration_version,
        owner: row.owner_actor_id,
        value: resolved,
      });
    }
    if (resolved.mode !== "proxy") throw new Refusal(409, "proxy_not_supported");

    const url = new URL(request.url);
    const allowed = PROXY_HOSTS[scope.provider];
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !allowed?.(url.hostname.toLowerCase(), resolved.metadata)
    )
      throw new Refusal(403, "proxy_destination_denied");

    const headers = Object.fromEntries(
      Object.entries(request.headers)
        .filter(([name]) => !DROPPED_HEADER.test(name))
        .slice(0, 20)
    );
    const answer = await proxyExecute(c.env, {
      accountId: resolved.accountId,
      method: request.method,
      url: url.toString(),
      headers,
      body: request.body ?? null,
    });
    return Response.json(
      { status: answer.status, data: answer.data ?? null, headers: answer.headers ?? {} },
      { headers: NO_STORE }
    );
  } catch (error) {
    return refuse(error);
  }
});

export default app;
