import {
  AccessGrantRevokeSchema,
  parseAccessGrants,
  readMcpCommand,
  type AccessGrantRecord,
  type AccessGrantScope,
} from "@spineworkspace/contracts";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";
import { type AuthorityEnv } from "./authority";
import { isConsentEffective } from "./consent";
import { resolveBoundTenantAuthority } from "./tenant-route-authority";
const base = "/internal/access-grants";
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
type Row = {
  id: string;
  client_id: string;
  host: string | null;
  scopes_json: string;
  decision: string;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
};
// Own consent is organization-wide. Workspace is a current-session guard, not a
// fabricated restriction on the retained tenant/principal owner ledger.
function currentMemberSql() {
  return `EXISTS(SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
  JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE m.tenant_id=?
  AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
  AND lower(trim(m.status))='active' AND lower(trim(t.status))='active')`;
}
const memberArgs = (scope: AccessGrantScope) => [
  scope.workspaceId,
  scope.tenantId,
  scope.principalId,
  scope.principalId,
];
async function currentMember(db: D1Database, scope: AccessGrantScope) {
  return Boolean(
    await db
      .prepare(`SELECT 1 WHERE ${currentMemberSql()}`)
      .bind(...memberArgs(scope))
      .first()
  );
}
async function latest(db: D1Database, scope: AccessGrantScope, clientId: string) {
  return db
    .prepare(
      `SELECT * FROM host_consent_records WHERE tenant_id=? AND principal_id=? AND client_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1`
    )
    .bind(scope.tenantId, scope.principalId, clientId)
    .first<Row>();
}
function project(row: Row, current: Row): AccessGrantRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    host: row.host,
    scopes: JSON.parse(row.scopes_json),
    decision: row.decision as AccessGrantRecord["decision"],
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    effective: row.id === current.id && isConsentEffective(row),
    currentDecisionId: current.id,
    currentClientEffective: isConsentEffective(current),
  };
}
export async function handleAccessGrants(request: Request, env: AuthorityEnv): Promise<Response> {
  const url = new URL(request.url),
    suffix = url.pathname.slice(base.length),
    match = /^\/([\w-]{1,240})(\/revoke)?$/.exec(suffix);
  if (!url.pathname.startsWith(base) || url.search || (url.pathname !== base && !match))
    return reply({ error: "not_found" }, 404);
  const mutating = Boolean(match?.[2]);
  if (request.method !== (mutating ? "POST" : "GET"))
    return reply({ error: "method_not_allowed" }, 405);
  try {
    let body = "";
    if (mutating) {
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
        return reply({ error: "invalid_revoke" }, 400);
      }
    } else if (request.body) return reply({ error: "unexpected_body" }, 400);
    const token = request.headers.get("x-iw-gateway-assertion"),
      secret = env.CONTEXT_GATEWAY_ASSERTION_SECRET;
    const claim = token && secret ? await verifyContextGatewayAssertion(secret, token) : null;
    if (!claim?.workspaceId) return reply({ error: "verified_scope_required" }, 401);
    const authority = await resolveBoundTenantAuthority(request, env, claim.tenantId, body);
    if (!authority.ok) return reply({ error: authority.code }, authority.status);
    const scope = {
      tenantId: authority.tenantId,
      workspaceId: claim.workspaceId,
      principalId: authority.principalId,
    };
    if (!(await currentMember(env.DB, scope))) return reply({ error: "membership_required" }, 403);
    const targetId = match?.[1];
    const target = targetId
      ? await env.DB.prepare(
          "SELECT * FROM host_consent_records WHERE id=? AND tenant_id=? AND principal_id=?"
        )
          .bind(targetId, scope.tenantId, scope.principalId)
          .first<Row>()
      : null;
    if (targetId && !target) return reply({ error: "grant_not_found" }, 404);
    if (mutating && target) {
      let input: unknown;
      try {
        input = JSON.parse(body);
      } catch {
        return reply({ error: "invalid_revoke" }, 400);
      }
      const command = AccessGrantRevokeSchema.safeParse(input);
      if (!command.success) return reply({ error: "invalid_revoke" }, 400);
      const hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              JSON.stringify([
                scope.tenantId,
                scope.principalId,
                target.id,
                command.data.requestKey,
              ])
            )
          )
        ),
        (b) => b.toString(16).padStart(2, "0")
      ).join("");
      const revocationId = `con_revoke_${hash}`,
        auditId = `aud_revoke_${hash}`;
      const current = await latest(env.DB, scope, target.client_id);
      if (target.revoked_at && current?.id === revocationId) {
        const audit = await env.DB.prepare(
          "SELECT id FROM membership_audit WHERE id=? AND tenant_id=? AND principal_id=?"
        )
          .bind(auditId, scope.tenantId, scope.principalId)
          .first();
        if (!audit) throw new Error("revoke_audit_unconfirmed");
        if (!(await currentMember(env.DB, scope)))
          return reply({ error: "membership_required" }, 403);
        return reply({ scope, grantId: target.id, revocationId });
      }
      if (
        !current ||
        current.id !== target.id ||
        !isConsentEffective(target) ||
        !Number.isFinite(Date.parse(target.created_at))
      )
        return reply({ error: "grant_changed" }, 409);
      // Ensure later decisions sort later even when requests share a millisecond.
      const createdAt = new Date(
        Math.max(Date.now(), Date.parse(target.created_at) + 1)
      ).toISOString();
      const batch = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO host_consent_records(id,tenant_id,principal_id,client_id,host,scopes_json,decision,policy_version,redirect_uri,expires_at,revoked_at,correlation_id,created_at)
          SELECT ?,g.tenant_id,g.principal_id,g.client_id,g.host,g.scopes_json,'revoked',?,g.redirect_uri,g.expires_at,?,?,?
          FROM host_consent_records g WHERE g.id=? AND g.tenant_id=? AND g.principal_id=? AND g.decision='granted' AND g.revoked_at IS NULL
            AND (g.expires_at IS NULL OR julianday(g.expires_at)>julianday(?)) AND ${currentMemberSql()}
            AND g.id=(SELECT n.id FROM host_consent_records n WHERE n.tenant_id=g.tenant_id AND n.principal_id=g.principal_id AND n.client_id=g.client_id ORDER BY n.created_at DESC,n.rowid DESC LIMIT 1)
          ON CONFLICT(id) DO NOTHING`
        ).bind(
          revocationId,
          authority.policyVersion,
          createdAt,
          command.data.requestKey,
          createdAt,
          target.id,
          scope.tenantId,
          scope.principalId,
          createdAt,
          ...memberArgs(scope)
        ),
        env.DB.prepare(
          `UPDATE host_consent_records SET revoked_at=? WHERE tenant_id=? AND principal_id=? AND client_id=? AND decision='granted' AND revoked_at IS NULL
          AND rowid <= (SELECT rowid FROM host_consent_records WHERE id=? AND tenant_id=? AND principal_id=?)
          AND EXISTS(SELECT 1 FROM host_consent_records WHERE id=? AND tenant_id=? AND principal_id=?)`
        ).bind(
          createdAt,
          scope.tenantId,
          scope.principalId,
          target.client_id,
          target.id,
          scope.tenantId,
          scope.principalId,
          revocationId,
          scope.tenantId,
          scope.principalId
        ),
        env.DB.prepare(
          `INSERT INTO membership_audit(id,tenant_id,principal_id,actor_id,action,subject_id,decision,reason,policy_version,correlation_id,evidence_json,created_at)
          SELECT ?,tenant_id,principal_id,principal_id,'consent.revoked',client_id,'denied','revoked',policy_version,correlation_id,?,created_at FROM host_consent_records
          WHERE id=? AND tenant_id=? AND principal_id=? ON CONFLICT(id) DO NOTHING`
        ).bind(
          auditId,
          JSON.stringify({ grantId: target.id, revocationId }),
          revocationId,
          scope.tenantId,
          scope.principalId
        ),
      ]);
      if (batch.some((result) => result.success !== true))
        throw new Error("revoke_write_unconfirmed");
      if (!(await currentMember(env.DB, scope)))
        return reply({ error: "membership_required" }, 403);
      const persisted = await latest(env.DB, scope, target.client_id);
      const audit = await env.DB.prepare(
        "SELECT id FROM membership_audit WHERE id=? AND tenant_id=? AND principal_id=?"
      )
        .bind(auditId, scope.tenantId, scope.principalId)
        .first();
      if (
        persisted?.id !== revocationId ||
        persisted.decision !== "revoked" ||
        !persisted.revoked_at ||
        !audit
      )
        return reply({ error: "grant_changed" }, 409);
      return reply({ scope, grantId: target.id, revocationId });
    }
    let rows: Row[];
    if (target) rows = [target];
    else {
      const read = await env.DB.prepare(
        `SELECT g.* FROM host_consent_records g WHERE g.tenant_id=? AND g.principal_id=? AND g.id=(
        SELECT n.id FROM host_consent_records n WHERE n.tenant_id=g.tenant_id AND n.principal_id=g.principal_id AND n.client_id=g.client_id ORDER BY n.created_at DESC,n.rowid DESC LIMIT 1)
        ORDER BY g.created_at DESC,g.rowid DESC LIMIT 101`
      )
        .bind(scope.tenantId, scope.principalId)
        .all<Row>();
      if (read.success !== true || !Array.isArray(read.results))
        throw new Error("grant_read_unavailable");
      rows = read.results;
    }
    const records: AccessGrantRecord[] = [];
    for (const row of rows.slice(0, 100)) {
      const current = await latest(env.DB, scope, row.client_id);
      if (!current || (!target && current.id !== row.id)) throw new Error("grant_read_changed");
      records.push(project(row, current));
    }
    if (!(await currentMember(env.DB, scope))) return reply({ error: "membership_required" }, 403);
    const evidence = parseAccessGrants(
      {
        version: "access-grants.v1",
        kind: "continuity_consent",
        appliesTo: "organization",
        scope,
        observedAt: new Date().toISOString(),
        records,
        truncated: rows.length > 100,
      },
      scope
    );
    return evidence ? reply(evidence) : reply({ error: "grant_evidence_invalid" }, 503);
  } catch {
    return reply({ error: "access_grants_unavailable" }, 503);
  }
}
