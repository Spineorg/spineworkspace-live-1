/**
 * Integration Routes — managed/Nango-backed external connection management
 *
 * Routes:
 *   GET  /api/v1/integrations                      — list tenant's connected integrations
 *   GET  /api/v1/integrations/callback              — Nango OAuth callback (public, redirects to app)
 *   GET  /api/v1/integrations/:provider             — get connection status for a provider
 *   POST /api/v1/integrations/:provider/authorize   — retired; Spine does not own tool OAuth
 *   DELETE /api/v1/integrations/:provider            — disconnect an integration
 *   POST /api/v1/integrations/host-report           — host/managed connector projection ingest
 *   POST /api/v1/integrations/mcp/servers           — register a tenant MCP server
 *   GET  /api/v1/integrations/mcp/servers           — list tenant MCP servers
 *
 * All routes except /callback require JWT auth (tenant + user resolved upstream by gateway).
 * /callback is PUBLIC — intercepted in index.ts before auth; the user is returning from Nango.
 * RBAC: connector:read for reads, connector:create/connector:delete for writes.
 */

import type { Env } from "./index";
import { readHostModelInventory } from "./host-model-inventory";
import { createNangoClient, nangoConnectionId, NangoError } from "./lib/nango-client";
import {
  auditLog,
  completeManagedConnectionChain,
  containsCredentialShape,
  HOST_CONNECTOR_STATUS,
  HOST_ESTATE_REPORT_SCHEMA,
  HOST_ID_PATTERN,
  isManagedConnectionRef,
  MANAGED_REF_PATTERN,
  projectHostConnector,
  projectHostMcpServer,
  projectHostObject,
  PROVIDER_KEY_PATTERN,
  safeParseJson,
  validateHostEstateReport,
  type HostEstateReportEnvelope,
  type HostReportBody,
  type ValidatedHostEstateReport,
} from "@spineworkspace/types";
import {
  mcpRemoteEndpointSchema,
  mcpServerInstanceSchema,
  type McpServerInstance,
} from "@spineworkspace/contracts";
import hostAdaptersConfig from "../../../config/hosts/host-adapters.json";
import {
  allowsFreshConnectorAuthorize,
  findReusableConnectorEcosystem,
} from "./connector-ecosystem-reuse";

function hasPermission(userPermissions: string[], required: string): boolean {
  return userPermissions.some((perm) => {
    if (perm === required || perm === "*:*") return true;
    const [pR, pO] = perm.split(":");
    const [rR, rO] = required.split(":");
    return (pR === rR && pO === "*") || (pR === "*" && pO === rO);
  });
}

interface AuthContext {
  userId: string;
  tenantId: string;
  role: string;
  permissions: string[];
  /** Immutable adapter identity minted into a host-class credential's
   *  Descope access key (customClaims.host_adapter) and resolved by the
   *  gateway during token exchange — never request input. G-16/G-19. */
  hostAdapter?: string;
}

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-tenant-id, x-user-id",
    },
  });
}

interface McpInstanceRow {
  id: string;
  tenant_id: string;
  name: string;
  server_url: string;
  status: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  registry_resource_id?: string | null;
  owner_scope?: string | null;
  owner_target_id?: string | null;
  transport?: string | null;
  configuration_ref?: string | null;
  credential_reference?: string | null;
  authorization_state?: string | null;
  instance_version?: number | null;
  audit_reference?: string | null;
}

function projectRegisteredMcpInstance(row: McpInstanceRow, auth: AuthContext): McpServerInstance {
  const ownerScope =
    row.owner_scope === "platform" || row.owner_scope === "user" ? row.owner_scope : "organization";
  const authorizationState = ["authorized", "expired", "revoked"].includes(
    row.authorization_state ?? ""
  )
    ? (row.authorization_state as "authorized" | "expired" | "revoked")
    : "pending";
  const transport =
    row.transport === "sse" || row.transport === "stdio" ? row.transport : "streamable_http";
  return mcpServerInstanceSchema.parse({
    version: "mcp-server-instance.v1",
    instanceId: row.id,
    registryResourceId: row.registry_resource_id ?? null,
    owner: {
      scope: ownerScope,
      targetId: row.owner_target_id ?? auth.tenantId,
      tenantId: ownerScope === "platform" ? null : auth.tenantId,
      principalId: row.created_by,
    },
    transport,
    endpoint: transport === "stdio" ? null : row.server_url,
    configurationRef: row.configuration_ref ?? `gateway:mcp-server:${row.id}:configuration`,
    credentialReference: row.credential_reference ?? null,
    authorizationState,
    lifecycleState:
      row.status === "revoked" || authorizationState === "revoked" ? "revoked" : "configured",
    instanceVersion: row.instance_version ?? 1,
    auditReference: row.audit_reference ?? `gateway:mcp-server:${row.id}:instance-version:1`,
    updatedAt: row.updated_at,
  });
}

async function readSecret(v: any): Promise<string> {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v.get === "function") {
    try {
      return (await v.get()) || "";
    } catch {
      return "";
    }
  }
  return "";
}

function resolvePermissions(role: string): string[] {
  const ROLE_PERMS: Record<string, string[]> = {
    owner: ["*:*"],
    admin: ["*:*"],
    manager: ["connector:read", "connector:create", "connector:update", "connector:delete"],
    member: ["connector:read"],
    // Host installation principals (Descope access keys, canon 26): report
    // their estate — read + create projections, never update/delete.
    host: ["connector:read", "connector:create"],
    viewer: ["connector:read"],
  };
  return ROLE_PERMS[role.toLowerCase()] || ["connector:read"];
}

export async function routeIntegrationRequest(
  request: Request,
  env: Env,
  auth: AuthContext
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, x-tenant-id, x-user-id",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace("/api/v1/integrations", "");
  const permissions =
    auth.permissions.length > 0 ? auth.permissions : resolvePermissions(auth.role);

  // Host-reported connector projections land BEFORE the Nango client — the
  // host owns these connections, so no Nango credential is involved (or
  // required to be configured) for this path.
  if (path === "/host-report" && request.method === "POST") {
    if (!hasPermission(permissions, "connector:create")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:create" }, 403);
    }
    return handleHostReport(env, auth, request);
  }

  // Persisted estate view — coordinators/UI read what hosts have reported,
  // never a locally-derived scan. Unknown adapters stay "not_reported".
  if (path === "/host-estate" && request.method === "GET") {
    if (!hasPermission(permissions, "connector:read")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:read" }, 403);
    }
    return handleGetHostEstate(env, auth);
  }

  // MCP is a protocol connection, not a Nango provider. Existing members add
  // a server to their tenant registry here; discovery and governed invocation
  // occur later through the MCP Pool.
  if (path === "/mcp/servers" && request.method === "POST") {
    if (!hasPermission(permissions, "connector:create")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:create" }, 403);
    }
    return handleRegisterMcpServer(env, auth, request);
  }
  if (path === "/mcp/servers" && request.method === "GET") {
    if (!hasPermission(permissions, "connector:read")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:read" }, 403);
    }
    return handleListMcpServers(env, auth);
  }

  // GET /api/v1/integrations — list all connected integrations for tenant.
  // Queries D1 tenant_integrations (which tracks both host-connected and managed tools).
  // Does not require external Nango broker configuration.
  if (path === "" || path === "/") {
    if (!hasPermission(permissions, "connector:read")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:read" }, 403);
    }
    return handleListIntegrations(env, auth);
  }

  // Match /:provider or /:provider/authorize (Legacy Nango broker routes)
  const match = path.match(/^\/([a-z0-9_-]+)(\/authorize)?$/);
  if (!match) {
    return json({ error: "Unknown integration endpoint" }, 404);
  }

  const provider = match[1];
  const isAuthorize = Boolean(match[2]);

  // Customer authorize is retired even when a legacy broker secret is present.
  // Host report, listing, status, and projection revocation stay on their own paths.
  if (isAuthorize && request.method === "POST") {
    if (!hasPermission(permissions, "connector:create")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:create" }, 403);
    }
    return json(
      {
        error: "own_connections_retired",
        provider,
        detail:
          "SpineWorkspace does not create its own tool connections. Connect the tool in your AI host (for example ChatGPT) and link the host to SpineWorkspace, or use a managed connection.",
      },
      410
    );
  }

  const nangoSecret = await readSecret(env.NANGO_SECRET_KEY);
  if (!nangoSecret) {
    return json(
      {
        error: "Legacy integration broker not configured",
        message:
          "External OAuth broker is disabled in favor of Host-Connected Architecture (ChatGPT, Claude Desktop, Cursor) or governed MCP tools.",
      },
      503
    );
  }

  const nango = createNangoClient(nangoSecret);

  if (request.method === "GET") {
    if (!hasPermission(permissions, "connector:read")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:read" }, 403);
    }
    return handleGetStatus(env, nango, auth, provider);
  }

  if (request.method === "DELETE") {
    if (!hasPermission(permissions, "connector:delete")) {
      return json({ error: "Forbidden", message: "Missing permission: connector:delete" }, 403);
    }
    return handleDisconnect(env, nango, auth, provider);
  }

  return json({ error: "Method not allowed" }, 405);
}

async function handleRegisterMcpServer(
  env: Env,
  auth: AuthContext,
  request: Request
): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => key !== "name" && key !== "url") ||
    !("name" in body) ||
    typeof body.name !== "string" ||
    !("url" in body) ||
    typeof body.url !== "string"
  ) {
    return json({ error: "name and url are required" }, 400);
  }
  const name = body.name.trim();
  const url = body.url.trim();
  if (!name || name.length > 120 || !url || url.length > 2048)
    return json({ error: "Invalid server name or URL" }, 400);
  const endpoint = mcpRemoteEndpointSchema.safeParse(url);
  if (!endpoint.success) {
    return json({ error: "A valid MCP server URL is required" }, 400);
  }
  const parsed = new URL(endpoint.data);
  if (!env.DB) return json({ error: "Integration store unavailable" }, 503);

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS tenant_mcp_servers (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, server_url TEXT NOT NULL,
      status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      registry_resource_id TEXT, owner_scope TEXT NOT NULL DEFAULT 'organization'
        CHECK(owner_scope IN ('platform','organization','user')),
      owner_target_id TEXT, transport TEXT NOT NULL DEFAULT 'streamable_http'
        CHECK(transport IN ('streamable_http','sse','stdio')),
      configuration_ref TEXT, credential_reference TEXT,
      authorization_state TEXT NOT NULL DEFAULT 'pending'
        CHECK(authorization_state IN ('pending','authorized','expired','revoked')),
      instance_version INTEGER NOT NULL DEFAULT 1 CHECK(instance_version > 0), audit_reference TEXT,
      UNIQUE(tenant_id, server_url)
    )`
  ).run();
  const now = new Date().toISOString();
  const existing = await env.DB.prepare(
    `SELECT * FROM tenant_mcp_servers WHERE tenant_id = ? AND server_url = ? LIMIT 1`
  )
    .bind(auth.tenantId, parsed.toString())
    .first<McpInstanceRow>();

  if (existing && existing.status !== "revoked") {
    return json(
      {
        reuse: true,
        id: existing.id,
        name: existing.name,
        url: existing.server_url,
        status: existing.status,
        instance: projectRegisteredMcpInstance(existing, auth),
        resolution_path: "mcp_pool",
        message:
          "MCP server already registered for this tenant. Use the existing MCP pool binding — do not re-register.",
      },
      200
    );
  }

  const id = existing?.id ?? crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO tenant_mcp_servers
      (id,tenant_id,name,server_url,status,created_by,created_at,updated_at,owner_scope,owner_target_id,transport,configuration_ref,authorization_state,instance_version,audit_reference)
     VALUES (?, ?, ?, ?, 'pending_discovery', ?, ?, ?, 'organization', ?, 'streamable_http', ?, 'pending', 1, ?)
     ON CONFLICT(tenant_id, server_url) DO UPDATE SET
       name=excluded.name,status='pending_discovery',updated_at=excluded.updated_at,
       owner_scope='organization',owner_target_id=excluded.owner_target_id,transport='streamable_http',
       configuration_ref=excluded.configuration_ref,credential_reference=NULL,
       authorization_state='pending',instance_version=tenant_mcp_servers.instance_version+1,
       audit_reference=excluded.audit_reference
     WHERE tenant_mcp_servers.status = 'revoked'`
  )
    .bind(
      id,
      auth.tenantId,
      name,
      parsed.toString(),
      auth.userId,
      now,
      now,
      auth.tenantId,
      `gateway:mcp-server:${id}:configuration`,
      `gateway:mcp-server:${id}:registration`
    )
    .run();
  // A concurrent registration may have won the unique tenant/URL key. Return
  // its persisted identity and status, never the losing candidate ID.
  const persisted = await env.DB.prepare(
    `SELECT * FROM tenant_mcp_servers WHERE tenant_id = ? AND server_url = ? LIMIT 1`
  )
    .bind(auth.tenantId, parsed.toString())
    .first<McpInstanceRow>();
  if (!persisted) return json({ error: "MCP registration readback unavailable" }, 503);
  await auditLog(env.DB, auth.tenantId, auth.userId, "mcp.server.register", `mcp:${parsed.host}`, {
    name,
    url: parsed.origin,
  });
  const reuse = persisted.id !== id || persisted.status !== "pending_discovery";
  return json(
    {
      id: persisted.id,
      name: persisted.name,
      url: persisted.server_url,
      status: persisted.status,
      reuse,
      instance: projectRegisteredMcpInstance(persisted, auth),
    },
    reuse ? 200 : 201
  );
}

async function handleListMcpServers(env: Env, auth: AuthContext): Promise<Response> {
  if (!env.DB) return json({ error: "Integration store unavailable" }, 503);
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS tenant_mcp_servers (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, server_url TEXT NOT NULL,
      status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      registry_resource_id TEXT, owner_scope TEXT NOT NULL DEFAULT 'organization'
        CHECK(owner_scope IN ('platform','organization','user')),
      owner_target_id TEXT, transport TEXT NOT NULL DEFAULT 'streamable_http'
        CHECK(transport IN ('streamable_http','sse','stdio')),
      configuration_ref TEXT, credential_reference TEXT,
      authorization_state TEXT NOT NULL DEFAULT 'pending'
        CHECK(authorization_state IN ('pending','authorized','expired','revoked')),
      instance_version INTEGER NOT NULL DEFAULT 1 CHECK(instance_version > 0), audit_reference TEXT,
      UNIQUE(tenant_id, server_url)
    )`
  ).run();
  const rows = await env.DB.prepare(
    `SELECT * FROM tenant_mcp_servers WHERE tenant_id = ? ORDER BY created_at DESC`
  )
    .bind(auth.tenantId)
    .all<McpInstanceRow>();
  return json({
    servers: (rows.results || []).map((row) => ({
      id: row.id,
      name: row.name,
      url: row.server_url,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      instance: projectRegisteredMcpInstance(row, auth),
    })),
  });
}

// ── Host connector projection ingest ──
//
// SpineWorkspace does not own connections. A host environment (ChatGPT,
// Claude, Perplexity, etc.) reports connectors it has already connected and
// authorized; each report is normalized into `tenant_integrations` as a
// projection — `origin: host_composed | host_delegated` in metadata and a
// `host:{host}:{provider}` sentinel in `nango_connection_id` (the column is
// NOT NULL; the sentinel marks the row as host-sourced, never a Nango handle).
//
// The Discovery Agent's 15-minute sweep picks these rows up automatically and
// the `tenant_spine_config.connected_connectors` permit envelope still decides
// whether they are usable — discovery is automatic, access is never assumed.
//
// A first-party Nango row always wins: a host report can only merge evidence
// into its metadata, never repoint or downgrade the real connection.
//
// Credentials are never accepted: any entry carrying a credential-shaped key
// is rejected outright — projections contain identity, status, and scope only.

export async function handleHostReport(
  env: Env,
  auth: AuthContext,
  request: Request
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "Integration store unavailable" }, 503);

  const body = (await request.json().catch(() => null)) as
    | (HostReportBody & { report?: HostEstateReportEnvelope })
    | null;

  // ── Estate envelope verification (G-19) ─────────────────────────────────
  // A `report` envelope makes the submission a signed self-report: the host
  // field is bound to the caller's minted host_adapter identity (principal
  // attestation) or recorded as an operator import. Host-class callers MUST
  // carry the envelope — an unsigned estate claim from a bound credential is
  // rejected outright (no fallback to a caller-asserted host).
  const isHostActor = auth.role === "host" || Boolean(auth.hostAdapter);
  const hasEnvelope = body?.report !== undefined && body?.report !== null;

  let host: string;
  let validatedReport: ValidatedHostEstateReport | null = null;
  const origin = body?.origin === "host_delegated" ? "host_delegated" : "host_composed";

  if (isHostActor || hasEnvelope) {
    const v = validateHostEstateReport(body?.report, {
      hostAdapter: auth.hostAdapter,
      isHostActor,
    });
    if (!v.ok) {
      const status =
        v.reason === "host_identity_mismatch" || v.reason === "unbound_host_credential" ? 403 : 400;
      return json({ error: v.reason }, status);
    }
    validatedReport = v.report;
    host = v.report.host;
  } else {
    // Legacy operator path — the host claim stays caller-asserted and no
    // report record is persisted (the estate is attributed, not self-reported).
    host = String(body?.host || "")
      .trim()
      .toLowerCase();
    if (!HOST_ID_PATTERN.test(host)) {
      return json(
        { error: "host is required (e.g. chatgpt, claude, perplexity, cursor, grok, devin)" },
        400
      );
    }
  }

  const connectors = Array.isArray(body?.connectors) ? body.connectors : [];
  const mcpServers = Array.isArray(body?.mcp_servers) ? body.mcp_servers : [];
  const objects = Array.isArray(body?.objects) ? body.objects : [];
  if (connectors.length === 0 && mcpServers.length === 0 && objects.length === 0) {
    return json({ error: "connectors[], mcp_servers[] or objects[] required" }, 400);
  }
  if (connectors.length > 100 || mcpServers.length > 100 || objects.length > 500) {
    return json({ error: "too many entries (max 100/100/500)" }, 400);
  }

  // Replay anchor: report_id is UNIQUE per (tenant, host). The claim lands
  // before any projection write so a retried submission is answered from the
  // persisted record, never re-projected.
  if (validatedReport) {
    await ensureHostEstateReportsTable(db);
    const claim = await db
      .prepare(
        `INSERT INTO host_estate_reports
           (id, tenant_id, host, report_id, schema_version, reported_at, received_at,
            attestation, reported_by, summary_json, evidence_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, host, report_id) DO NOTHING`
      )
      .bind(
        crypto.randomUUID(),
        auth.tenantId,
        host,
        validatedReport.reportId,
        HOST_ESTATE_REPORT_SCHEMA,
        validatedReport.reportedAt,
        new Date().toISOString(),
        validatedReport.attestation,
        auth.userId,
        JSON.stringify(validatedReport.summary),
        JSON.stringify({ ...validatedReport.evidence, stage: "received" })
      )
      .run();
    if (Number((claim as { meta?: { changes?: number } })?.meta?.changes ?? 1) === 0) {
      return json({
        success: true,
        duplicate: true,
        report_id: validatedReport.reportId,
        host,
      });
    }
  }

  const results = [];
  for (const entry of connectors) {
    // One canonical projection path — shared with the MCP
    // report_connected_connectors tool via @spineworkspace/types.
    const result = await projectHostConnector(
      db,
      { tenantId: auth.tenantId, userId: auth.userId },
      entry,
      { host, origin }
    );
    results.push(result);
    if (result.outcome === "inserted" || result.outcome === "updated") {
      const reportedScopes = Array.isArray(entry?.scopes)
        ? entry.scopes.filter((s): s is string => typeof s === "string").slice(0, 50)
        : [];
      await completeManagedConnectionChain(
        env,
        { tenantId: auth.tenantId, userId: auth.userId },
        result.provider,
        result.connection_id!,
        host,
        result.status || "unknown",
        reportedScopes,
        result.outcome === "inserted"
      );
    }
  }

  const mcpResults = [];
  for (const server of mcpServers) {
    mcpResults.push(
      await projectHostMcpServer(db, { tenantId: auth.tenantId, userId: auth.userId }, server)
    );
  }

  // Continuity Resource Graph objects (docs/canonical/24) — the host's full
  // estate reports through the same dedup/merge projection as connectors.
  const objectResults = [];
  for (const obj of objects) {
    objectResults.push(
      await projectHostObject(db, { tenantId: auth.tenantId, userId: auth.userId }, obj, {
        host,
        origin,
        ...(validatedReport ? { report: validatedReport } : {}),
      })
    );
  }

  // Fold projection outcomes into the persisted report's evidence — the row
  // is the coordinator-facing receipt of what this report actually changed.
  if (validatedReport) {
    const countBy = (list: { outcome: string }[]) =>
      list.reduce<Record<string, number>>(
        (m, r) => ((m[r.outcome] = (m[r.outcome] || 0) + 1), m),
        {}
      );
    await db
      .prepare(
        `UPDATE host_estate_reports SET evidence_json = ?
          WHERE tenant_id = ? AND host = ? AND report_id = ?`
      )
      .bind(
        JSON.stringify({
          ...validatedReport.evidence,
          stage: "projected",
          outcomes: {
            connectors: countBy(results),
            mcp_servers: countBy(mcpResults),
            objects: countBy(objectResults),
          },
        }),
        auth.tenantId,
        host,
        validatedReport.reportId
      )
      .run();
  }

  await auditLog(db, auth.tenantId, auth.userId, "integration.host_report", `host:${host}`, {
    host,
    origin,
    ...(validatedReport
      ? { report_id: validatedReport.reportId, attestation: validatedReport.attestation }
      : {}),
    providers: results.map((r) => `${r.provider}:${r.outcome}`),
    mcpServers: mcpResults.map((r) => `${r.name}:${r.outcome}`),
    objects: objectResults.map((r) => `${r.object_key}:${r.outcome}`),
  });

  return json({
    success: true,
    ...(validatedReport ? { report_id: validatedReport.reportId } : {}),
    results,
    mcp_servers: mcpResults,
    objects: objectResults,
  });
}

async function ensureHostEstateReportsTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS host_estate_reports (
        id             TEXT PRIMARY KEY,
        tenant_id      TEXT NOT NULL,
        host           TEXT NOT NULL,
        report_id      TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        reported_at    TEXT NOT NULL,
        received_at    TEXT NOT NULL,
        attestation    TEXT NOT NULL,
        reported_by    TEXT NOT NULL,
        summary_json   TEXT NOT NULL DEFAULT '{}',
        evidence_json  TEXT NOT NULL DEFAULT '{}',
        UNIQUE(tenant_id, host, report_id)
      )`
    )
    .run();
}

/**
 * GET /api/v1/integrations/host-estate — persisted estate state per adapter.
 *
 * The coordinator reads what hosts have actually reported. Adapters that have
 * never self-reported are "not_reported" — estate data is never synthesized
 * from absence. Reported hosts outside the current adapter registry are still
 * returned (the report is real evidence even if the adapter left the config).
 */
async function handleGetHostEstate(env: Env, auth: AuthContext): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "Integration store unavailable" }, 503);
  await ensureHostEstateReportsTable(db);

  const rows = await db
    .prepare(
      `SELECT host, report_id, schema_version, reported_at, received_at, attestation, summary_json
         FROM host_estate_reports
        WHERE tenant_id = ?
        ORDER BY received_at DESC`
    )
    .bind(auth.tenantId)
    .all<{
      host?: string;
      report_id?: string;
      schema_version?: string;
      reported_at?: string;
      received_at?: string;
      attestation?: string;
      summary_json?: string;
    }>();

  const latestByHost = new Map<string, (typeof rows.results)[number]>();
  for (const row of rows.results || []) {
    if (row.host && !latestByHost.has(row.host)) latestByHost.set(row.host, row);
  }

  const modelInventory = await readHostModelInventory(db, auth.tenantId);
  const reported = (host: string, kind: string) => {
    const r = latestByHost.get(host)!;
    const summary = safeParseJson(r.summary_json);
    // Older OAuth receipts placed connection metadata among numeric counts.
    // Normalize that exact legacy field without weakening count validation or
    // rewriting stored evidence. Attestation remains explicit in the response.
    if (r.attestation === "oauth_exchange" && summary.connected_via === "oauth_exchange") {
      delete summary.connected_via;
    }
    return {
      id: host,
      kind,
      models: modelInventory.models[host] || [],
      models_state: modelInventory.state,
      host_family: (
        hostAdaptersConfig.adapters as Array<{ id: string; host_family?: string }>
      ).find((adapter) => adapter.id === host)?.host_family,
      state: "reported" as const,
      report_id: r.report_id,
      schema_version: r.schema_version,
      reported_at: r.reported_at,
      received_at: r.received_at,
      attestation: r.attestation,
      summary,
    };
  };

  const adapters = (hostAdaptersConfig.adapters || []) as {
    id: string;
    kind?: string;
    auth?: string;
  }[];
  const hosts = adapters.map((a) => {
    if (latestByHost.has(a.id)) return reported(a.id, a.kind || "unknown");
    return {
      id: a.id,
      kind: a.kind || "unknown",
      state: "not_reported" as const,
      // Whether this adapter is expected to self-report through a bound
      // credential (descope-accesskey) or is file-scope evidence only.
      self_reporting: /^descope-accesskey:/.test(a.auth || ""),
    };
  });
  for (const host of latestByHost.keys()) {
    if (!adapters.some((a) => a.id === host)) hosts.push(reported(host, "unknown"));
  }

  return json({ hosts, observed_at: new Date().toISOString() });
}

// ── Handlers ──

async function handleListIntegrations(env: Env, auth: AuthContext): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "Integration store unavailable" }, 503);

  const result = await db
    .prepare(
      `SELECT id, provider_config_key, status, created_by, metadata, created_at, updated_at
       FROM tenant_integrations WHERE tenant_id = ? ORDER BY created_at DESC`
    )
    .bind(auth.tenantId)
    .all();

  const integrations = result.results.map((row: any) => {
    const metadata = safeParseJson(row.metadata);
    const origin = String(metadata.origin || "");
    const hostReported = origin === "host_composed" || origin === "host_delegated";
    const connected = row.status === "active";
    const ownerHere = Boolean(auth.hostAdapter) && auth.hostAdapter === metadata.host;
    return {
      id: row.id,
      provider: row.provider_config_key,
      status: row.status,
      created_by: row.created_by,
      metadata,
      created_at: row.created_at,
      updated_at: row.updated_at,
      ...(hostReported
        ? {
            owning_host: metadata.host ?? null,
            via: "iw-spine-network",
            connected,
            available: connected && ownerHere,
            authorized: connected && ownerHere,
            executed: false,
          }
        : {}),
    };
  });

  return json({ integrations });
}

// Retained with the legacy broker client. The customer route returns 410 before this can run.
async function handleAuthorize(
  env: Env,
  nango: ReturnType<typeof createNangoClient>,
  auth: AuthContext,
  provider: string,
  request: Request
): Promise<Response> {
  const connectionId = nangoConnectionId(auth.tenantId, provider);

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    /* empty body ok */
  }

  const forceReconnect = body.force_reconnect === true;

  // Reuse the tenant's existing connector ecosystem — no parallel OAuth (canon §6).
  const reusable = await findReusableConnectorEcosystem(env.DB, auth.tenantId, provider, {
    ownerActorId: auth.userId,
  });
  if (reusable && !forceReconnect && !allowsFreshConnectorAuthorize(reusable.status)) {
    return json({
      reuse: true,
      connection_id: reusable.connectionRef,
      provider: reusable.provider,
      status: reusable.status,
      origin: reusable.origin,
      resolution_path: reusable.resolutionPath,
      message:
        "Connector already active for this tenant. Resolve tools through continuity and the " +
        "orchestrator (ADK / MCP pool). Re-authorize only after revoke or with force_reconnect.",
    });
  }

  // A managed/host-owned connection must not be silently replaced by a Nango
  // authorize attempt — the connection lives in the managed layer. Revoke the
  // projection upstream first, or let the report update it.
  if (env.DB) {
    const existing = await env.DB.prepare(
      `SELECT nango_connection_id FROM tenant_integrations
         WHERE tenant_id = ? AND provider_config_key = ?`
    )
      .bind(auth.tenantId, provider)
      .first<{ nango_connection_id?: string | null }>();
    if (existing && isManagedConnectionRef(existing.nango_connection_id)) {
      return json(
        {
          error: "managed_connection_exists",
          message:
            "This provider is connected through the managed connector layer. " +
            "Authorize flows only apply to platform-owned connections — revoke " +
            "the projection first or update it via the host report.",
        },
        409
      );
    }
  }

  if (forceReconnect && !hasPermission(resolvePermissions(auth.role), "connector:update")) {
    return json(
      {
        error: "force_reconnect_forbidden",
        message: "force_reconnect requires connector:update permission.",
      },
      403
    );
  }

  const authUrl = nango.getAuthorizationUrl(provider, connectionId, body.extra_params);

  // Record in D1
  const db = env.DB;
  if (db) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO tenant_integrations (id, tenant_id, provider_config_key, nango_connection_id, status, created_by, metadata, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, '{}', ?, ?)
         ON CONFLICT (tenant_id, provider_config_key) DO UPDATE SET
           nango_connection_id = excluded.nango_connection_id,
           status = 'pending',
           updated_at = excluded.updated_at`
      )
      .bind(id, auth.tenantId, provider, connectionId, auth.userId, now, now)
      .run();

    await auditLog(
      db,
      auth.tenantId,
      auth.userId,
      "integration.authorize",
      `integration:${provider}`,
      { provider }
    );
  }

  return json({ authorization_url: authUrl, connection_id: connectionId });
}

async function handleGetStatus(
  env: Env,
  nango: ReturnType<typeof createNangoClient>,
  auth: AuthContext,
  provider: string
): Promise<Response> {
  // Check local record
  const db = env.DB;
  let localRecord: any = null;
  if (db) {
    localRecord = await db
      .prepare(`SELECT * FROM tenant_integrations WHERE tenant_id = ? AND provider_config_key = ?`)
      .bind(auth.tenantId, provider)
      .first();
  }

  // Managed/host-owned projection: status comes from the recorded evidence,
  // not Nango — we do not own the connection to interrogate.
  if (localRecord && isManagedConnectionRef(localRecord.nango_connection_id)) {
    return json({
      provider,
      status: localRecord.status === "active" ? "connected" : localRecord.status || "unknown",
      connection_id: localRecord.nango_connection_id,
      origin: "managed",
      created_at: localRecord.created_at,
      metadata: safeParseJson(localRecord.metadata),
    });
  }

  const connectionId = nangoConnectionId(auth.tenantId, provider);

  // Check Nango for live status
  try {
    const conn = await nango.getConnection(connectionId, provider);
    const status = conn.credentials?.access_token ? "connected" : "expired";

    // Sync status back to D1 if different
    if (db && localRecord && localRecord.status !== status) {
      await db
        .prepare(
          `UPDATE tenant_integrations SET status = ?, updated_at = datetime('now') WHERE tenant_id = ? AND provider_config_key = ?`
        )
        .bind(status, auth.tenantId, provider)
        .run();
    }

    return json({
      provider,
      status,
      connection_id: connectionId,
      created_at: localRecord?.created_at || conn.created_at,
      metadata: safeParseJson(localRecord?.metadata),
    });
  } catch (e) {
    if (e instanceof NangoError && e.status === 404) {
      return json({ provider, status: "not_connected", connection_id: connectionId });
    }
    throw e;
  }
}

async function handleDisconnect(
  env: Env,
  nango: ReturnType<typeof createNangoClient>,
  auth: AuthContext,
  provider: string
): Promise<Response> {
  const db = env.DB;

  // Managed/host-owned projection: we cannot disconnect upstream — the host
  // owns the connection. Revoke our projection and the managed connection
  // record so nothing binds it here.
  if (db) {
    const existing = await db
      .prepare(
        `SELECT nango_connection_id FROM tenant_integrations
         WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(auth.tenantId, provider)
      .first<{ nango_connection_id?: string | null }>();
    if (existing && isManagedConnectionRef(existing.nango_connection_id)) {
      await db
        .prepare(
          `UPDATE tenant_integrations SET status = 'revoked', updated_at = datetime('now')
           WHERE tenant_id = ? AND provider_config_key = ?`
        )
        .bind(auth.tenantId, provider)
        .run();
      try {
        await db
          .prepare(
            `UPDATE tenant_connections SET status = 'revoked', updated_at = datetime('now')
             WHERE tenant_id = ? AND id = ?`
          )
          .bind(auth.tenantId, existing.nango_connection_id)
          .run();
      } catch {
        // additive table may be absent in older environments — projection revoke stands
      }
      await auditLog(
        db,
        auth.tenantId,
        auth.userId,
        "integration.disconnect",
        `integration:${provider}`,
        {
          provider,
          origin: "managed",
          note: "projection revoked; upstream connection remains host-owned",
        }
      );
      return json({ success: true, provider, status: "revoked", origin: "managed" });
    }
  }

  const connectionId = nangoConnectionId(auth.tenantId, provider);

  try {
    await nango.deleteConnection(connectionId, provider);
  } catch (e) {
    if (!(e instanceof NangoError && e.status === 404)) throw e;
  }

  if (db) {
    await db
      .prepare(
        `UPDATE tenant_integrations SET status = 'revoked', updated_at = datetime('now')
         WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(auth.tenantId, provider)
      .run();

    await auditLog(
      db,
      auth.tenantId,
      auth.userId,
      "integration.disconnect",
      `integration:${provider}`,
      { provider }
    );
  }

  return json({ success: true, provider, status: "revoked" });
}

// ── Nango OAuth Callback (public — no JWT required) ──

export async function handleNangoCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const connectionId =
    url.searchParams.get("connectionId") || url.searchParams.get("connection_id") || "";
  const providerConfigKey =
    url.searchParams.get("providerConfigKey") || url.searchParams.get("provider_config_key") || "";
  const errorType = url.searchParams.get("errorType") || url.searchParams.get("error");

  const appBase = env.APP_URL || "https://app.spineworkspace.com";

  if (errorType) {
    const errorDesc =
      url.searchParams.get("errorDesc") ||
      url.searchParams.get("error_description") ||
      "Authorization failed";
    const redirectUrl = `${appBase}/integrations?error=${encodeURIComponent(errorType)}&provider=${encodeURIComponent(providerConfigKey)}&message=${encodeURIComponent(errorDesc)}`;
    return Response.redirect(redirectUrl, 302);
  }

  if (!connectionId || !providerConfigKey) {
    return Response.redirect(`${appBase}/integrations?error=missing_params`, 302);
  }

  // connectionId format: {tenantId}:{provider}
  const separatorIdx = connectionId.indexOf(":");
  const tenantId = separatorIdx > 0 ? connectionId.substring(0, separatorIdx) : "";
  const provider = separatorIdx > 0 ? connectionId.substring(separatorIdx + 1) : providerConfigKey;

  const db = env.DB;
  let verified = false;
  if (db && tenantId) {
    // Verify the connection is live in Nango before marking active
    const nangoSecret = await readSecret(env.NANGO_SECRET_KEY);
    if (nangoSecret) {
      try {
        const nango = createNangoClient(nangoSecret);
        const conn = await nango.getConnection(connectionId, providerConfigKey);
        verified = Boolean(conn?.credentials?.access_token);
      } catch {
        // Verification failure must never advertise an executable connection.
        verified = false;
      }
    }

    const status = verified ? "active" : "pending";
    await db
      .prepare(
        `UPDATE tenant_integrations SET status = ?, updated_at = datetime('now')
         WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(status, tenantId, providerConfigKey)
      .run();

    await auditLog(db, tenantId, "", "integration.callback", `integration:${provider}`, {
      provider,
      connectionId,
      status,
    });
  }

  const statusParam = verified ? "connected" : "pending";
  const redirectUrl = `${appBase}/integrations?${statusParam}=${encodeURIComponent(provider)}`;
  return Response.redirect(redirectUrl, 302);
}

// ── Helpers ──
// safeParseJson, auditLog, and all host/managed projection helpers now live in
// @spineworkspace/types — see ../types/src/host-connector-projection.ts
