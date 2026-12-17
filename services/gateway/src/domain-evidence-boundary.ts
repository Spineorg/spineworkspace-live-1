import { domainAccessPolicy } from "@spineworkspace/workbench-config";
import { enforceDomainAccess } from "./domain-access-enforcement";

export interface DomainEvidenceScope {
  tenantId: string;
  workspaceId?: string;
  principalId: string;
}

const LEGACY_BUSINESS_TARGETS = new Set([
  "SPINE",
  "KNOWLEDGE",
  "PIPELINE",
  "BFF",
  "INTELLIGENCE",
  "AGENT_RUNTIME",
  "HUB_CONTROLLER",
]);
export const isLegacyBusinessTarget = (target: string) => LEGACY_BUSINESS_TARGETS.has(target);
const reply = (error: string, status: number) =>
  Response.json(
    { error },
    {
      status,
      headers: { "cache-control": "private, no-store" },
    }
  );

/** These old readers do not consume domain-role decisions. A domain hint is
 * not record authorization. Preserve legacy membership only when no explicit
 * policy exists; otherwise only the canonical readers with real owner-side
 * selectors may cross this boundary. Configuration/administration is separate. */
export async function checkDomainEvidenceBoundary(
  db: D1Database | undefined,
  scope: DomainEvidenceScope,
  request: Request,
  allowCanonicalReader = false
): Promise<Response | null> {
  if (!db || !scope.tenantId || !scope.workspaceId || !scope.principalId)
    return reply("domain_authority_unavailable", 503);
  try {
    const member = await db
      .prepare(
        `SELECT m.role,m.metadata FROM tenant_users m
      JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id AND w.id=?
      WHERE m.tenant_id=? AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
        AND m.status='active' AND t.status='active'`
      )
      .bind(scope.workspaceId, scope.tenantId, scope.principalId, scope.principalId)
      .first<{ role: string; metadata: unknown }>();
    if (!member) return reply("domain_membership_required", 403);
    const policy = domainAccessPolicy(member.metadata);
    if (policy === "invalid") return reply("domain_policy_invalid", 403);
    if (policy === null) return null;
    const path = new URL(request.url).pathname;
    if (
      allowCanonicalReader &&
      request.method === "GET" &&
      /^\/api\/v1\/spine\/(?:kpis|signals|work)$/.test(path)
    ) {
      return enforceDomainAccess(request, db, {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        actorId: scope.principalId,
      });
    }
    return reply("domain_evidence_not_supported", 409);
  } catch {
    return reply("domain_authority_unavailable", 503);
  }
}

/** The second check catches policy installation/revocation while an old reader
 * is awaiting I/O. Never consume or clone its response body to make this check. */
export async function withDomainEvidenceBoundary(
  db: D1Database | undefined,
  scope: DomainEvidenceScope,
  request: Request,
  dispatch: () => Promise<Response>,
  allowCanonicalReader = false
): Promise<Response> {
  const before = await checkDomainEvidenceBoundary(db, scope, request, allowCanonicalReader);
  if (before) return before;
  const response = await dispatch();
  const after = await checkDomainEvidenceBoundary(db, scope, request, allowCanonicalReader);
  if (!after) return response;
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    /* Already closed. */
  }
  return after;
}
