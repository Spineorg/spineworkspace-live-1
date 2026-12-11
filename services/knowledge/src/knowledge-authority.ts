import type { MiddlewareHandler } from "hono";

/** Private Gateway hop and current membership authority for Knowledge. */
export interface KnowledgeAuthorityBindings {
  DB?: D1Database;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string | { get(): Promise<string> };
}

export interface KnowledgeAuthority {
  tenantId: string;
  userId: string;
  workspaceId: string;
  role: string;
}

export interface KnowledgeAuthorityVariables {
  knowledgeAuthority: KnowledgeAuthority;
}

export type KnowledgeAuthorityResult =
  | { ok: true; authority: KnowledgeAuthority }
  | { ok: false; status: 401 | 403 | 503; code: string; message: string };

export const SOURCE_REVIEW_ROLES = [
  "owner",
  "admin",
  "administrator",
  "tenant-admin",
  "tenant_admin",
  "member",
  "editor",
  "operator",
  "manager",
  "contributor",
  "analyst",
  "approver",
] as const;
const readRoles = new Set<string>([...SOURCE_REVIEW_ROLES, "viewer", "reader", "read-only"]);

async function secretValue(
  binding: KnowledgeAuthorityBindings["GATEWAY_CONNECTOR_AUTH_SECRET"]
): Promise<string> {
  const value = typeof binding === "string" ? binding : await binding?.get();
  return typeof value === "string" ? value : "";
}

async function equalSecret(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const hashes = await Promise.all(
    [actual, expected].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value)))
  );
  const [left, right] = hashes.map((hash) => new Uint8Array(hash));
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export async function resolveKnowledgeAuthority(
  request: Request,
  env: KnowledgeAuthorityBindings,
  operation: "read" | "review" = "read"
): Promise<KnowledgeAuthorityResult> {
  const denied = (
    status: 401 | 403 | 503,
    code: string,
    message: string
  ): KnowledgeAuthorityResult => ({ ok: false, status, code, message });
  let secret: string;
  try {
    secret = await secretValue(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  } catch {
    return denied(503, "AUTHORITY_UNAVAILABLE", "Knowledge authority is unavailable");
  }
  if (!secret) return denied(503, "AUTHORITY_UNAVAILABLE", "Knowledge authority is unavailable");
  if (
    !["spineworkspace-gateway", "spineworkspace-mcp-connector"].includes(request.headers.get("cf-worker") ?? "") ||
    !(await equalSecret(request.headers.get("x-iw-gateway-auth") ?? "", secret))
  ) {
    return denied(401, "UNAUTHENTICATED", "A verified service request is required");
  }
  const tenantId = request.headers.get("x-tenant-id")?.trim();
  const userId = request.headers.get("x-user-id")?.trim();
  const workspaceId = request.headers.get("x-workspace-id")?.trim();
  if (!tenantId || !userId || !workspaceId)
    return denied(403, "AUTHORITY_UNRESOLVED", "Tenant, principal and workspace must be resolved");
  if (!env.DB) return denied(503, "STORE_UNAVAILABLE", "Knowledge authority store is unavailable");
  try {
    const membership = await env.DB.prepare(
      `SELECT lower(trim(role)) AS role
      FROM tenant_users WHERE tenant_id = ? AND COALESCE(NULLIF(principal_id, ''), id) = ?
        AND status = 'active' AND EXISTS (SELECT 1 FROM workspaces WHERE tenant_id = ? AND id = ?)
      LIMIT 1`
    )
      .bind(tenantId, userId, tenantId, workspaceId)
      .first<{ role: string }>();
    if (
      !membership ||
      !readRoles.has(membership.role) ||
      (operation === "review" &&
        !(SOURCE_REVIEW_ROLES as readonly string[]).includes(membership.role))
    ) {
      return denied(403, "FORBIDDEN", "Current membership does not permit this operation");
    }
    return { ok: true, authority: { tenantId, userId, workspaceId, role: membership.role } };
  } catch {
    return denied(
      503,
      "AUTHORITY_UNAVAILABLE",
      "Current Knowledge authority could not be verified"
    );
  }
}

export const requireKnowledgeAuthority: MiddlewareHandler<{
  Bindings: KnowledgeAuthorityBindings;
  Variables: KnowledgeAuthorityVariables;
}> = async (c, next) => {
  if (c.req.path === "/health" || c.req.method === "OPTIONS") return next();
  // Mounted routers may reuse authority already checked by the parent Worker.
  if (c.get("knowledgeAuthority")) return next();
  const readOperation = c.req.method === "GET" || c.req.method === "HEAD" ||
    (c.req.method === "POST" && ["/knowledge/search", "/knowledge/search/sessions", "/knowledge/chunk",
      "/iq/iq/sessions/search", "/iq/iq/memories/retrieve"].includes(c.req.path));
  const result = await resolveKnowledgeAuthority(c.req.raw, c.env, readOperation ? "read" : "review");
  if (!result.ok) return c.json({success:false,error:{code:result.code,message:result.message},
    correlation_id:c.req.header("x-correlation-id") || crypto.randomUUID()},result.status);
  c.set("knowledgeAuthority",result.authority);
  return next();
};
