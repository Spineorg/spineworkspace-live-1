/**
 * Upstream MCP proxy — /mcp/{server-id}
 *
 * Forwards JSON-RPC to a remote MCP server from the generated route table
 * (routes.generated.ts — built from config/capabilities/mcp-global.json).
 *
 * Client auth happens once at this gateway (resolveRequestContext upstream
 * of this handler). Upstream credentials are injected server-side from
 * worker secrets or the Infisical vault — clients never see or hold them.
 *
 * Every request is audit-logged to MCP_CACHE under `mcp:proxy:*`.
 */
import type { SpineGatewayEnv } from "../gateway/server";
import type { SpineRequestContext } from "../gateway/request-context";
import { UPSTREAM_ROUTES } from "./routes.generated";

const INFISICAL_BASE = "https://app.infisical.com/api/v3/secrets/raw";

// Headers the client may legitimately send through to the upstream.
const FORWARD_REQ_HEADERS = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];

// Headers that must reach the client for streamable-HTTP MCP to work.
const FORWARD_RES_HEADERS = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "cache-control",
];

const VAR_REF = /\$\{env:([A-Z_0-9]+)\}|\$\{([A-Z_0-9]+)\}/g;

interface ProxyAudit {
  ts: string;
  server_id: string;
  tenant_id: string;
  user_id: string;
  event: "mcp.connect" | "mcp.call" | "mcp.error";
  status: number;
  latency_ms: number;
  missing_vars?: string[];
}

// Resolved vendor credentials live in process memory only — never in KV,
// never in the MCP_CACHE telemetry namespace, never in the graph.
// (canonical/22: fail-closed credential boundaries)
const SECRET_TTL_MS = 60_000;
const secretCache = new Map<string, { value: string; exp: number }>();

async function resolveSecret(
  env: SpineGatewayEnv,
  name: string
): Promise<string | null> {
  // 1. Worker secret / binding env
  const direct = (env as unknown as Record<string, string | undefined>)[name];
  if (direct) return direct;

  // 2. In-process cache (per-isolate, 60s)
  const hit = secretCache.get(name);
  if (hit && hit.exp > Date.now()) return hit.value;

  // 3. Infisical vault
  if (!env.INFISICAL_TOKEN) return null;
  const project = env.INFISICAL_PROJECT_ID ?? "6b21acb7-79c9-48bf-82e7-bf1a4dc9c031";
  const envSlug = env.INFISICAL_ENV ?? "prod";
  const r = await fetch(
    `${INFISICAL_BASE}/${name}?environment=${envSlug}&workspaceId=${project}&secretPath=%2F`,
    { headers: { Authorization: `Bearer ${env.INFISICAL_TOKEN}` } }
  );
  if (!r.ok) return null;
  const d = (await r.json()) as { secret?: { secretValue?: string } };
  const value = d.secret?.secretValue ?? null;
  if (value) secretCache.set(name, { value, exp: Date.now() + SECRET_TTL_MS });
  return value;
}

async function writeAudit(
  env: SpineGatewayEnv,
  entry: ProxyAudit,
  ctx?: ExecutionContext
): Promise<void> {
  if (!env.MCP_CACHE) return;
  const key = `mcp:proxy:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const write = env.MCP_CACHE.put(key, JSON.stringify(entry), {
    expirationTtl: 60 * 60 * 24 * 30, // 30d
  });
  if (ctx) ctx.waitUntil(write);
  else await write;
}

export async function handleUpstreamProxy(
  request: Request,
  env: SpineGatewayEnv,
  context: SpineRequestContext,
  serverId: string,
  ctx?: ExecutionContext
): Promise<Response> {
  const startTime = Date.now();
  const route = UPSTREAM_ROUTES[serverId];
  const baseAudit = {
    ts: new Date().toISOString(),
    server_id: serverId,
    tenant_id: context.tenantId,
    user_id: context.userId,
  };

  if (!route) {
    return Response.json(
      { error: "not_found", message: `No upstream route for '${serverId}'` },
      { status: 404 }
    );
  }

  // Resolve configured headers, expanding ${VAR}/${env:VAR} refs.
  const headers = new Headers();
  for (const h of FORWARD_REQ_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (!headers.has("accept")) {
    headers.set("accept", "application/json, text/event-stream");
  }

  const missing: string[] = [];
  for (const [name, raw] of Object.entries(route.headers)) {
    const parts: string[] = [];
    let last = 0;
    let failed = false;
    for (const m of raw.matchAll(VAR_REF)) {
      parts.push(raw.slice(last, m.index));
      const varName = m[1] ?? m[2];
      const value = await resolveSecret(env, varName);
      if (value === null) {
        missing.push(varName);
        failed = true;
        break;
      }
      parts.push(value);
      last = m.index + m[0].length;
    }
    if (failed) continue;
    parts.push(raw.slice(last));
    headers.set(name, parts.join(""));
  }

  if (missing.length) {
    await writeAudit(
      env,
      { ...baseAudit, event: "mcp.error", status: 503, latency_ms: Date.now() - startTime, missing_vars: missing },
      ctx
    );
    return Response.json(
      {
        error: "upstream_credentials_unavailable",
        message: `Upstream '${serverId}' requires credentials not provisioned in the gateway`,
        missing_vars: missing,
      },
      { status: 503 }
    );
  }

  const upstreamReq = new Request(route.endpoint, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    // @ts-expect-error — duplex required for streaming bodies on Workers
    duplex: request.body ? "half" : undefined,
  });

  let upstream: Response;
  try {
    upstream = await fetch(upstreamReq);
  } catch (err) {
    await writeAudit(
      env,
      { ...baseAudit, event: "mcp.error", status: 502, latency_ms: Date.now() - startTime },
      ctx
    );
    return Response.json(
      { error: "upstream_unreachable", message: String(err) },
      { status: 502 }
    );
  }

  const event =
    upstream.status === 401 || upstream.status === 403
      ? "mcp.error"
      : request.method === "POST"
        ? "mcp.call"
        : "mcp.connect";

  await writeAudit(
    env,
    { ...baseAudit, event, status: upstream.status, latency_ms: Date.now() - startTime },
    ctx
  );

  const resHeaders = new Headers();
  for (const h of FORWARD_RES_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) resHeaders.set(h, v);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: resHeaders,
  });
}
