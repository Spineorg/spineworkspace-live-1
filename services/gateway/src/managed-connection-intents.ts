import {
  authorizationInProgress,
  claimConnectionAuthorization,
  confirmConnectionAuthorization,
} from "./connection-authorization-lease";
import {
  MANAGED_CONNECTION_FLOW_TTL_MS,
  MANAGED_CONNECTION_INTENT_PATH,
  MANAGED_CONNECTION_PROVIDERS,
  PERSONAL_HUBSPOT_AUTHORIZATION_PATH,
  type ManagedConnectionEnvironment,
  type ManagedConnectionIntent,
  type ManagedConnectionProviderKey,
} from "@spineworkspace/contracts";

/** Supplied by Gateway after credential, membership and workspace verification. */
export interface ManagedConnectionAuthority {
  actorType: "human";
  actorId: string;
  tenantId: string;
  workspaceId: string;
}

type IntentRow = {
  id: string;
  tenant_id: string;
  workspace_id: string;
  owner_actor_id: string;
  provider_key: ManagedConnectionProviderKey;
  configuration_version: string;
  environment: ManagedConnectionEnvironment;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
};

const ENVIRONMENTS: ReadonlySet<string> = new Set<ManagedConnectionEnvironment>([
  "production",
  "preview",
  "development",
]);
const HUBSPOT_STATUS = new Set([
  "not_connected",
  "authorized",
  "reauthorization_required",
  "unavailable",
]);

interface PersonalHubSpotConfig {
  environment?: string;
  connector?: Pick<Fetcher, "fetch">;
  gatewaySecret?: string;
}

async function readIntent(
  db: Pick<D1Database, "prepare">,
  owner: string[],
  provider: ManagedConnectionProviderKey,
  environment: string
) {
  return db
    .prepare(
      `SELECT * FROM managed_connection_intents WHERE ${OWNER_WHERE} AND provider_key = ? AND environment = ?`
    )
    .bind(...owner, provider, environment)
    .first<IntentRow>();
}

async function createIntent(
  db: Pick<D1Database, "prepare">,
  owner: string[],
  provider: keyof typeof MANAGED_CONNECTION_PROVIDERS,
  environment: string,
  timestamp: string
) {
  return db
    .prepare(
      `INSERT INTO managed_connection_intents
       (id, tenant_id, workspace_id, owner_actor_id, provider_key, configuration_version, environment, enabled, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
     ON CONFLICT (tenant_id, workspace_id, owner_actor_id, provider_key, environment) DO NOTHING
     RETURNING *`
    )
    .bind(
      crypto.randomUUID(),
      ...owner,
      provider,
      MANAGED_CONNECTION_PROVIDERS[provider].configurationVersion,
      environment,
      timestamp,
      timestamp
    )
    .first<IntentRow>();
}
const ID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const ITEM_ROUTE = new RegExp(
  `^${MANAGED_CONNECTION_INTENT_PATH}/(${ID})(?:/(enable|disable|flows)(?:/(${ID})/(consume))?)?/?$`
);
const OWNER_WHERE = "tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

function error(code: string, status: number): Response {
  return json({ error: code }, status);
}

function toIntent(row: IntentRow): ManagedConnectionIntent {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    ownerActorId: row.owner_actor_id,
    providerKey: row.provider_key,
    configurationVersion: row.configuration_version,
    environment: row.environment,
    enabled: row.enabled === 1,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isCurrentConfiguration(row: IntentRow): boolean {
  return (
    Object.hasOwn(MANAGED_CONNECTION_PROVIDERS, row.provider_key) &&
    MANAGED_CONNECTION_PROVIDERS[row.provider_key as keyof typeof MANAGED_CONNECTION_PROVIDERS]
      .configurationVersion === row.configuration_version
  );
}

/** Reject injected identity/credentials/scopes rather than silently accepting them. */
async function bodyWithKeys(
  request: Request,
  keys: readonly string[]
): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return null;
  if (Number(request.headers.get("content-length") ?? 0) > 4096) return null;
  try {
    const text = await request.text();
    if (text.length > 4096) return null;
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const names = Object.keys(record);
    return names.length === keys.length && names.every((key) => keys.includes(key)) ? record : null;
  } catch {
    return null;
  }
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function nonceHash(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join(
    ""
  );
}

export function isManagedConnectionIntentPath(pathname: string): boolean {
  return (
    pathname === MANAGED_CONNECTION_INTENT_PATH ||
    pathname.startsWith(`${MANAGED_CONNECTION_INTENT_PATH}/`)
  );
}

/**
 * This store records user intent only. Even a valid owner cannot write provider
 * authorization, connector IDs, tokens or granted scopes through this API.
 * Environment is a namespace the Web runtime must match against its own config;
 * it is not evidence that the HTTP caller is a particular Vercel deployment.
 */
export async function routeManagedConnectionIntents(
  request: Request,
  db: Pick<D1Database, "prepare">,
  authority: ManagedConnectionAuthority,
  options: { now?: () => number; personalHubSpot?: PersonalHubSpotConfig } = {}
): Promise<Response> {
  if (
    authority.actorType !== "human" ||
    !authority.actorId ||
    !authority.tenantId ||
    !authority.workspaceId
  ) {
    return error("human_workspace_required", 403);
  }
  const url = new URL(request.url);
  const owner = [authority.tenantId, authority.workspaceId, authority.actorId];
  const clock = options.now ?? Date.now;
  const timestamp = new Date(clock()).toISOString();

  try {
    if (url.pathname === PERSONAL_HUBSPOT_AUTHORIZATION_PATH) {
      return await routePersonalHubSpot(request, db, owner, clock, options.personalHubSpot);
    }
    if (url.pathname.replace(/\/$/, "") === MANAGED_CONNECTION_INTENT_PATH) {
      if (request.method === "GET") {
        const environment = url.searchParams.get("environment");
        if (
          !environment ||
          !ENVIRONMENTS.has(environment) ||
          url.searchParams.getAll("environment").length !== 1 ||
          [...url.searchParams.keys()].some((key) => key !== "environment")
        )
          return error("invalid_request", 400);
        const result = await db
          .prepare(
            `SELECT * FROM managed_connection_intents WHERE ${OWNER_WHERE} AND environment = ? ORDER BY created_at, id`
          )
          .bind(...owner, environment)
          .all<IntentRow>();
        if (result.success !== true || !Array.isArray(result.results))
          return error("managed_connection_store_unavailable", 503);
        return json({ intents: result.results.map(toIntent) });
      }
      if (request.method !== "POST") return error("method_not_allowed", 405);
      const body = await bodyWithKeys(request, ["providerKey", "environment"]);
      if (
        !body ||
        typeof body.providerKey !== "string" ||
        !Object.hasOwn(MANAGED_CONNECTION_PROVIDERS, body.providerKey) ||
        typeof body.environment !== "string" ||
        !ENVIRONMENTS.has(body.environment)
      )
        return error("invalid_request", 400);
      const providerKey = body.providerKey as keyof typeof MANAGED_CONNECTION_PROVIDERS;
      const inserted = await createIntent(db, owner, providerKey, body.environment, timestamp);
      const row = inserted ?? (await readIntent(db, owner, providerKey, body.environment));
      if (!row) return error("managed_connection_store_unavailable", 503);
      if (!isCurrentConfiguration(row)) return error("configuration_changed", 409);
      return json({ intent: toIntent(row) }, inserted ? 201 : 200);
    }

    const match = ITEM_ROUTE.exec(url.pathname);
    if (!match) return error("not_found", 404);
    const [, intentId, action, flowId, flowAction] = match;
    if (flowId && action !== "flows") return error("not_found", 404);
    const row = await db
      .prepare(`SELECT * FROM managed_connection_intents WHERE id = ? AND ${OWNER_WHERE}`)
      .bind(intentId, ...owner)
      .first<IntentRow>();
    if (!row) return error("not_found", 404);
    if (!action) {
      return request.method === "GET"
        ? json({ intent: toIntent(row) })
        : error("method_not_allowed", 405);
    }
    // Generic personal providers (Nango and Composio planes) have their own
    // deployment-bound, version-CAS lifecycle. Legacy empty-body commands cannot
    // mutate their newer rows.
    if (row.provider_key.startsWith("nango:") || row.provider_key.startsWith("composio:"))
      return error("personal_provider_route_required", 409);
    if (request.method !== "POST") return error("method_not_allowed", 405);
    // Always allow disabling an owned historical configuration. Re-enabling or
    // minting a flow must not silently attach it to a new connector definition.
    if (action !== "disable" && !isCurrentConfiguration(row))
      return error("configuration_changed", 409);

    if (action === "enable" || action === "disable") {
      if (!(await bodyWithKeys(request, []))) return error("invalid_request", 400);
      const enabled = action === "enable" ? 1 : 0;
      const updated = await db
        .prepare(
          `UPDATE managed_connection_intents SET
           version = version + CASE WHEN enabled != ? THEN 1 ELSE 0 END,
           updated_at = CASE WHEN enabled != ? THEN ? ELSE updated_at END,
           enabled = ?
         WHERE id = ? AND ${OWNER_WHERE} RETURNING *`
        )
        .bind(enabled, enabled, timestamp, enabled, intentId, ...owner)
        .first<IntentRow>();
      return updated ? json({ intent: toIntent(updated) }) : error("not_found", 404);
    }

    if (!row.enabled) return error("intent_disabled", 409);
    if (flowAction === "consume") {
      const body = await bodyWithKeys(request, ["nonce"]);
      if (!body || typeof body.nonce !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.nonce))
        return error("invalid_request", 400);
      const hash = await nonceHash(body.nonce);
      // Read time after receiving the body, not when the request first arrived.
      // A slow callback cannot extend the validity of an expiring flow.
      const consumedAt = new Date(clock()).toISOString();
      // The predicate and mutation are one SQL statement: parallel callbacks
      // cannot consume twice, and disable/re-enable invalidates the old version.
      const consumed = await db
        .prepare(
          `UPDATE managed_connection_flows SET consumed_at = ?
         WHERE id = ? AND intent_id = ? AND ${OWNER_WHERE}
           AND nonce_hash = ? AND consumed_at IS NULL AND expires_at > ?
           AND intent_version = (SELECT version FROM managed_connection_intents
             WHERE id = ? AND ${OWNER_WHERE} AND enabled = 1)
         RETURNING id, intent_id, intent_version`
        )
        .bind(consumedAt, flowId, intentId, ...owner, hash, consumedAt, intentId, ...owner)
        .first<{ id: string; intent_id: string; intent_version: number }>();
      if (!consumed) return error("flow_unavailable", 409);
      const current = await db
        .prepare(
          `SELECT * FROM managed_connection_intents WHERE id = ? AND ${OWNER_WHERE} AND enabled = 1 AND version = ?`
        )
        .bind(intentId, ...owner, consumed.intent_version)
        .first<IntentRow>();
      if (!current) return error("flow_unavailable", 409);
      return json({ intent: toIntent(current), flow: { id: consumed.id, intentId, consumedAt } });
    }

    if (!(await bodyWithKeys(request, []))) return error("invalid_request", 400);
    const nonce = randomNonce();
    const hash = await nonceHash(nonce);
    const startedAt = clock();
    const createdAt = new Date(startedAt).toISOString();
    const expiresAt = new Date(startedAt + MANAGED_CONNECTION_FLOW_TTL_MS).toISOString();
    const created = await db
      .prepare(
        `INSERT INTO managed_connection_flows
       (id, intent_id, tenant_id, workspace_id, owner_actor_id, intent_version, nonce_hash, created_at, expires_at)
       SELECT ?, id, tenant_id, workspace_id, owner_actor_id, version, ?, ?, ?
       FROM managed_connection_intents WHERE id = ? AND ${OWNER_WHERE} AND enabled = 1 AND version = ?
       RETURNING id, intent_id, intent_version`
      )
      .bind(crypto.randomUUID(), hash, createdAt, expiresAt, intentId, ...owner, row.version)
      .first<{ id: string; intent_id: string; intent_version: number }>();
    if (!created) return error("flow_unavailable", 409);
    return json(
      {
        flow: { id: created.id, intentId, nonce, expiresAt, intentVersion: created.intent_version },
      },
      201
    );
  } catch {
    // Schema absence, outages and database errors are never treated as an empty
    // account or repaired with request-time DDL. Do not leak SQL or credentials.
    return error("managed_connection_store_unavailable", 503);
  }
}

/** Personal authorization is broker-reported. It grants neither intake nor execution. */
async function routePersonalHubSpot(
  request: Request,
  db: Pick<D1Database, "prepare">,
  owner: string[],
  clock: () => number,
  config?: PersonalHubSpotConfig
): Promise<Response> {
  const starting = request.method === "POST";
  if (!starting && request.method !== "GET") return error("method_not_allowed", 405);
  if (new URL(request.url).search || (starting && !(await bodyWithKeys(request, [])))) {
    return error("invalid_request", 400);
  }
  const environment = config?.environment;
  const secret = config?.gatewaySecret?.trim();
  const connector = config?.connector;
  if (!environment || !ENVIRONMENTS.has(environment) || !secret || !connector) {
    return error("personal_hubspot_unconfigured", 503);
  }

  const created = starting
    ? await createIntent(db, owner, "hubspot", environment, new Date(clock()).toISOString())
    : null;
  const intent = created ?? (await readIntent(db, owner, "hubspot", environment));
  if (starting && !intent) return error("managed_connection_store_unavailable", 503);
  if (intent && !isCurrentConfiguration(intent)) return error("configuration_changed", 409);
  if (intent && !intent.enabled)
    return starting ? error("intent_disabled", 409) : json({ state: "disabled" });

  try {
    const authorizationOwner = intent
      ? {
          id: intent.id,
          version: intent.version,
          tenantId: owner[0],
          workspaceId: owner[1],
          actorId: owner[2],
        }
      : null;
    const lease =
      starting && authorizationOwner
        ? await claimConnectionAuthorization(db, authorizationOwner, clock())
        : null;
    if (starting && authorizationOwner && !lease)
      return authorizationInProgress(db, authorizationOwner);
    const action = starting ? "authorize" : "status";
    const broker = await connector.fetch(
      new Request(`https://connector.internal/internal/nango/personal/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-iw-gateway-auth": secret },
        body: JSON.stringify(intent ? { subject: intent.id, version: intent.version } : {}),
        signal: AbortSignal.timeout(8_000),
      })
    );
    if (broker.status === 503) {
      return error("personal_hubspot_unconfigured", 503);
    }
    if (!broker.ok) return error("personal_hubspot_unavailable", 502);

    // A disable or version change during broker I/O invalidates the result.
    if (intent) {
      const current = await readIntent(db, owner, "hubspot", environment);
      if (
        !current ||
        current.id !== intent.id ||
        !current.enabled ||
        current.version !== intent.version ||
        !isCurrentConfiguration(current)
      )
        return error("connection_intent_changed", 409);
    }
    const result = (await broker.json()) as {
      token?: unknown;
      expiresAt?: unknown;
      state?: unknown;
    } | null;
    if (starting) {
      if (
        typeof result?.token !== "string" ||
        !result.token ||
        typeof result.expiresAt !== "string" ||
        !(Date.parse(result.expiresAt) > clock())
      ) {
        return error("personal_hubspot_unavailable", 502);
      }
      if (
        !authorizationOwner ||
        !lease ||
        !(await confirmConnectionAuthorization(
          db,
          authorizationOwner,
          lease,
          result.expiresAt,
          clock()
        ))
      )
        return error("connection_intent_changed", 409);
      return json({ token: result.token, expiresAt: result.expiresAt });
    }
    if (typeof result?.state !== "string" || !HUBSPOT_STATUS.has(result.state)) {
      return error("personal_hubspot_unavailable", 502);
    }
    if (!intent && result.state !== "not_connected")
      return error("personal_hubspot_unavailable", 502);
    return json({ state: result.state });
  } catch {
    return error("personal_hubspot_unavailable", 502);
  }
}
