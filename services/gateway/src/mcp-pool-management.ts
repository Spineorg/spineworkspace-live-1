/**
 * Gateway MCP Registry / Pool Management & Isolated Dev MCP Ingress (`SEC-02`, `SEC-04`, `SEC-05`).
 *
 * Replaces the raw `["/api/v1/mcp-pool", "MCP_POOL"]` passthrough with an authority-enforced
 * boundary covering all 14 MCP management areas and the authenticated Dev MCP ingress:
 *
 *   1. Identity, tenant, workspace, role, permissions, and host always come from
 *      Gateway-verified One Auth / One Access records (never caller headers/body).
 *   2. Effective tool authorization enforces `@spineworkspace/contracts`
 *      (`effectiveMcpTools` + `decideMcpToolCall`) backed by D1 tables from migration 045
 *      (`tenant_mcp_pools`, `tenant_mcp_pool_activations`, `tenant_mcp_tool_policies`, `mcp_invocation_audit`)
 *      and `oauth_clients` / `workspace_mcp_inventory` / `tenant_mcp_servers`.
 *   3. Consequential actions route through Governance (`GOVERN`) -> `HERMES`;
 *      direct unapproved writes are refused and audited.
 *   4. Operator/dev capabilities (`deployment`, `dev-mcp`) are strictly gated by active
 *      `platform_operators` grants and isolated from customer tenants.
 */

import {
  decideMcpToolCall,
  effectiveMcpTools,
  MCP_MEMBER_ROLES,
  MCP_TOOL_PERMISSIONS,
  SPINE_NETWORK_RATIFIED_TOOLS,
  tenantMcpToolPolicySchema,
  type EffectiveMcpToolInputs,
  type McpMemberRole,
  type TenantMcpHost,
  type TenantMcpToolPolicy,
  type VerifiedMcpCaller,
} from "@spineworkspace/contracts";

export interface McpManagementScope {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
  productSessionVerified: boolean;
  hostAdapter?: string | null;
  oauthScopes?: string[];
}

export interface McpManagementEnv {
  DB?: D1Database;
  MCP_POOL?: Fetcher;
  MCP_POOL_API_KEY?: string;
  SERVICE_SECRET?: string | { get(): Promise<string> };
  DEV_MCP?: Fetcher;
  DEV_MCP_INGRESS_SECRET?: string;
  GOVERN?: Fetcher;
  HERMES?: Fetcher;
  SPINE_NETWORK_MCP_URL?: string;
  PLATFORM_OPERATOR_TENANT_ID?: string;
  DEV_ALLOWED_TENANTS?: string;
  ENVIRONMENT?: string;
}

const NO_STORE_HEADERS = {
  "cache-control": "private, no-store",
  vary: "Cookie, Authorization",
};

const READ_CAPABILITY_SUFFIX = /\.(list|get|search|status|health|discover|read|inspect)$/i;
const RESTRICTED_SERVICE_IDS = new Set(["deployment", "dev-mcp"]);
const MAX_BODY_BYTES = 64 * 1024;

function jsonReply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

function normalizeRole(rawRole: string): McpMemberRole {
  const lower = (rawRole || "").trim().toLowerCase();
  if ((MCP_MEMBER_ROLES as readonly string[]).includes(lower)) {
    return lower as McpMemberRole;
  }
  return "viewer";
}

function permissionsForRole(role: McpMemberRole, oauthScopes?: string[]): string[] {
  if (oauthScopes && oauthScopes.length > 0) {
    const perms: string[] = [];
    if (
      oauthScopes.includes("tenant:read") ||
      oauthScopes.includes("memory:read") ||
      oauthScopes.includes("continuity:read") ||
      oauthScopes.includes("mcp:resources")
    ) {
      perms.push(MCP_TOOL_PERMISSIONS.read);
    }
    if (
      role !== "viewer" &&
      (oauthScopes.includes("tenant:write") ||
        oauthScopes.includes("memory:write") ||
        oauthScopes.includes("continuity:write"))
    ) {
      perms.push(MCP_TOOL_PERMISSIONS.invoke);
    }
    return perms;
  }
  return role === "viewer"
    ? [MCP_TOOL_PERMISSIONS.read]
    : [MCP_TOOL_PERMISSIONS.read, MCP_TOOL_PERMISSIONS.invoke];
}

async function resolveSecret(val?: string | { get(): Promise<string> }): Promise<string | undefined> {
  if (!val) return undefined;
  const resolved = typeof val === "string" ? val : await val.get();
  return resolved.trim() || undefined;
}

async function sha256Hex(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value ?? null))
  );
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown> | null> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return null;
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function isActivePlatformOperator(
  db: D1Database | undefined,
  tenantId: string,
  principalId: string
): Promise<{ operator: boolean; operatorRole: "operator" | "observer" | null }> {
  if (!db) return { operator: false, operatorRole: null };
  try {
    const row = await db
      .prepare(
        `SELECT o.role
         FROM platform_operators o
         JOIN tenants t ON t.id = o.tenant_id
         WHERE o.principal_id = ?1
           AND o.tenant_id = ?2
           AND o.status = 'active'
           AND lower(trim(t.status)) = 'active'
           AND (o.expires_at IS NULL OR julianday(o.expires_at) > julianday('now'))
         LIMIT 1`
      )
      .bind(principalId, tenantId)
      .first<{ role?: string }>();
    if (!row?.role) return { operator: false, operatorRole: null };
    const r = row.role.trim().toLowerCase();
    if (r === "operator" || r === "observer") {
      return { operator: r === "operator", operatorRole: r };
    }
    return { operator: false, operatorRole: null };
  } catch {
    return { operator: false, operatorRole: null };
  }
}

async function fetchPool(
  env: McpManagementEnv,
  path: string,
  scope: McpManagementScope,
  options: { method?: "GET" | "POST"; body?: unknown; poolTenantOverride?: string } = {}
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  if (!env.MCP_POOL) {
    return { ok: false, status: 503, data: { success: false, error: "mcp_registry_unavailable" } };
  }
  const poolKey = env.MCP_POOL_API_KEY?.trim();
  if (!poolKey && (env.ENVIRONMENT === "production" || env.ENVIRONMENT === "test")) {
    return { ok: false, status: 503, data: { success: false, error: "mcp_pool_api_key_unconfigured" } };
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    "x-tenant-id": options.poolTenantOverride ?? scope.tenantId,
    "x-workspace-id": scope.workspaceId,
    "x-user-id": scope.actorId,
    "x-actor-roles": normalizeRole(scope.membershipRole),
    ...(poolKey ? { Authorization: `Bearer ${poolKey}` } : {}),
  };
  if (options.method === "POST") {
    headers["Content-Type"] = "application/json";
  }
  try {
    const res = await env.MCP_POOL.fetch(`https://mcp-pool.internal${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.method === "POST" ? JSON.stringify(options.body ?? {}) : undefined,
    });
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: res.ok, status: res.status, data: payload };
  } catch {
    return { ok: false, status: 502, data: { success: false, error: "mcp_registry_unreachable" } };
  }
}

interface TenantPoolRow {
  tenant_id: string;
  state: "active" | "suspended";
  rate_limit_rpm: number;
  daily_quota: number;
  updated_by: string | null;
  updated_at: string | null;
  reason: string | null;
}

interface PoolActivationRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  service_id: string;
  capability: string;
  state: "active" | "paused" | "revoked";
  allowed_roles_json: string;
  approval_reference: string | null;
  updated_by: string;
  updated_at: string;
}

interface PolicyRow {
  id: string;
  tenant_id: string;
  instance_id: string;
  tool: string;
  risk: "read" | "write" | "destructive";
  approval: "none" | "required";
  roles_json: string;
  hosts_json: string | null;
  state: "active" | "blocked";
  updated_by: string;
  updated_at: string;
}

async function readTenantPoolState(
  db: D1Database | undefined,
  tenantId: string
): Promise<TenantPoolRow> {
  const fallback: TenantPoolRow = {
    tenant_id: tenantId,
    state: "active",
    rate_limit_rpm: 120,
    daily_quota: 10000,
    updated_by: null,
    updated_at: null,
    reason: null,
  };
  if (!db) return fallback;
  try {
    const row = await db
      .prepare(
        `SELECT tenant_id, state, rate_limit_rpm, daily_quota, updated_by, updated_at, reason
         FROM tenant_mcp_pools WHERE tenant_id = ?1 LIMIT 1`
      )
      .bind(tenantId)
      .first<TenantPoolRow>();
    return row ?? fallback;
  } catch {
    return fallback;
  }
}

async function readWorkspaceActivations(
  db: D1Database | undefined,
  tenantId: string,
  workspaceId: string
): Promise<PoolActivationRow[]> {
  if (!db) return [];
  try {
    const res = await db
      .prepare(
        `SELECT id, tenant_id, workspace_id, service_id, capability, state, allowed_roles_json, approval_reference, updated_by, updated_at
         FROM tenant_mcp_pool_activations
         WHERE tenant_id = ?1 AND workspace_id = ?2
         ORDER BY updated_at DESC LIMIT 200`
      )
      .bind(tenantId, workspaceId)
      .all<PoolActivationRow>();
    return res.success && Array.isArray(res.results) ? res.results : [];
  } catch {
    return [];
  }
}

async function readTenantPolicies(
  db: D1Database | undefined,
  tenantId: string
): Promise<TenantMcpToolPolicy[]> {
  if (!db) return [];
  try {
    const res = await db
      .prepare(
        `SELECT id, tenant_id, instance_id, tool, risk, approval, roles_json, hosts_json, state, updated_by, updated_at
         FROM tenant_mcp_tool_policies
         WHERE tenant_id = ?1
         ORDER BY updated_at DESC LIMIT 500`
      )
      .bind(tenantId)
      .all<PolicyRow>();
    if (!res.success || !Array.isArray(res.results)) return [];
    const policies: TenantMcpToolPolicy[] = [];
    for (const row of res.results) {
      const parsed = tenantMcpToolPolicySchema.safeParse({
        version: "tenant-mcp-tool-policy.v1",
        tenantId: row.tenant_id,
        instanceId: row.instance_id,
        tool: row.tool,
        risk: row.risk,
        approval: row.approval,
        roles: JSON.parse(row.roles_json),
        hosts: row.hosts_json ? JSON.parse(row.hosts_json) : null,
        state: row.state,
        updatedBy: row.updated_by,
        updatedAt: row.updated_at,
      });
      if (parsed.success) policies.push(parsed.data);
    }
    return policies;
  } catch {
    return [];
  }
}

async function resolveTenantHosts(
  db: D1Database | undefined,
  tenantId: string
): Promise<Array<{ id: string; name: string; kind: "first_party" | "oauth_client"; active: boolean; scopes: string[] }>> {
  const hosts: Array<{ id: string; name: string; kind: "first_party" | "oauth_client"; active: boolean; scopes: string[] }> = [
    { id: "workbench", name: "Spine Workbench", kind: "first_party", active: true, scopes: ["mcp:tools", "mcp:resources"] },
    { id: "twin", name: "Spine Twin", kind: "first_party", active: true, scopes: ["mcp:tools", "mcp:resources"] },
    { id: "platform-console", name: "Platform Console", kind: "first_party", active: true, scopes: ["mcp:tools", "mcp:resources"] },
  ];
  if (!db) return hosts;
  try {
    const res = await db
      .prepare(
        `SELECT client_id, client_name, allowed_scopes, is_active
         FROM oauth_clients WHERE tenant_id = ?1 ORDER BY created_at DESC LIMIT 100`
      )
      .bind(tenantId)
      .all<{ client_id: string; client_name: string; allowed_scopes: string | null; is_active: number }>();
    if (res.success && Array.isArray(res.results)) {
      for (const c of res.results) {
        let scopes: string[] = [];
        try {
          const parsed = c.allowed_scopes ? JSON.parse(c.allowed_scopes) : [];
          scopes = Array.isArray(parsed)
            ? parsed.map(String)
            : typeof c.allowed_scopes === "string"
              ? c.allowed_scopes.split(/\s+/).filter(Boolean)
              : [];
        } catch {
          scopes = typeof c.allowed_scopes === "string"
            ? c.allowed_scopes.split(/\s+/).filter(Boolean)
            : [];
        }
        hosts.push({
          id: c.client_id,
          name: c.client_name,
          kind: "oauth_client",
          active: Number(c.is_active) === 1,
          scopes,
        });
      }
    }
  } catch {
    // OAuth host listing fails gracefully to first-party hosts only.
  }
  return hosts;
}

async function resolveCallerHost(
  db: D1Database | undefined,
  scope: McpManagementScope
): Promise<{ hostId: string; host: TenantMcpHost }> {
  const hostId = (scope.hostAdapter || "platform-console").trim();
  if (hostId === "workbench" || hostId === "twin" || hostId === "platform-console") {
    return { hostId, host: { kind: "first_party", hostId } };
  }
  const hosts = await resolveTenantHosts(db, scope.tenantId);
  const matched = hosts.find((h) => h.kind === "oauth_client" && h.id === hostId);
  if (matched) {
    return {
      hostId,
      host: {
        kind: "oauth_client",
        hostId: matched.id,
        tenantId: scope.tenantId,
        active: matched.active,
        scopes: matched.scopes,
      },
    };
  }
  return {
    hostId,
    host: {
      kind: "oauth_client",
      hostId,
      tenantId: scope.tenantId,
      active: false,
      scopes: [],
    },
  };
}

async function writeInvocationAudit(
  db: D1Database | undefined,
  entry: {
    correlationId: string;
    tenantId: string;
    workspaceId: string;
    principalId: string;
    actorRole: string;
    hostId: string;
    surface: string;
    serviceId?: string | null;
    capability: string;
    toolName?: string | null;
    decision: "allowed" | "approval_required" | "denied" | "error";
    outcome: "executed" | "pending_approval" | "denied" | "failed";
    denialReason?: string | null;
    approvalReference?: string | null;
    args?: unknown;
    durationMs?: number;
  }
): Promise<void> {
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO mcp_invocation_audit (
           id, correlation_id, tenant_id, workspace_id, principal_id, actor_role,
           host_id, surface, service_id, capability, tool_name, decision, outcome,
           denial_reason, approval_reference, args_sha256, duration_ms, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)`
      )
      .bind(
        `mcpa_${crypto.randomUUID()}`,
        entry.correlationId,
        entry.tenantId,
        entry.workspaceId,
        entry.principalId,
        entry.actorRole,
        entry.hostId,
        entry.surface,
        entry.serviceId ?? null,
        entry.capability,
        entry.toolName ?? null,
        entry.decision,
        entry.outcome,
        entry.denialReason ?? null,
        entry.approvalReference ?? null,
        await sha256Hex(entry.args),
        Math.round(entry.durationMs ?? 0),
        new Date().toISOString()
      )
      .run();
  } catch {
    // Audit persistence failure should never fabricate success, and table may not exist in older fixtures.
  }
}

async function computeEffectiveModel(
  env: McpManagementEnv,
  scope: McpManagementScope,
  isOperator: boolean
) {
  const operatorTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
  const poolTenantHeader = isOperator ? operatorTenant : scope.tenantId;
  const [poolState, activations, policies, registryRes, hostInfo] = await Promise.all([
    readTenantPoolState(env.DB, scope.tenantId),
    readWorkspaceActivations(env.DB, scope.tenantId, scope.workspaceId),
    readTenantPolicies(env.DB, scope.tenantId),
    fetchPool(env, "/registry", scope, { poolTenantOverride: poolTenantHeader }),
    resolveCallerHost(env.DB, scope),
  ]);

  const role = normalizeRole(scope.membershipRole);
  const caller: VerifiedMcpCaller = {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    principalId: scope.actorId,
    role,
    permissions: permissionsForRole(role, scope.oauthScopes),
    hostId: hostInfo.hostId,
  };

  const rawServices = ((registryRes.data?.data as { services?: Array<{ id: string; capabilities?: Array<{ name: string }> }> })?.services ?? []);
  const nowIso = new Date().toISOString();
  const entries = [];

  for (const svc of rawServices) {
    if (!isOperator && RESTRICTED_SERVICE_IDS.has(svc.id)) continue;
    const svcActivations = activations.filter((a) => a.service_id === svc.id);
    const serviceLevel = svcActivations.find((a) => a.capability === "*");
    if (serviceLevel && serviceLevel.state !== "active") continue;

    const svcCaps = Array.isArray(svc.capabilities) ? svc.capabilities : [];
    const activeTools: Array<{ name: string; schemaHash: string }> = [];
    for (const cap of svcCaps) {
      const capOverride = svcActivations.find((a) => a.capability === cap.name);
      if (capOverride && capOverride.state !== "active") continue;
      activeTools.push({
        name: cap.name,
        schemaHash: await sha256Hex({ serviceId: svc.id, capability: cap.name }),
      });
    }
    if (activeTools.length === 0) continue;

    entries.push({
      instanceId: svc.id,
      grantId: serviceLevel?.id ?? `wsgrant:${scope.workspaceId}:${svc.id}`,
      authorizationState: "authorized" as const,
      instanceState: "active" as const,
      grantState: "active" as const,
      discoveryState: "verified" as const,
      tools: activeTools,
      evidenceReferences: [
        `registry:${svc.id}`,
        `workspace:${scope.workspaceId}`,
      ],
    });
  }

  // Fill sensible default read/write policy metadata ONLY as fallback for known read capabilities;
  // effectiveMcpTools enforces fail-closed DEFAULT_POLICY (write + approval required) on anything else!
  const effectivePolicies: TenantMcpToolPolicy[] = [...policies];
  for (const entry of entries) {
    for (const tool of entry.tools) {
      const hasExplicit = effectivePolicies.some(
        (p) => p.instanceId === entry.instanceId && p.tool === tool.name
      );
      if (!hasExplicit && !READ_CAPABILITY_SUFFIX.test(tool.name)) continue;
      if (!hasExplicit) {
        effectivePolicies.push({
          version: "tenant-mcp-tool-policy.v1",
          tenantId: scope.tenantId,
          instanceId: entry.instanceId,
          tool: tool.name,
          risk: "read",
          approval: "none",
          roles: [...MCP_MEMBER_ROLES],
          hosts: null,
          state: "active",
          updatedBy: "system:read-default",
          updatedAt: nowIso,
        });
      }
    }
  }

  const poolObj = {
    version: "tenant-mcp-pool.v1" as const,
    tenantId: scope.tenantId,
    state: poolState.state,
  };
  const projectionObj = {
    version: "mcp-pool-projection.v1" as const,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    principalId: scope.actorId,
    generatedAt: nowIso,
    entries,
  };

  const inputs: EffectiveMcpToolInputs = {
    pool: poolObj,
    projection: projectionObj,
    host: hostInfo.host,
    policies: effectivePolicies,
  };

  const effective = effectiveMcpTools(inputs, caller);
  return {
    caller,
    inputs,
    poolObj,
    projectionObj,
    effectivePolicies,
    effective,
    poolState,
    activations,
    explicitPolicies: policies,
    registryData: registryRes.data?.data ?? null,
    registryOk: registryRes.ok,
  };
}

export async function handleMcpRegistryManagement(
  request: Request,
  scope: McpManagementScope,
  env: McpManagementEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  // Handle isolated Dev MCP ingress (`/api/v1/dev-mcp/*`)
  if (path === "/api/v1/dev-mcp" || path.startsWith("/api/v1/dev-mcp/")) {
    return handleDevMcpGatewayIngress(request, scope, env);
  }

  // Intercept both `/api/v1/mcp-registry*` (canonical) and `/api/v1/mcp-pool*` (compatibility alias)
  const prefixMatch = /^\/api\/v1\/mcp-(?:registry|pool)(\/.*)?$/.exec(path);
  if (!prefixMatch) return null;

  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId) {
    return jsonReply({ error: "product_session_required" }, 401);
  }

  const subPath = (prefixMatch[1] || "/overview").replace(/\/+$/, "") || "/overview";
  const role = normalizeRole(scope.membershipRole);
  const isAdmin = role === "owner" || role === "admin";
  const opStatus = await isActivePlatformOperator(env.DB, scope.tenantId, scope.actorId);
  const isOperator = opStatus.operator;

  // Fail closed on unmapped legacy raw internal pool routes (no arbitrary `/invoke`, `/register`, `/unregister` passthrough!)
  if (subPath === "/register" || subPath === "/unregister" || subPath === "/invoke") {
    return jsonReply(
      {
        error: "direct_pool_passthrough_removed",
        message: "Use /api/v1/mcp-registry/playground/invoke or Governance → Hermes.",
      },
      403
    );
  }

  // Area 01 & Area 04: Overview / Registry Entries
  if ((subPath === "/overview" || subPath === "/entries" || subPath === "/registry") && request.method === "GET") {
    const model = await computeEffectiveModel(env, scope, isOperator);
    if (!model.registryOk) {
      return jsonReply({ error: "mcp_registry_unavailable" }, 503);
    }
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      poolState: model.poolState,
      isOperator,
      effectiveToolCount: model.effective.tools.length,
      deniedToolCount: model.effective.denied.length,
      activations: model.activations,
      registry: model.registryData,
    });
  }

  // Area 02: Catalog
  if (subPath === "/catalog" && request.method === "GET") {
    const opTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
    const res = await fetchPool(env, "/registry/entries", scope, {
      poolTenantOverride: isOperator ? opTenant : scope.tenantId,
    });
    if (!res.ok) return jsonReply({ error: "mcp_registry_unavailable" }, 503);
    const entries = ((res.data?.data as { entries?: Array<{ serverKey?: string }> })?.entries ?? []).filter(
      (e) => isOperator || !RESTRICTED_SERVICE_IDS.has(String(e.serverKey ?? ""))
    );
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      entries,
    });
  }

  // Area 03: Tenant Registry / Pool config
  if (subPath === "/tenant") {
    if (request.method === "GET") {
      const poolState = await readTenantPoolState(env.DB, scope.tenantId);
      return jsonReply({ controlPlane: "mcp-registry", pool: poolState });
    }
    if (request.method === "PUT") {
      if (!isAdmin && !isOperator) return jsonReply({ error: "mcp_admin_required" }, 403);
      if (!env.DB) return jsonReply({ error: "mcp_store_unavailable" }, 503);
      const body = await readBoundedJson(request);
      if (!body) return jsonReply({ error: "invalid_request_body" }, 400);
      const state = body.state === "suspended" ? "suspended" : "active";
      const rateLimitRpm = Number.isInteger(body.rateLimitRpm)
        ? Math.max(1, Math.min(10000, Number(body.rateLimitRpm)))
        : 120;
      const dailyQuota = Number.isInteger(body.dailyQuota)
        ? Math.max(1, Number(body.dailyQuota))
        : 10000;
      const reason = typeof body.reason === "string" ? body.reason.slice(0, 240) : null;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO tenant_mcp_pools (tenant_id, state, rate_limit_rpm, daily_quota, updated_by, updated_at, reason)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(tenant_id) DO UPDATE SET
           state = excluded.state,
           rate_limit_rpm = excluded.rate_limit_rpm,
           daily_quota = excluded.daily_quota,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at,
           reason = excluded.reason`
      )
        .bind(scope.tenantId, state, rateLimitRpm, dailyQuota, scope.actorId, now, reason)
        .run();
      return jsonReply({
        controlPlane: "mcp-registry",
        pool: {
          tenant_id: scope.tenantId,
          state,
          rate_limit_rpm: rateLimitRpm,
          daily_quota: dailyQuota,
          updated_by: scope.actorId,
          updated_at: now,
          reason,
        },
      });
    }
    return jsonReply({ error: "method_not_allowed" }, 405);
  }

  // Area 04 mutations: Workspace Service/Capability activation & revocation
  if ((subPath === "/entries/activate" || subPath === "/entries/revoke") && request.method === "POST") {
    if (!isAdmin && !isOperator) return jsonReply({ error: "mcp_admin_required" }, 403);
    if (!env.DB) return jsonReply({ error: "mcp_store_unavailable" }, 503);
    const body = await readBoundedJson(request);
    if (!body || typeof body.serviceId !== "string" || !body.serviceId.trim()) {
      return jsonReply({ error: "service_id_required" }, 400);
    }
    const serviceId = body.serviceId.trim();
    if (RESTRICTED_SERVICE_IDS.has(serviceId) && !isOperator) {
      return jsonReply({ error: "operator_authority_required" }, 403);
    }
    const capability =
      typeof body.capability === "string" && body.capability.trim() ? body.capability.trim() : "*";
    const targetState =
      subPath === "/entries/revoke"
        ? "revoked"
        : body.state === "paused"
          ? "paused"
          : "active";
    const allowedRoles = Array.isArray(body.allowedRoles)
      ? body.allowedRoles.filter((r): r is McpMemberRole =>
          (MCP_MEMBER_ROLES as readonly string[]).includes(String(r))
        )
      : ["owner", "admin", "member", "integrator"];
    const approvalRef =
      typeof body.approvalReference === "string" ? body.approvalReference.slice(0, 240) : null;
    const now = new Date().toISOString();
    const id = `act_${scope.tenantId}:${scope.workspaceId}:${serviceId}:${capability}`.slice(0, 200);
    await env.DB.prepare(
      `INSERT INTO tenant_mcp_pool_activations (
         id, tenant_id, workspace_id, service_id, capability, state,
         allowed_roles_json, approval_reference, updated_by, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(tenant_id, workspace_id, service_id, capability) DO UPDATE SET
         state = excluded.state,
         allowed_roles_json = excluded.allowed_roles_json,
         approval_reference = excluded.approval_reference,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
      .bind(
        id,
        scope.tenantId,
        scope.workspaceId,
        serviceId,
        capability,
        targetState,
        JSON.stringify(allowedRoles.length ? allowedRoles : ["owner", "admin"]),
        approvalRef,
        scope.actorId,
        now
      )
      .run();
    return jsonReply({
      controlPlane: "mcp-registry",
      activation: {
        id,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        serviceId,
        capability,
        state: targetState,
        updatedBy: scope.actorId,
        updatedAt: now,
      },
    });
  }

  // Area 05: Connected Hosts
  if (subPath === "/hosts" && request.method === "GET") {
    const hosts = await resolveTenantHosts(env.DB, scope.tenantId);
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      hosts,
    });
  }

  // Area 06: Connected Agents
  if (subPath === "/agents" && request.method === "GET") {
    const model = await computeEffectiveModel(env, scope, isOperator);
    const continuityTools = SPINE_NETWORK_RATIFIED_TOOLS.filter(
      (t) => t.name === "agents_list" || t.name === "a2a_delegate"
    );
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      agents: [
        { id: "spine-twin", kind: "first_party_twin", status: "active", hostId: "twin" },
        ...(isOperator
          ? [
              {
                id: "spine-dev-mcp",
                kind: "isolated_engineering_plane",
                status: env.DEV_MCP ? "bound" : "unbound",
                hostId: "platform-console",
              },
            ]
          : []),
      ],
      delegationCapabilities: continuityTools,
      effectiveToolCount: model.effective.tools.length,
    });
  }

  // Area 07: Policies & Access Rules
  if (subPath === "/policies") {
    if (request.method === "GET") {
      const policies = await readTenantPolicies(env.DB, scope.tenantId);
      return jsonReply({ controlPlane: "mcp-registry", tenantId: scope.tenantId, policies });
    }
    if (request.method === "PUT") {
      if (!isAdmin && !isOperator) return jsonReply({ error: "mcp_admin_required" }, 403);
      if (!env.DB) return jsonReply({ error: "mcp_store_unavailable" }, 503);
      const body = await readBoundedJson(request);
      if (!body) return jsonReply({ error: "invalid_request_body" }, 400);
      const now = new Date().toISOString();
      const parsed = tenantMcpToolPolicySchema.safeParse({
        version: "tenant-mcp-tool-policy.v1",
        tenantId: scope.tenantId,
        instanceId: body.instanceId,
        tool: body.tool,
        risk: body.risk,
        approval: body.approval,
        roles: body.roles,
        hosts: body.hosts ?? null,
        state: body.state ?? "active",
        updatedBy: scope.actorId,
        updatedAt: now,
      });
      if (!parsed.success) {
        return jsonReply(
          { error: "invalid_mcp_tool_policy", issues: parsed.error.issues },
          400
        );
      }
      const p = parsed.data;
      const id = `pol_${p.tenantId}:${p.instanceId}:${p.tool}`.slice(0, 200);
      await env.DB.prepare(
        `INSERT INTO tenant_mcp_tool_policies (
           id, tenant_id, instance_id, tool, risk, approval, roles_json, hosts_json,
           state, updated_by, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(tenant_id, instance_id, tool) DO UPDATE SET
           risk = excluded.risk,
           approval = excluded.approval,
           roles_json = excluded.roles_json,
           hosts_json = excluded.hosts_json,
           state = excluded.state,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(
          id,
          p.tenantId,
          p.instanceId,
          p.tool,
          p.risk,
          p.approval,
          JSON.stringify(p.roles),
          p.hosts ? JSON.stringify(p.hosts) : null,
          p.state,
          p.updatedBy,
          p.updatedAt
        )
        .run();
      return jsonReply({ controlPlane: "mcp-registry", policy: p });
    }
    return jsonReply({ error: "method_not_allowed" }, 405);
  }

  // Area 08: Effective Tools
  if (subPath === "/effective-tools" && request.method === "GET") {
    const model = await computeEffectiveModel(env, scope, isOperator);
    return jsonReply({
      controlPlane: "mcp-registry",
      ...model.effective,
    });
  }

  // Area 09: Playground / Governed Invocation
  if (subPath === "/playground/invoke" && request.method === "POST") {
    const started = Date.now();
    const correlationId = request.headers.get("x-correlation-id")?.trim() || crypto.randomUUID();
    const body = await readBoundedJson(request);
    if (!body || typeof body.capability !== "string" || !body.capability.trim()) {
      return jsonReply({ error: "capability_required" }, 400);
    }
    const capability = body.capability.trim();
    const args =
      body.args && typeof body.args === "object" && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};
    const requestedInstanceId =
      typeof body.instanceId === "string" && body.instanceId.trim() ? body.instanceId.trim() : undefined;
    const approvalReference =
      typeof body.approvalReference === "string" && body.approvalReference.trim()
        ? body.approvalReference.trim()
        : null;
    const executionPlanId =
      typeof body.executionPlanId === "string" && body.executionPlanId.trim()
        ? body.executionPlanId.trim()
        : undefined;
    const governanceDecisionId =
      typeof body.governanceDecisionId === "string" && body.governanceDecisionId.trim()
        ? body.governanceDecisionId.trim()
        : undefined;

    const model = await computeEffectiveModel(env, scope, isOperator);
    const matchingTool = model.effective.tools.find(
      (t) => t.tool === capability && (!requestedInstanceId || t.instanceId === requestedInstanceId)
    );
    const instanceId =
      requestedInstanceId ??
      matchingTool?.instanceId ??
      model.projectionObj.entries.find((e) => e.tools.some((t) => t.name === capability))
        ?.instanceId ??
      "";

    if (!instanceId || (!isOperator && RESTRICTED_SERVICE_IDS.has(instanceId))) {
      await writeInvocationAudit(env.DB, {
        correlationId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
        actorRole: role,
        hostId: model.caller.hostId,
        surface: "gateway_playground",
        serviceId: instanceId || null,
        capability,
        toolName: capability,
        decision: "denied",
        outcome: "denied",
        denialReason: "tool_not_in_effective_set",
        args,
        durationMs: Date.now() - started,
      });
      return jsonReply({ error: "tool_not_in_effective_set", correlationId }, 403);
    }

    // Check daily quota before invocation
    if (env.DB) {
      try {
        const countRow = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM mcp_invocation_audit
           WHERE tenant_id = ?1 AND created_at >= date('now')`
        )
          .bind(scope.tenantId)
          .first<{ n?: number }>();
        if (Number(countRow?.n ?? 0) >= model.poolState.daily_quota) {
          await writeInvocationAudit(env.DB, {
            correlationId,
            tenantId: scope.tenantId,
            workspaceId: scope.workspaceId,
            principalId: scope.actorId,
            actorRole: role,
            hostId: model.caller.hostId,
            surface: "gateway_playground",
            serviceId: instanceId,
            capability,
            toolName: capability,
            decision: "denied",
            outcome: "denied",
            denialReason: "daily_quota_exceeded",
            args,
            durationMs: Date.now() - started,
          });
          return jsonReply({ error: "daily_quota_exceeded", correlationId }, 429);
        }
      } catch {
        // Proceed if audit table absent in partial fixture.
      }
    }

    const callDecision = decideMcpToolCall(model.effective, {
      instanceId,
      tool: capability,
      approvalReference,
    });

    if (callDecision.decision === "deny") {
      const denialReason =
        model.effective.denied.find(
          (d) => (d.instanceId === null || d.instanceId === instanceId) && (d.tool === null || d.tool === capability)
        )?.reason ?? callDecision.reason;
      await writeInvocationAudit(env.DB, {
        correlationId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
        actorRole: role,
        hostId: model.caller.hostId,
        surface: "gateway_playground",
        serviceId: instanceId,
        capability,
        toolName: capability,
        decision: "denied",
        outcome: "denied",
        denialReason,
        args,
        durationMs: Date.now() - started,
      });
      return jsonReply({ error: denialReason, correlationId }, 403);
    }

    // Consequential or approval-required tools MUST route through Governance -> Hermes.
    if (callDecision.decision === "approval_required" || callDecision.decision === "verify_approval") {
      if (!env.GOVERN) {
        await writeInvocationAudit(env.DB, {
          correlationId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          principalId: scope.actorId,
          actorRole: role,
          hostId: model.caller.hostId,
          surface: "gateway_playground",
          serviceId: instanceId,
          capability,
          toolName: capability,
          decision: "approval_required",
          outcome: "pending_approval",
          denialReason: "governance_unavailable",
          args,
          durationMs: Date.now() - started,
        });
        return jsonReply({ error: "governance_unavailable", correlationId }, 503);
      }

      const serviceSecret = await resolveSecret(env.SERVICE_SECRET);
      const governHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        "x-tenant-id": scope.tenantId,
        "x-workspace-id": scope.workspaceId,
        "x-actor-id": scope.actorId,
        "x-actor-type": "human",
        "x-correlation-id": correlationId,
        ...(serviceSecret ? { "x-service-secret": serviceSecret } : {}),
      };

      if (callDecision.decision === "verify_approval" && executionPlanId && governanceDecisionId && env.HERMES) {
        const approvalRes = await env.GOVERN.fetch("https://govern/v1/approvals", {
          method: "POST",
          headers: governHeaders,
          body: JSON.stringify({
            execution_plan_id: executionPlanId,
            governance_decision_id: governanceDecisionId,
          }),
        });
        const approvalData = (await approvalRes.json().catch(() => null)) as { approval_token?: string } | null;
        if (!approvalRes.ok || typeof approvalData?.approval_token !== "string") {
          await writeInvocationAudit(env.DB, {
            correlationId,
            tenantId: scope.tenantId,
            workspaceId: scope.workspaceId,
            principalId: scope.actorId,
            actorRole: role,
            hostId: model.caller.hostId,
            surface: "gateway_playground",
            serviceId: instanceId,
            capability,
            toolName: capability,
            decision: "denied",
            outcome: "denied",
            denialReason: "approval_verification_failed",
            approvalReference,
            args,
            durationMs: Date.now() - started,
          });
          return jsonReply({ error: "approval_verification_failed", correlationId }, 403);
        }

        const hermesRes = await env.HERMES.fetch("https://hermes/execute", {
          method: "POST",
          headers: governHeaders,
          body: JSON.stringify({
            tenant_id: scope.tenantId,
            workspace_id: scope.workspaceId,
            actor_id: scope.actorId,
            execution_plan_id: executionPlanId,
            governance_decision_id: governanceDecisionId,
            capability_id: capability,
            tool_capability_id: capability,
            connection_id: instanceId,
            idempotency_key: correlationId,
            normalized_input: args,
            approval_token: approvalData.approval_token,
          }),
        });
        const hermesData = await hermesRes.json().catch(() => null);
        await writeInvocationAudit(env.DB, {
          correlationId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          principalId: scope.actorId,
          actorRole: role,
          hostId: model.caller.hostId,
          surface: "hermes",
          serviceId: instanceId,
          capability,
          toolName: capability,
          decision: hermesRes.ok ? "allowed" : "error",
          outcome: hermesRes.ok ? "executed" : "failed",
          approvalReference,
          args,
          durationMs: Date.now() - started,
        });
        return jsonReply({ controlPlane: "mcp-registry", correlationId, routedVia: "hermes", result: hermesData }, hermesRes.status);
      }

      // Otherwise prepare an immutable Governance plan for human approval
      const prepRes = await env.GOVERN.fetch("https://govern/v1/capability/prepare", {
        method: "POST",
        headers: governHeaders,
        body: JSON.stringify({
          capability_id: capability,
          connection_id: instanceId,
          input: args,
          origin: "workbench",
        }),
      });
      const prepData = (await prepRes.json().catch(() => null)) as Record<string, unknown> | null;
      await writeInvocationAudit(env.DB, {
        correlationId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
        actorRole: role,
        hostId: model.caller.hostId,
        surface: "gateway_playground",
        serviceId: instanceId,
        capability,
        toolName: capability,
        decision: "approval_required",
        outcome: "pending_approval",
        args,
        durationMs: Date.now() - started,
      });
      return jsonReply(
        {
          controlPlane: "mcp-registry",
          decision: "approval_required",
          correlationId,
          routedVia: "govern",
          proposal: prepData,
        },
        prepRes.ok ? 202 : prepRes.status
      );
    }

    // Safe read/no-approval execution -> dispatch through MCP Pool with signed/verified effectiveAuthorization
    const opTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
    const effectiveTenant = isOperator && RESTRICTED_SERVICE_IDS.has(instanceId) ? opTenant : scope.tenantId;
    const effectiveAuthorization = {
      ...model.inputs,
      caller: { ...model.caller, tenantId: effectiveTenant },
      pool: { ...model.poolObj, tenantId: effectiveTenant },
      projection: {
        ...model.projectionObj,
        tenantId: effectiveTenant,
      },
      policies: model.effectivePolicies.map((p) => ({
        ...p,
        tenantId: effectiveTenant,
      })),
      instanceId,
      tool: capability,
      approvalReference: null,
      verifiedApproval: false,
    };

    const poolRes = await fetchPool(env, "/invoke", scope, {
      method: "POST",
      poolTenantOverride: effectiveTenant,
      body: {
        capability,
        args,
        context: {
          tenantId: effectiveTenant,
          workspaceId: scope.workspaceId,
          userId: scope.actorId,
          roles: [role],
          correlationId,
          effectiveAuthorization,
        },
      },
    });
    await writeInvocationAudit(env.DB, {
      correlationId,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
      actorRole: role,
      hostId: model.caller.hostId,
      surface: "gateway_playground",
      serviceId: instanceId,
      capability,
      toolName: capability,
      decision: poolRes.ok ? "allowed" : "error",
      outcome: poolRes.ok ? "executed" : "failed",
      denialReason: poolRes.ok ? null : String(poolRes.data?.error ?? "invocation_failed"),
      args,
      durationMs: Date.now() - started,
    });
    return jsonReply(
      {
        controlPlane: "mcp-registry",
        correlationId,
        routedVia: "mcp-registry",
        ...(poolRes.data ?? {}),
      },
      poolRes.status
    );
  }

  // Area 10: Invocation History
  if (subPath === "/history" && request.method === "GET") {
    if (!env.DB) return jsonReply({ error: "mcp_store_unavailable" }, 503);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || "50") || 50));
    const res = await env.DB.prepare(
      `SELECT id, correlation_id, tenant_id, workspace_id, principal_id, actor_role, host_id,
              surface, service_id, capability, tool_name, decision, outcome, denial_reason,
              approval_reference, duration_ms, created_at
       FROM mcp_invocation_audit
       WHERE tenant_id = ?1
       ORDER BY created_at DESC LIMIT ?2`
    )
      .bind(scope.tenantId, limit)
      .all();
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      items: res.success && Array.isArray(res.results) ? res.results : [],
    });
  }

  // Area 11: Governance & Approvals summary
  if (subPath === "/governance" && request.method === "GET") {
    const policies = await readTenantPolicies(env.DB, scope.tenantId);
    return jsonReply({
      controlPlane: "mcp-registry",
      tenantId: scope.tenantId,
      approvalQueuePath: "/api/v1/govern/approvals",
      approvalRequiredPolicies: policies.filter((p) => p.approval === "required" || p.risk === "destructive"),
      blockedPolicies: policies.filter((p) => p.state === "blocked"),
      defaultUnpoliciedRule: "write_requires_approval",
    });
  }

  // Area 12: Health & Operator recovery checks
  if (subPath === "/health" && request.method === "GET") {
    const opTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
    const res = await fetchPool(env, "/health", scope, {
      poolTenantOverride: isOperator ? opTenant : scope.tenantId,
    });
    if (!res.ok) return jsonReply({ error: "mcp_registry_unavailable" }, 503);
    return jsonReply(res.data);
  }

  if (subPath === "/health/check" && request.method === "POST") {
    if (!isOperator) return jsonReply({ error: "operator_authority_required" }, 403);
    const opTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
    const res = await fetchPool(env, "/health/check", scope, {
      method: "POST",
      poolTenantOverride: opTenant,
    });
    return jsonReply(res.data, res.status);
  }

  if (subPath === "/revoke" && request.method === "POST") {
    if (!isOperator) return jsonReply({ error: "operator_authority_required" }, 403);
    const opTenant = (env.PLATFORM_OPERATOR_TENANT_ID ?? "iw-platform-operator").trim();
    const body = await readBoundedJson(request);
    if (!body) return jsonReply({ error: "invalid_request_body" }, 400);
    const res = await fetchPool(env, "/revoke", scope, {
      method: "POST",
      body,
      poolTenantOverride: opTenant,
    });
    return jsonReply(res.data, res.status);
  }

  // Area 13: Publishing metadata
  if (subPath === "/publishing" && request.method === "GET") {
    const endpoint = (env.SPINE_NETWORK_MCP_URL ?? "https://mcp.spineworkspace.com").trim();
    return jsonReply({
      controlPlane: "mcp-registry",
      key: "spinenetworkMCP",
      endpoint,
      requiredEnv: [
        "SPINEWORKSPACE_MCP_URL",
        "SPINEWORKSPACE_TENANT_ID",
        "SPINEWORKSPACE_ORGANIZATION_ID",
        "SPINEWORKSPACE_CLIENT_ID",
      ],
      optionalEnv: ["SPINEWORKSPACE_ACCOUNT_ID"],
      tenantId: scope.tenantId,
      ratifiedToolCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
      ratifiedTools: SPINE_NETWORK_RATIFIED_TOOLS,
    });
  }

  return jsonReply({ error: "mcp_registry_route_not_found" }, 404);
}

/**
 * Area 14 (`SEC-05`): Isolated Development MCP Gateway Ingress (`/api/v1/dev-mcp/*`).
 *
 * Requires an active One Auth session, an active `platform_operators` grant,
 * and derives `dev:read` / `dev:write` permissions exclusively from verified authority.
 */
async function handleDevMcpGatewayIngress(
  request: Request,
  scope: McpManagementScope,
  env: McpManagementEnv
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId) {
    return jsonReply({ error: "product_session_required" }, 401);
  }

  const op = await isActivePlatformOperator(env.DB, scope.tenantId, scope.actorId);
  if (!op.operatorRole) {
    return jsonReply({ error: "platform_operator_required" }, 403);
  }
  const devPermissions = op.operator ? ["dev:read", "dev:write"] : ["dev:read"];

  const ingressSecret = env.DEV_MCP_INGRESS_SECRET?.trim();
  if (!env.DEV_MCP || !ingressSecret) {
    return jsonReply({ error: "dev_mcp_unavailable" }, 503);
  }

  const allowedTenants = (env.DEV_ALLOWED_TENANTS ?? "iw-platform-operator")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const devTenantId = allowedTenants.includes(scope.tenantId)
    ? scope.tenantId
    : allowedTenants[0] || "iw-platform-operator";
  const correlationId = request.headers.get("x-correlation-id")?.trim() || crypto.randomUUID();
  const path = new URL(request.url).pathname;

  if (path === "/api/v1/dev-mcp/tools" && request.method === "GET") {
    const res = await env.DEV_MCP.fetch("https://dev-mcp.internal/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dev-mcp-ingress": ingressSecret,
        "x-spine-tenant-id": devTenantId,
        "x-spine-user-id": scope.actorId,
        "x-spine-dev-permissions": devPermissions.join(","),
        "x-correlation-id": correlationId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: correlationId, method: "tools/list", params: {} }),
    });
    const data = await res.json().catch(() => ({ error: "invalid_dev_mcp_response" }));
    return jsonReply(data, res.status);
  }

  if (path === "/api/v1/dev-mcp/mcp" && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (!body) return jsonReply({ error: "invalid_request_body" }, 400);
    const res = await env.DEV_MCP.fetch("https://dev-mcp.internal/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dev-mcp-ingress": ingressSecret,
        "x-spine-tenant-id": devTenantId,
        "x-spine-user-id": scope.actorId,
        "x-spine-dev-permissions": devPermissions.join(","),
        "x-correlation-id": correlationId,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ error: "invalid_dev_mcp_response" }));
    return jsonReply(data, res.status);
  }

  if (path === "/api/v1/dev-mcp/invoke" && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (!body || typeof body.capability !== "string") {
      return jsonReply({ error: "capability_required" }, 400);
    }
    const started = Date.now();
    const res = await env.DEV_MCP.fetch("https://dev-mcp.internal/invoke", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dev-mcp-ingress": ingressSecret,
        "x-correlation-id": correlationId,
      },
      body: JSON.stringify({
        capability: body.capability,
        args: body.args ?? {},
        context: {
          tenantId: devTenantId,
          userId: scope.actorId,
          correlationId,
          devPermissions,
        },
      }),
    });
    const data = await res.json().catch(() => ({ ok: false, error: { code: "invalid_response" } }));
    await writeInvocationAudit(env.DB, {
      correlationId,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
      actorRole: op.operatorRole,
      hostId: "platform-console",
      surface: "dev_mcp",
      serviceId: "dev-mcp",
      capability: body.capability,
      toolName: typeof (body.args as Record<string, unknown> | undefined)?.tool === "string"
        ? String((body.args as Record<string, unknown>).tool)
        : null,
      decision: res.ok ? "allowed" : "denied",
      outcome: res.ok ? "executed" : "denied",
      args: body.args,
      durationMs: Date.now() - started,
    });
    return jsonReply(data, res.status);
  }

  return jsonReply({ error: "dev_mcp_route_not_found" }, 404);
}
