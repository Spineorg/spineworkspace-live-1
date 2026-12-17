import {
  DomainRoleCommandSchema,
  parseDomainRoles,
  readMcpCommand,
  type DomainRoleScope,
} from "@spineworkspace/contracts";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";
import {
  domainAccessPolicy,
  effectiveDomainAccess,
  MANAGED_DOMAIN_CATALOG,
  membershipMetadataObject,
} from "@spineworkspace/workbench-config";
import type { AuthorityEnv } from "./authority";
import { resolveBoundTenantAuthority } from "./tenant-route-authority";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
type Member = {
  id: string;
  principal_id: string | null;
  name: string | null;
  email: string;
  role: string;
  status: string;
  metadata: string | null;
};
const principal = (member: Member) => member.principal_id || member.id;
const summary = (member: Member) => ({
  id: member.id,
  principalId: principal(member),
  name: member.name?.trim() || member.email,
  membershipRole: member.role,
});
const admin = (member: Member) => member.role === "owner" || member.role === "admin";
const hash = async (value: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
export const domainMemberRevision = (member: Member) =>
  hash(JSON.stringify([member.id, principal(member), member.role, member.status, member.metadata]));
function activeActorSql() {
  return `EXISTS(SELECT 1 FROM tenant_users a JOIN tenants t ON t.id=a.tenant_id
    JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE a.tenant_id=?
    AND (a.principal_id=? OR (a.id=? AND COALESCE(a.principal_id,'')=''))
    AND a.status='active' AND t.status='active' AND a.role=? AND a.metadata IS ?)`;
}
const actorArgs = (scope: DomainRoleScope, actor: Member) => [
  scope.workspaceId,
  scope.tenantId,
  scope.principalId,
  scope.principalId,
  actor.role,
  actor.metadata,
];
async function currentActor(db: D1Database, scope: DomainRoleScope) {
  return db
    .prepare(
      `SELECT m.* FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
    JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE m.tenant_id=?
    AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
    AND m.status='active' AND t.status='active'`
    )
    .bind(scope.workspaceId, scope.tenantId, scope.principalId, scope.principalId)
    .first<Member>();
}
async function stillCurrent(db: D1Database, scope: DomainRoleScope, actor: Member) {
  return Boolean(
    await db
      .prepare(`SELECT 1 WHERE ${activeActorSql()}`)
      .bind(...actorArgs(scope, actor))
      .first()
  );
}
async function targetMember(db: D1Database, tenantId: string, id: string) {
  return db
    .prepare("SELECT * FROM tenant_users WHERE tenant_id=? AND id=? AND status='active'")
    .bind(tenantId, id)
    .first<Member>();
}
export async function handleDomainRoles(request: Request, env: AuthorityEnv): Promise<Response> {
  const url = new URL(request.url),
    match = /^\/internal\/domain-roles(?:\/((?:[\w:-]|%3[Aa]){1,240}))?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "not_found" }, 404);
  // Only the colon escape used by canonical membership IDs is accepted.
  // Decode once after validating the segment; never forward raw URL syntax.
  const memberId = match[1] ? decodeURIComponent(match[1]) : undefined;
  if (request.method !== "GET" && !(request.method === "PUT" && memberId))
    return reply({ error: "method_not_allowed" }, 405);
  try {
    let body = "";
    if (request.method === "PUT") {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      try {
        await readMcpCommand(request.clone());
        body = await request.text();
      } catch {
        void request.body?.cancel().catch(() => undefined);
        return reply({ error: "invalid_domain_role" }, 400);
      }
    } else if (request.body) return reply({ error: "unexpected_body" }, 400);
    const secret = env.CONTEXT_GATEWAY_ASSERTION_SECRET,
      token = request.headers.get("x-iw-gateway-assertion");
    const claim = secret && token ? await verifyContextGatewayAssertion(secret, token) : null;
    if (!claim?.workspaceId) return reply({ error: "verified_scope_required" }, 401);
    const authority = await resolveBoundTenantAuthority(request, env, claim.tenantId, body);
    if (!authority.ok) return reply({ error: authority.code }, authority.status);
    const scope = {
      tenantId: authority.tenantId,
      workspaceId: claim.workspaceId,
      principalId: authority.principalId,
    };
    const actor = await currentActor(env.DB, scope);
    if (!actor) return reply({ error: "membership_required" }, 403);
    const targetId = memberId || actor.id;
    if (!admin(actor) && targetId !== actor.id) return reply({ error: "forbidden" }, 403);
    const target = await targetMember(env.DB, scope.tenantId, targetId);
    if (!target) return reply({ error: "member_not_found" }, 404);
    if (request.method === "PUT") {
      if (!admin(actor)) return reply({ error: "administrator_required" }, 403);
      if (actor.role !== "owner" && ["owner", "admin"].includes(target.role))
        return reply({ error: "owner_required" }, 403);
      const parsed = DomainRoleCommandSchema.safeParse(JSON.parse(body));
      if (
        !parsed.success ||
        !MANAGED_DOMAIN_CATALOG.some((domain) => domain.id === parsed.data.domainId)
      )
        return reply({ error: "invalid_domain_role" }, 400);
      const command = parsed.data,
        policy = domainAccessPolicy(target.metadata);
      if (policy === "invalid") return reply({ error: "domain_policy_invalid" }, 409);
      const actorAccess = effectiveDomainAccess(actor.role, actor.metadata, command.domainId);
      // Membership administration does not imply authority to widen a domain
      // beyond the administrator's own explicit grant.
      const rank = { revoked: 0, viewer: 1, contributor: 2 };
      const actorPolicy = domainAccessPolicy(actor.metadata);
      if (
        command.role !== "revoked" &&
        (actorPolicy === "invalid" ||
          (actorPolicy?.grants[command.domainId] && rank[command.role] > rank[actorAccess]))
      )
        return reply({ error: "domain_authority_required" }, 403);
      const decisionId = `domain_${await hash(JSON.stringify([scope.tenantId, scope.principalId, targetId, command.requestKey]))}`;
      const evidence = JSON.stringify({
        command,
        workspaceId: scope.workspaceId,
        targetPrincipalId: principal(target),
      });
      const prior = await env.DB.prepare(
        "SELECT evidence_json FROM membership_audit WHERE id=? AND tenant_id=? AND actor_id=? AND subject_id=? AND action='domain_role.changed'"
      )
        .bind(decisionId, scope.tenantId, scope.principalId, targetId)
        .first<{ evidence_json: string }>();
      if (prior) {
        if (
          prior.evidence_json !== evidence ||
          policy?.grants[command.domainId]?.decisionId !== decisionId
        )
          return reply({ error: "domain_role_changed" }, 409);
        if (!(await stillCurrent(env.DB, scope, actor)))
          return reply({ error: "membership_changed" }, 403);
        return reply({
          scope,
          memberId: targetId,
          domainId: command.domainId,
          role: command.role,
          decisionId,
        });
      }
      if ((await domainMemberRevision(target)) !== command.expectedRevision)
        return reply({ error: "domain_role_changed" }, 409);
      const now = new Date().toISOString();
      const grants = {
        ...(policy?.grants ?? {}),
        [command.domainId]: {
          role: command.role,
          decisionId,
          changedAt: now,
          changedBy: scope.principalId,
        },
      };
      const metadata = JSON.stringify({
        ...membershipMetadataObject(target.metadata),
        domain_roles: { version: 1, grants },
      });
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE tenant_users SET metadata=?,updated_at=? WHERE id=? AND tenant_id=? AND status='active'
          AND role=? AND principal_id IS ? AND metadata IS ? AND ${activeActorSql()}
          AND NOT EXISTS(SELECT 1 FROM membership_audit WHERE id=?)`
        ).bind(
          metadata,
          now,
          targetId,
          scope.tenantId,
          target.role,
          target.principal_id,
          target.metadata,
          ...actorArgs(scope, actor),
          decisionId
        ),
        env.DB.prepare(
          `INSERT INTO membership_audit(id,tenant_id,principal_id,actor_id,action,subject_id,decision,policy_version,correlation_id,evidence_json,created_at)
          SELECT ?,?,?,?,'domain_role.changed',?,?, 'domain-roles.v1',?,?,? WHERE EXISTS(
            SELECT 1 FROM tenant_users WHERE tenant_id=? AND id=? AND metadata IS ? AND status='active' AND role=? AND principal_id IS ?)
          AND NOT EXISTS(SELECT 1 FROM membership_audit WHERE id=?)`
        ).bind(
          decisionId,
          scope.tenantId,
          principal(target),
          scope.principalId,
          targetId,
          command.role,
          command.requestKey,
          evidence,
          now,
          scope.tenantId,
          targetId,
          metadata,
          target.role,
          target.principal_id,
          decisionId
        ),
      ]);
      const confirmed = await targetMember(env.DB, scope.tenantId, targetId);
      const savedPolicy = domainAccessPolicy(confirmed?.metadata);
      const audit = await env.DB.prepare(
        "SELECT evidence_json FROM membership_audit WHERE id=? AND tenant_id=? AND actor_id=? AND subject_id=?"
      )
        .bind(decisionId, scope.tenantId, scope.principalId, targetId)
        .first<{ evidence_json: string }>();
      // A self-edit changes the metadata guard, so repeat current membership and
      // organization role separately after the atomic write.
      const current = await currentActor(env.DB, scope);
      if (!current || !admin(current) || current.role !== actor.role)
        return reply({ error: "membership_changed" }, 403);
      if (
        !confirmed ||
        savedPolicy === "invalid" ||
        savedPolicy?.grants[command.domainId]?.decisionId !== decisionId ||
        audit?.evidence_json !== evidence
      )
        return reply({ error: "domain_role_changed" }, 409);
      return reply({
        scope,
        memberId: targetId,
        domainId: command.domainId,
        role: command.role,
        decisionId,
      });
    }
    const listing = admin(actor)
      ? await env.DB.prepare(
          "SELECT * FROM tenant_users WHERE tenant_id=? AND status='active' ORDER BY id LIMIT 101"
        )
          .bind(scope.tenantId)
          .all<Member>()
      : { success: true, results: [actor] };
    if (!listing.success || !Array.isArray(listing.results))
      return reply({ error: "domain_roles_unavailable" }, 503);
    const members = listing.results;
    const policy = domainAccessPolicy(target.metadata);
    const value = {
      version: "domain-roles.v1",
      appliesTo: "organization",
      scope,
      observedAt: new Date().toISOString(),
      canManage: admin(actor),
      members: (members ?? []).slice(0, 100).map(summary),
      truncated: (members?.length ?? 0) > 100,
      target: { ...summary(target), revision: await domainMemberRevision(target) },
      domains: MANAGED_DOMAIN_CATALOG.map((domain) => {
        const decision = policy !== "invalid" ? policy?.grants[domain.id] : null;
        return {
          ...domain,
          role: effectiveDomainAccess(target.role, target.metadata, domain.id),
          source: policy === "invalid" ? "invalid" : decision ? "explicit" : "membership",
          decisionId: decision?.decisionId ?? null,
          changedAt: decision?.changedAt ?? null,
          changedBy: decision?.changedBy ?? null,
        };
      }),
    };
    if (!(await stillCurrent(env.DB, scope, actor)))
      return reply({ error: "membership_changed" }, 403);
    const fresh = await targetMember(env.DB, scope.tenantId, targetId);
    if (!fresh || (await domainMemberRevision(fresh)) !== value.target.revision)
      return reply({ error: "domain_role_changed" }, 409);
    const result = parseDomainRoles(value, scope, targetId);
    return result ? reply(result) : reply({ error: "domain_role_invalid_response" }, 503);
  } catch {
    return reply({ error: "domain_roles_unavailable" }, 503);
  }
}
