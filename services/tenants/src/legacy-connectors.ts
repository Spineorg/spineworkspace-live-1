import { Hono } from "hono";
import { getSerializableCatalog } from "@spineworkspace/connectors";
import { OAUTH_STATS } from "./oauth-configs";
import { resolveBoundTenantAuthority, readBoundedTenantBody } from "./tenant-route-authority";
import type { Env } from "./context";

/** Compatibility reads and local revocation only. Managed Connect owns OAuth. */
export const legacyConnectors = new Hono<{ Bindings: Env }>();
interface LegacyRow {
  id: string;
  provider: string;
  status: string;
  provider_workspace_name: string | null;
  last_sync_at: string | null;
  sync_enabled: number;
  sync_error: string | null;
  local_credential_present: number;
}
function project(row: LegacyRow) {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    provider_workspace_name: row.provider_workspace_name,
    last_sync_at: row.last_sync_at,
    sync_enabled: row.sync_enabled === 1,
    sync_error: row.sync_error ? "Recorded synchronization failed" : null,
  };
}
async function rows(env: Env, tenant: string, actor: string, provider?: string) {
  const result = await env.DB.prepare(
    `SELECT id,provider,status,provider_workspace_name,last_sync_at,sync_enabled,sync_error,
    (access_token IS NOT NULL OR refresh_token IS NOT NULL) AS local_credential_present
    FROM connectors WHERE tenant_id=? AND user_id=? ${provider ? "AND provider=?" : ""} ORDER BY provider,id LIMIT 201`
  )
    .bind(tenant, actor, ...(provider ? [provider] : []))
    .all<LegacyRow>();
  if (result.success !== true || !Array.isArray(result.results))
    throw new Error("Legacy records unavailable");
  return result.results;
}
legacyConnectors.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
legacyConnectors.get("/stats", (c) =>
  c.json({
    total: OAUTH_STATS.total,
    flowA: OAUTH_STATS.flowA,
    flowB: OAUTH_STATS.flowB,
    flowC: OAUTH_STATS.flowC,
    byAuthType: OAUTH_STATS.byAuthType,
    oauthReady: 0,
    readiness: "unverified",
    connectionMode: "managed_provider",
  })
);
legacyConnectors.get("/catalog", (c) => {
  const departments =
    c.req
      .query("departments")
      ?.split(",")
      .map((value) => value.trim()) ?? [];
  const industries =
    c.req
      .query("industries")
      ?.split(",")
      .map((value) => value.trim()) ?? [];
  return c.json({
    connectors: getSerializableCatalog()
      .filter(
        (item) =>
          (!departments.length ||
            !item.departments ||
            item.departments.some((value) => departments.includes(value))) &&
          (!industries.length ||
            !item.industries ||
            item.industries.some((value) => industries.includes(value)))
      )
      .map((item) => ({
        ...item,
        authReady: false,
        readiness: "unverified",
        connectionMode: "managed_provider",
      })),
  });
});
for (const route of ["/:provider/authorize", "/:provider/callback"] as const) {
  legacyConnectors.all(route, (c) =>
    c.json(
      {
        error: "legacy_oauth_retired",
        message:
          "Use the Platform Integration Manager to authorize a managed connection. This legacy endpoint cannot exchange or store credentials.",
      },
      410
    )
  );
}
legacyConnectors.get("/list", async (c) => {
  const authority = await resolveBoundTenantAuthority(
    c.req.raw,
    c.env,
    c.req.header("x-tenant-id")
  );
  if (!authority.ok) return c.json({ error: authority.code }, authority.status);
  try {
    const tenant = await c.env.DB.prepare("SELECT id FROM tenants WHERE id=? AND status='active'")
      .bind(authority.tenantId)
      .first();
    if (!tenant) return c.json({ error: "tenant_unavailable" }, 403);
    const found = await rows(c.env, authority.tenantId, authority.principalId);
    return c.json({ connectors: found.slice(0, 200).map(project), truncated: found.length > 200 });
  } catch {
    return c.json({ error: "legacy_connections_unavailable" }, 503);
  }
});
legacyConnectors.get("/:provider/status", async (c) => {
  const authority = await resolveBoundTenantAuthority(
    c.req.raw,
    c.env,
    c.req.header("x-tenant-id")
  );
  if (!authority.ok) return c.json({ error: authority.code }, authority.status);
  try {
    const tenant = await c.env.DB.prepare("SELECT id FROM tenants WHERE id=? AND status='active'")
      .bind(authority.tenantId)
      .first();
    if (!tenant) return c.json({ error: "tenant_unavailable" }, 403);
    const provider = c.req.param("provider"),
      found = await rows(c.env, authority.tenantId, authority.principalId, provider);
    if (!found.length) return c.json({ provider, status: "not_connected" });
    if (found.length > 1)
      return c.json({
        provider,
        status: "multiple_records",
        connections: found.slice(0, 200).map(project),
        truncated: found.length > 200,
      });
    return c.json(project(found[0]));
  } catch {
    return c.json({ error: "legacy_connections_unavailable" }, 503);
  }
});
legacyConnectors.post("/:provider/disconnect", async (c) => {
  const authority = await resolveBoundTenantAuthority(
    c.req.raw,
    c.env,
    c.req.header("x-tenant-id")
  );
  if (!authority.ok) return c.json({ error: authority.code }, authority.status);
  let requestKey: string;
  try {
    const raw = await readBoundedTenantBody(c.req.raw);
    const body: unknown = JSON.parse(raw ?? "null");
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !("requestKey" in body) ||
      typeof body.requestKey !== "string" ||
      !/^[a-zA-Z0-9_-]{16,128}$/.test(body.requestKey)
    )
      return c.json({ error: "request_key_required" }, 400);
    requestKey = body.requestKey;
  } catch {
    return c.json({ error: "request_key_required" }, 400);
  }
  const provider = c.req.param("provider");
  try {
    const tenant = await c.env.DB.prepare("SELECT id FROM tenants WHERE id=? AND status='active'")
      .bind(authority.tenantId)
      .first();
    if (!tenant) return c.json({ error: "tenant_unavailable" }, 403);
    const existing = await c.env.DB.prepare(
      "SELECT provider,recorded_at FROM legacy_connection_revocations WHERE tenant_id=? AND actor_id=? AND request_key=?"
    )
      .bind(authority.tenantId, authority.principalId, requestKey)
      .first<{ provider: string; recorded_at: string }>();
    if (existing && existing.provider !== provider)
      return c.json({ error: "request_key_conflict" }, 409);
    if (!existing) {
      const found = await rows(c.env, authority.tenantId, authority.principalId, provider);
      if (!found.length) return c.json({ error: "legacy_connection_not_found" }, 404);
      const applied = await c.env.DB.prepare(
        "INSERT OR IGNORE INTO legacy_connection_revocations (tenant_id,actor_id,request_key,provider,recorded_at) VALUES (?,?,?,?,?)"
      )
        .bind(
          authority.tenantId,
          authority.principalId,
          requestKey,
          provider,
          new Date().toISOString()
        )
        .run();
      if (applied.success !== true) throw new Error("Revocation not committed");
    }
    const receipt = await c.env.DB.prepare(
      "SELECT provider,recorded_at FROM legacy_connection_revocations WHERE tenant_id=? AND actor_id=? AND request_key=?"
    )
      .bind(authority.tenantId, authority.principalId, requestKey)
      .first<{ provider: string; recorded_at: string }>();
    if (!receipt || receipt.provider !== provider)
      return c.json({ error: "request_key_conflict" }, 409);
    const current = await rows(c.env, authority.tenantId, authority.principalId, provider);
    if (
      !current.length ||
      current.some(
        (row) =>
          row.status !== "paused" || row.sync_enabled !== 0 || row.local_credential_present !== 0
      )
    )
      throw new Error("Revocation readback failed");
    return c.json({
      success: true,
      provider,
      status: "paused",
      recordedAt: receipt.recorded_at,
      localAccessRevoked: true,
      providerConsentRevoked: false,
    });
  } catch {
    return c.json(
      {
        error: "legacy_revocation_unconfirmed",
        message: "Read the current connection status before retrying with the same request key.",
      },
      503
    );
  }
});
