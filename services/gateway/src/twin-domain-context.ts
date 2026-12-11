import {
  domainAccessPolicy,
  effectiveDomainAccess,
  canonicalDomainIds,
} from "@spineworkspace/workbench-config";
import type { TwinDomainContext } from "@spineworkspace/contracts";
export async function resolveTwinDomainContext(
  db: D1Database | undefined,
  scope: { tenantId: string; workspaceId: string; actorId: string }
): Promise<TwinDomainContext> {
  if (!db) throw new Error("twin_domain_authority_unavailable");
  const member = await db
    .prepare(
      `SELECT m.role,m.metadata FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
    JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE m.tenant_id=?
    AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')='')) AND m.status='active' AND t.status='active'`
    )
    .bind(scope.workspaceId, scope.tenantId, scope.actorId, scope.actorId)
    .first<{ role: string; metadata: string | null }>();
  if (!member) throw new Error("twin_domain_not_authorized");
  const policy = domainAccessPolicy(member.metadata);
  if (policy === "invalid") throw new Error("twin_domain_not_authorized");
  const active = await db
    .prepare(
      "SELECT * FROM active_work_context WHERE tenant_id=? AND user_id=? AND expires_at>? LIMIT 1"
    )
    .bind(scope.tenantId, scope.actorId, new Date().toISOString())
    .first<{
      route?: string;
      department?: string;
      context_id?: string;
      view_id?: string;
      entity_id?: string;
      work_id?: string;
    }>();
  const routeDomain =
    typeof active?.route === "string" && /^\/workspace\/personal(?:\/|$)/.test(active.route)
      ? "personal"
      : typeof active?.route === "string"
        ? /^\/workspace\/work\/([^/?#]+)(?:\/|$)/.exec(active.route)?.[1]
        : null;
  const domainId = routeDomain ? canonicalDomainIds([routeDomain])[0] : null;
  if (!domainId) {
    if (policy !== null) throw new Error("twin_domain_context_required");
    return { version: 1, mode: "unrestricted", domainId: null, contextKey: null };
  }
  if (active?.department && canonicalDomainIds([active.department])[0] !== domainId)
    throw new Error("twin_domain_context_changed");
  if (
    policy !== null &&
    domainId !== "personal" &&
    effectiveDomainAccess(member.role, member.metadata, domainId) === "revoked"
  )
    throw new Error("twin_domain_not_authorized");
  const identity = JSON.stringify([
    domainId,
    active?.route,
    active?.context_id ?? null,
    active?.view_id ?? null,
    active?.entity_id ?? null,
    active?.work_id ?? null,
  ]);
  const contextKey = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity))),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
  return {
    version: 1,
    mode: policy === null ? "unrestricted" : "restricted",
    domainId,
    contextKey,
  };
}
