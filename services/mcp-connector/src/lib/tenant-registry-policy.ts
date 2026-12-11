/**
 * Tenant MCP Registry & Tool Policy Enforcement (`services/mcp-connector`)
 *
 * Enforces Gateway/045 tenant registry controls (`tenant_mcp_pools`,
 * `tenant_mcp_pool_activations`, `tenant_mcp_tool_policies`, `oauth_clients`)
 * at runtime on `mcp.spineworkspace.com` (`continuity-bridge`, `mcp-server`,
 * and REST tool handlers).
 *
 * Precedence:
 *   1. Revoked or cross-tenant `oauth_clients` fails closed immediately.
 *   2. `tenant_mcp_pools.state === 'suspended'` blocks all list and call ops.
 *   3. Explicit workspace/service activations in `tenant_mcp_pool_activations`
 *      block paused/revoked services or mismatched roles.
 *   4. `tenant_mcp_tool_policies` enforces blocked tools, allowed roles,
 *      allowed hosts/clients, and required approval references.
 */

export interface RegistryPolicyActor {
  tenant_id: string;
  user_id: string;
  roles: string[];
  workspace_id?: string;
  client_id?: string;
  host_adapter?: string;
  scope?: string;
}

export interface RegistryPolicyDecision {
  allowed: boolean;
  code?:
    | "oauth_client_inactive"
    | "tenant_pool_suspended"
    | "workspace_activation_inactive"
    | "activation_role_denied"
    | "tool_policy_blocked"
    | "tool_role_denied"
    | "tool_host_denied"
    | "approval_required"
    | "daily_quota_exceeded";
  reason?: string;
}

interface TenantPoolRow {
  state: string;
  daily_quota?: number;
  reason?: string | null;
}

interface PoolActivationRow {
  workspace_id: string;
  service_id: string;
  capability: string;
  state: string;
  allowed_roles_json: string;
}

interface ToolPolicyRow {
  instance_id: string;
  tool: string;
  risk: string;
  approval: string;
  roles_json: string;
  hosts_json: string | null;
  state: string;
}

interface OAuthClientRow {
  client_id: string;
  tenant_id: string | null;
  is_active: number | boolean;
}

const CONNECTOR_SERVICE_IDS = new Set([
  "*",
  "mcp-connector",
  "spine-network-mcp",
  "spineworkspace-mcp",
  "continuity-bridge",
  "iw-spine-network",
]);

const ROLE_CANONICAL_MAP: Record<string, string[]> = {
  owner: ["owner", "admin"],
  admin: ["admin", "owner"],
  administrator: ["admin"],
  "platform-admin": ["admin", "platform_admin"],
  platform_admin: ["admin", "platform_admin"],
  "tenant-admin": ["admin", "tenant_admin"],
  tenant_admin: ["admin", "tenant_admin"],
  "super-admin": ["admin"],
  superadmin: ["admin"],
  integrator: ["integrator", "member"],
  operator: ["operator", "member"],
  manager: ["manager", "member"],
  approver: ["approver", "member"],
  editor: ["editor", "member"],
  contributor: ["contributor", "member"],
  analyst: ["analyst", "member"],
  member: ["member"],
  viewer: ["viewer"],
  guest: ["guest", "viewer"],
  triagebot: ["triagebot", "admin"],
  host: ["host", "member"],
  internal: ["internal", "admin"],
};

function normalizeRoles(rawRoles: string[]): Set<string> {
  const normalized = new Set<string>();
  for (const role of rawRoles) {
    const key = String(role || "").trim().toLowerCase();
    if (!key) continue;
    normalized.add(key);
    for (const mapped of ROLE_CANONICAL_MAP[key] || []) {
      normalized.add(mapped);
    }
  }
  return normalized;
}

function parseJsonStringArray(raw: string | null | undefined): string[] | null {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean)
      : null;
  } catch {
    return null;
  }
}

function hasAnyRole(actorRoles: Set<string>, allowedRoles: string[] | null): boolean {
  if (allowedRoles === null) return true;
  if (allowedRoles.length === 0) return false;
  if (allowedRoles.includes("*")) return true;
  return allowedRoles.some((role) => actorRoles.has(role));
}

function actorHostTokens(actor: RegistryPolicyActor): string[] {
  return [actor.client_id, actor.host_adapter]
    .map((v) => String(v || "").trim().toLowerCase())
    .filter(Boolean);
}

function hasApprovalReference(args: Record<string, unknown> | undefined): boolean {
  if (!args) return false;
  for (const key of ["approval_reference", "approval_id", "governance_decision_ref"]) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) return true;
  }
  return false;
}

function isOptionalTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    /no such table/i.test(msg) ||
    /does not exist/i.test(msg) ||
    /not a function/i.test(msg)
  );
}

async function queryPoolRow(
  db: D1Database,
  tenantId: string
): Promise<TenantPoolRow | null> {
  try {
    return await db
      .prepare(
        `SELECT state, daily_quota, reason
         FROM tenant_mcp_pools WHERE tenant_id = ? LIMIT 1`
      )
      .bind(tenantId)
      .first<TenantPoolRow>();
  } catch (err) {
    if (isOptionalTableError(err)) return null;
    throw err;
  }
}

async function queryOAuthClient(
  db: D1Database,
  clientId: string
): Promise<OAuthClientRow | null> {
  try {
    return await db
      .prepare(
        `SELECT client_id, tenant_id, is_active
         FROM oauth_clients WHERE client_id = ? LIMIT 1`
      )
      .bind(clientId)
      .first<OAuthClientRow>();
  } catch (err) {
    if (isOptionalTableError(err)) return null;
    throw err;
  }
}

async function queryActivations(
  db: D1Database,
  tenantId: string,
  workspaceId?: string
): Promise<PoolActivationRow[]> {
  try {
    const res = workspaceId
      ? await db
          .prepare(
            `SELECT workspace_id, service_id, capability, state, allowed_roles_json
             FROM tenant_mcp_pool_activations
             WHERE tenant_id = ? AND workspace_id IN (?, '*')`
          )
          .bind(tenantId, workspaceId)
          .all<PoolActivationRow>()
      : await db
          .prepare(
            `SELECT workspace_id, service_id, capability, state, allowed_roles_json
             FROM tenant_mcp_pool_activations
             WHERE tenant_id = ? AND workspace_id = '*'`
          )
          .bind(tenantId)
          .all<PoolActivationRow>();
    return (res?.results ?? []).filter((r) =>
      CONNECTOR_SERVICE_IDS.has(String(r.service_id || "").trim().toLowerCase())
    );
  } catch (err) {
    if (isOptionalTableError(err)) return [];
    throw err;
  }
}

async function queryPolicies(
  db: D1Database,
  tenantId: string
): Promise<ToolPolicyRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT instance_id, tool, risk, approval, roles_json, hosts_json, state
         FROM tenant_mcp_tool_policies
         WHERE tenant_id = ?
         LIMIT 500`
      )
      .bind(tenantId)
      .all<ToolPolicyRow>();
    return res?.results ?? [];
  } catch (err) {
    if (isOptionalTableError(err)) return [];
    throw err;
  }
}

async function isDailyQuotaExceeded(
  db: D1Database,
  tenantId: string,
  dailyQuota: number
): Promise<boolean> {
  if (!Number.isFinite(dailyQuota) || dailyQuota <= 0) return false;
  try {
    const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM mcp_invocation_audit
         WHERE tenant_id = ? AND created_at >= ?`
      )
      .bind(tenantId, dayStart)
      .first<{ count: number }>();
    return Number(row?.count ?? 0) >= dailyQuota;
  } catch {
    return false;
  }
}

interface PolicyContext {
  pool: TenantPoolRow | null;
  activations: PoolActivationRow[];
  policies: ToolPolicyRow[];
  actorRoles: Set<string>;
  hosts: string[];
  oauthClientDenied: RegistryPolicyDecision | null;
}

async function loadPolicyContext(
  db: D1Database,
  actor: RegistryPolicyActor
): Promise<PolicyContext> {
  const [pool, oauthClient, activations, policies] = await Promise.all([
    queryPoolRow(db, actor.tenant_id),
    actor.client_id ? queryOAuthClient(db, actor.client_id) : Promise.resolve(null),
    queryActivations(db, actor.tenant_id, actor.workspace_id),
    queryPolicies(db, actor.tenant_id),
  ]);

  let oauthClientDenied: RegistryPolicyDecision | null = null;
  if (oauthClient) {
    const active = oauthClient.is_active === 1 || oauthClient.is_active === true;
    const tenantMismatch =
      Boolean(oauthClient.tenant_id) && oauthClient.tenant_id !== actor.tenant_id;
    if (!active || tenantMismatch) {
      oauthClientDenied = {
        allowed: false,
        code: "oauth_client_inactive",
        reason: tenantMismatch
          ? "OAuth client does not belong to the active tenant"
          : "OAuth client has been revoked or deactivated",
      };
    }
  }

  return {
    pool,
    activations,
    policies,
    actorRoles: normalizeRoles(actor.roles),
    hosts: actorHostTokens(actor),
    oauthClientDenied,
  };
}

function pickActivationForTool(
  activations: PoolActivationRow[],
  toolName: string,
  workspaceId?: string
): PoolActivationRow | undefined {
  const candidates = activations.filter(
    (a) => a.capability === toolName || a.capability === "*"
  );
  if (candidates.length === 0) return undefined;
  const score = (a: PoolActivationRow): number => {
    let s = 0;
    if (a.capability === toolName) s += 4;
    if (workspaceId && a.workspace_id === workspaceId) s += 2;
    if (a.service_id !== "*") s += 1;
    return s;
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

function matchingPoliciesForTool(
  policies: ToolPolicyRow[],
  toolName: string
): ToolPolicyRow[] {
  const relevant = policies.filter((p) => {
    const instanceKey = String(p.instance_id || "").trim().toLowerCase();
    const matchesInstance =
      CONNECTOR_SERVICE_IDS.has(instanceKey) || p.tool === toolName;
    return matchesInstance && (p.tool === toolName || p.tool === "*");
  });
  const exact = relevant.filter((p) => p.tool === toolName);
  return exact.length > 0 ? exact : relevant;
}

function evaluateToolWithContext(
  ctx: PolicyContext,
  toolName: string,
  workspaceId?: string,
  args?: Record<string, unknown>,
  options: { checkApproval?: boolean } = {}
): RegistryPolicyDecision {
  if (ctx.oauthClientDenied) return ctx.oauthClientDenied;

  if (ctx.pool?.state === "suspended") {
    return {
      allowed: false,
      code: "tenant_pool_suspended",
      reason: ctx.pool.reason || "Tenant MCP registry pool is suspended",
    };
  }

  const activation = pickActivationForTool(ctx.activations, toolName, workspaceId);
  if (activation) {
    if (activation.state !== "active") {
      return {
        allowed: false,
        code: "workspace_activation_inactive",
        reason: `MCP capability '${toolName}' is ${activation.state} for this workspace`,
      };
    }
    const allowedRoles = parseJsonStringArray(activation.allowed_roles_json);
    if (!hasAnyRole(ctx.actorRoles, allowedRoles)) {
      return {
        allowed: false,
        code: "activation_role_denied",
        reason: `Actor role is not authorized by workspace MCP activation for '${toolName}'`,
      };
    }
  }

  const policies = matchingPoliciesForTool(ctx.policies, toolName);
  for (const policy of policies) {
    if (policy.state === "blocked") {
      return {
        allowed: false,
        code: "tool_policy_blocked",
        reason: `Tool '${toolName}' is blocked by tenant MCP tool policy`,
      };
    }
    const allowedRoles = parseJsonStringArray(policy.roles_json);
    if (!hasAnyRole(ctx.actorRoles, allowedRoles)) {
      return {
        allowed: false,
        code: "tool_role_denied",
        reason: `Actor role is not permitted for tool '${toolName}'`,
      };
    }
    const allowedHosts = parseJsonStringArray(policy.hosts_json);
    if (allowedHosts !== null && !allowedHosts.includes("*")) {
      if (ctx.hosts.length === 0 || !ctx.hosts.some((h) => allowedHosts.includes(h))) {
        return {
          allowed: false,
          code: "tool_host_denied",
          reason: `Host/client is not authorized for tool '${toolName}'`,
        };
      }
    }
    if (options.checkApproval && policy.approval === "required" && !hasApprovalReference(args)) {
      return {
        allowed: false,
        code: "approval_required",
        reason: `Tool '${toolName}' requires an explicit governance approval reference`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Filter advertised MCP tool list against tenant pool state, workspace
 * activations, and tool-level policies. Does not require approval references
 * when listing tools (so tools requiring approval stay discoverable).
 */
export async function filterToolsByTenantRegistryPolicy<T extends { name: string }>(
  db: D1Database | undefined,
  actor: RegistryPolicyActor,
  tools: T[]
): Promise<T[]> {
  if (!db || tools.length === 0) return tools;
  const ctx = await loadPolicyContext(db, actor);
  if (ctx.oauthClientDenied || ctx.pool?.state === "suspended") {
    return [];
  }
  return tools.filter(
    (tool) =>
      evaluateToolWithContext(ctx, tool.name, actor.workspace_id, undefined, {
        checkApproval: false,
      }).allowed
  );
}

/**
 * Enforce tenant registry state, OAuth client status, workspace activation,
 * tool policies, approval requirements, and daily quota before dispatching
 * a tool call.
 */
export async function enforceTenantRegistryToolAccess(
  db: D1Database | undefined,
  actor: RegistryPolicyActor,
  toolName: string,
  args?: Record<string, unknown>
): Promise<RegistryPolicyDecision> {
  if (!db) return { allowed: true };
  const ctx = await loadPolicyContext(db, actor);
  const decision = evaluateToolWithContext(ctx, toolName, actor.workspace_id, args, {
    checkApproval: true,
  });
  if (!decision.allowed) return decision;

  if (ctx.pool?.daily_quota && (await isDailyQuotaExceeded(db, actor.tenant_id, ctx.pool.daily_quota))) {
    return {
      allowed: false,
      code: "daily_quota_exceeded",
      reason: "Tenant MCP registry daily invocation quota exceeded",
    };
  }

  return { allowed: true };
}
