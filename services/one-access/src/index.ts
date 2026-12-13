/**
 * One Access — trusted claims resolution.
 *
 * Canon (docs/canon/ECOSYSTEM_MAP.md): One Access owns identity, session, and
 * tenant/workspace/role/profile resolution and produces the trusted claims the
 * Gateway consumes. It never owns business truth or tool execution.
 *
 * Authority: deny-by-default. A missing membership produces no privileges.
 * Field policy is derived from role-based department membership — never a
 * wildcard. A valid token without membership is DENY, not auto-provision.
 */

import { WorkerEntrypoint } from "cloudflare:workers";

export interface Env {
  DB: D1Database;
}

interface ProjectionIdentity {
  tenantId: string;
  workspaceId: string;
  principalId: string;
}

/** Bounded context limits — mirror MAX_PROJECTION_CONTEXT_LIMITS. */
const CONTEXT_LIMITS = {
  maxEntities: 100,
  maxRelationships: 500,
  relationshipDepth: 3,
  maxFields: 50,
  maxContextBytes: 262_144,
} as const;

/**
 * Department ids this service may resolve claims for. Role/department rules in
 * the projection manifests key off these ids; membership is what the tenant
 * store records, not what the caller asks for.
 */
const ALL_DEPARTMENT_IDS = [
  "account-success",
  "cs",
  "technical-account-success",
  "sales",
  "founder",
  "founderops",
  "operations",
  "businessops",
  "ops",
  "bizops",
  "finance",
  "revops",
  "marketing",
  "content",
  "campaigns",
  "engineering",
  "productengineering",
  "product",
  "support",
  "service",
  "legal",
  "humanresources",
  "personal",
  "bizops",
  "business-intelligence",
  "book-of-records",
  "knowledge-management",
  "brandstore",
  "orgmemory",
] as const;

/** Department → spineworkspace workbench host (audience). */
const DEPARTMENT_HOST: Record<string, string> = {
  "account-success": "account-success.spineworkspace.com",
  cs: "account-success.spineworkspace.com",
  "technical-account-success": "technical-account-success.spineworkspace.com",
  sales: "sales.spineworkspace.com",
  founder: "founder.spineworkspace.com",
  founderops: "founder.spineworkspace.com",
  operations: "operations.spineworkspace.com",
  businessops: "operations.spineworkspace.com",
  bizops: "operations.spineworkspace.com",
  ops: "ops.spineworkspace.com",
  finance: "finance.spineworkspace.com",
  revops: "revops.spineworkspace.com",
  marketing: "marketing.spineworkspace.com",
  content: "content.spineworkspace.com",
  campaigns: "campaigns.spineworkspace.com",
  engineering: "engineering.spineworkspace.com",
  productengineering: "engineering.spineworkspace.com",
  product: "engineering.spineworkspace.com",
  support: "support.spineworkspace.com",
  service: "service.spineworkspace.com",
  legal: "legal.spineworkspace.com",
  humanresources: "humanresources.spineworkspace.com",
  personal: "personal.spineworkspace.com",
};

const OWNER_CLAIMS = {
  roleIds: [
    "founder",
    "executive",
    "account-success",
    "sales",
    "operations",
    "finance",
    "marketing",
    "engineering",
    "support",
    "legal",
    "humanresources",
  ],
  departmentIds: [...ALL_DEPARTMENT_IDS],
  permissions: [
    "work:read",
    "work:write",
    "spine:store:propose",
    "twin:ask",
    "twin:assign",
    "proposal:approve",
    "platform:governance:read",
  ],
} as const;

const ADMIN_CLAIMS = {
  roleIds: ["operations", "account-success", "sales", "support", "finance"],
  departmentIds: [...ALL_DEPARTMENT_IDS],
  permissions: [
    "work:read",
    "work:write",
    "spine:store:propose",
    "twin:ask",
    "twin:assign",
    "proposal:approve",
    "platform:governance:read",
  ],
} as const;

const MEMBER_CLAIMS = {
  roleIds: ["account-success"],
  departmentIds: ["account-success", "cs"],
  permissions: ["work:read"],
} as const;

function claimsForRole(role: string) {
  if (role === "owner") return OWNER_CLAIMS;
  if (role === "admin") return ADMIN_CLAIMS;
  return MEMBER_CLAIMS;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readIdentity(request: Request): Promise<ProjectionIdentity | null> {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/resolve") return null;
  const body = (await request.json().catch(() => null)) as Partial<ProjectionIdentity> | null;
  if (
    !body ||
    typeof body.tenantId !== "string" ||
    typeof body.workspaceId !== "string" ||
    typeof body.principalId !== "string" ||
    !body.tenantId ||
    !body.principalId
  ) {
    return null;
  }
  return { tenantId: body.tenantId, workspaceId: body.workspaceId, principalId: body.principalId };
}

interface PrincipalRow {
  id: string;
  tenant_id: string;
  role: string;
  status: string;
  department: string | null;
  metadata: string | null;
}

async function loadPrincipal(
  db: D1Database,
  identity: ProjectionIdentity
): Promise<PrincipalRow | null> {
  const row = await db
    .prepare(
      `SELECT COALESCE(principal_id, id) AS id, tenant_id, role, status, metadata FROM tenant_users
        WHERE tenant_id = ? AND (principal_id = ? OR id = ?) AND status = 'active' LIMIT 1`
    )
    .bind(identity.tenantId, identity.principalId, identity.principalId)
    .first<Record<string, string | null>>();
  if (!row) return null;
  const meta = row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : {};
  return {
    id: row.id ?? "",
    tenant_id: row.tenant_id ?? "",
    role: row.role ?? "member",
    status: row.status ?? "active",
    department: typeof meta.department === "string" ? meta.department : null,
    metadata: row.metadata,
  };
}

interface TenantConnectionRow {
  provider_config_key?: string | null;
  nango_connection_id?: string | null;
  status?: string | null;
  metadata?: string | null;
  updated_at?: string | null;
}

function connectionMetadata(row: TenantConnectionRow): {
  host: string | null;
  scopes: string[];
  updatedAt: string | null;
} {
  let metadata: Record<string, unknown> = {};
  if (row.metadata) {
    try {
      const parsed = JSON.parse(row.metadata);
      if (parsed && typeof parsed === "object") metadata = parsed;
    } catch {
      metadata = {};
    }
  }
  return {
    host: typeof metadata.host === "string" ? metadata.host : null,
    scopes: Array.isArray(metadata.scopes)
      ? metadata.scopes.filter((scope): scope is string => typeof scope === "string")
      : [],
    updatedAt:
      typeof metadata.updated_at === "string" ? metadata.updated_at : row.updated_at || null,
  };
}

/** Connection lifecycle states that count as confirmed evidence. */
const CONFIRMED_CONNECTION_STATUSES = new Set(["active", "connected"]);

/**
 * Load the tenant's connection registry rows. A missing/failed registry read
 * degrades to an empty list — unconfirmed connections are simply absent from
 * the boundary, never fabricated.
 */
async function loadTenantConnections(
  db: D1Database,
  tenantId: string
): Promise<TenantConnectionRow[]> {
  try {
    const result = await db
      .prepare(
        `SELECT provider_config_key, nango_connection_id, status, metadata, updated_at
           FROM tenant_integrations
          WHERE tenant_id = ?`
      )
      .bind(tenantId)
      .all<TenantConnectionRow>();
    return (result.results || []).filter(
      (row) => typeof row.provider_config_key === "string" && row.provider_config_key
    );
  } catch {
    return [];
  }
}

async function loadActiveContext(
  db: D1Database,
  identity: ProjectionIdentity
): Promise<{ entityId: string | null; workId: string | null; department: string | null }> {
  try {
    const row = await db
      .prepare(
        `SELECT entity_id, work_id, department FROM active_work_context
          WHERE tenant_id = ? AND user_id = ? AND expires_at > ? LIMIT 1`
      )
      .bind(identity.tenantId, identity.principalId, new Date().toISOString())
      .first<{ entity_id: string | null; work_id: string | null; department: string | null }>();
    return {
      entityId: row?.entity_id ?? null,
      workId: row?.work_id ?? null,
      department: row?.department ?? null,
    };
  } catch {
    return { entityId: null, workId: null, department: null };
  }
}

/** POST /resolve → ProjectionAuthorityGrant (exact allowlisted shape). */
export class AuthorityResolver extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const identity = await readIdentity(request);
    if (!identity) return json({ error: "invalid_identity" }, 400);

    const principal = await loadPrincipal(this.env.DB, identity);
    if (!principal) return json({ error: "principal_not_found" }, 404);

    const claims = claimsForRole(principal.role);
    const active = await loadActiveContext(this.env.DB, identity);

    const departmentIds = [...claims.departmentIds];
    const entitlements = departmentIds.flatMap((id) => [`${id}-workbench`, `${id}-governance`]);
    const effectiveCapabilities = [...departmentIds.map((id) => `${id}.*`), "twin.*"];

    // One Access boundary facet. This plane sees the connection registry only:
    // the activated runtime manifest is resolved inside the Gateway, so
    // capabilityIds/host/managed capability lists are unresolved here — not
    // proven-empty — and resolutionPlane says so.
    const connections = await loadTenantConnections(this.env.DB, identity.tenantId);
    const projections = connections.map((row) => {
      const metadata = connectionMetadata(row);
      return {
        providerConfigKey: (row.provider_config_key || "").trim().toLowerCase(),
        connectionReference: row.nango_connection_id || "",
        status: (row.status || "").trim().toLowerCase(),
        host: metadata.host,
        scopes: metadata.scopes,
        capabilityIds: [] as string[],
        updatedAt: metadata.updatedAt,
      };
    });
    const confirmedConnections = projections.filter((projection) =>
      CONFIRMED_CONNECTION_STATUSES.has(projection.status)
    );

    return json({
      roleIds: [...claims.roleIds],
      departmentIds,
      industryId: null,
      policySnapshotId: "one-access-v1",
      activeEntityId: active.entityId,
      activeWorkId: active.workId,
      permissions: [...claims.permissions],
      entitlements,
      effectiveCapabilities,
      // Field policy derived from department membership — never a wildcard.
      // Department-scoped field access: the projection engine resolves
      // specific field visibility from these department anchors plus role rules.
      fieldPolicy: { allowedFieldIds: departmentIds, deniedFieldIds: [] },
      contextLimits: { ...CONTEXT_LIMITS },
      interaction: {
        materialSignal: false,
        pendingProposalId: null,
        canApprovePendingProposal: false,
      },
      executableBindings: [],
      oneAccess: {
        confirmedConnections,
        connectorProjections: projections,
        hostCapabilities: [],
        managedCapabilities: [],
        spineCapabilities: effectiveCapabilities,
        activationState: {
          resolutionPlane: "connection_registry",
          manifestVersion: null,
          source: null,
          activatedAt: null,
          activatedBindingCount: 0,
          confirmedConnectionCount: confirmedConnections.length,
        },
      },
    });
  }
}

/** POST /resolve → { hostname } — the principal's department workbench host. */
export class AudienceResolver extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const identity = await readIdentity(request);
    if (!identity) return json({ error: "invalid_identity" }, 400);

    const principal = await loadPrincipal(this.env.DB, identity);
    if (!principal) return json({ error: "principal_not_found" }, 404);

    const active = await loadActiveContext(this.env.DB, identity);
    const department = active.department ?? principal.department;
    const hostname = department ? DEPARTMENT_HOST[department] : undefined;
    if (!hostname) return json({ error: "audience_unresolved" }, 404);

    return json({ hostname });
  }
}

export default {
  async fetch(): Promise<Response> {
    return json({ ok: true, service: "one-access" });
  },
};
