import {
  ApiKeyIssueSchema,
  ApiKeyRevokeSchema,
  ApiKeyInventorySchema,
  ApiKeyReadSchema,
  readMcpCommand,
  type ApiKeyScope,
  type ApiKeyRecord,
} from "@spineworkspace/contracts";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";
import { type AuthorityEnv } from "./authority";
import { resolveBoundTenantAuthority } from "./tenant-route-authority";

const reply = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "cache-control": "private, no-store", vary: "Authorization" },
  });
const hash = async (value: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
type KeyRow = {
  id: string;
  tenant_id: string;
  workspace_id: string;
  created_by: string;
  membership_id: string;
  issued_role: string;
  name: string;
  prefix: string;
  secret_hash: string;
  permissions_json: string;
  request_key: string;
  request_hash: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  revision: number;
};
const managerSql = `EXISTS(SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id
  WHERE m.tenant_id=? AND w.id=? AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
  AND lower(trim(m.status))='active' AND lower(trim(t.status))='active' AND lower(trim(m.role)) IN ('owner','admin'))`;
const managerArgs = (scope: ApiKeyScope) => [
  scope.tenantId,
  scope.workspaceId,
  scope.principalId,
  scope.principalId,
];
const issuerSql = `EXISTS(SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id
  WHERE m.id=k.membership_id AND m.tenant_id=k.tenant_id AND w.id=k.workspace_id
  AND (m.principal_id=k.created_by OR (m.id=k.created_by AND COALESCE(m.principal_id,'')=''))
  AND lower(trim(m.status))='active' AND lower(trim(t.status))='active' AND lower(trim(m.role))=k.issued_role)`;
async function currentManager(db: D1Database, scope: ApiKeyScope) {
  return Boolean(
    await db
      .prepare(`SELECT 1 WHERE ${managerSql}`)
      .bind(...managerArgs(scope))
      .first()
  );
}
async function issuerActive(db: D1Database, row: KeyRow) {
  return Boolean(
    await db
      .prepare(
        `SELECT 1 FROM platform_api_keys k WHERE k.id=? AND k.tenant_id=? AND k.workspace_id=? AND ${issuerSql}`
      )
      .bind(row.id, row.tenant_id, row.workspace_id)
      .first()
  );
}
async function dto(db: D1Database, row: KeyRow): Promise<ApiKeyRecord> {
  const audit = await db
    .prepare(
      "SELECT id,action FROM platform_api_key_audit WHERE key_id=? AND tenant_id=? AND workspace_id=? AND action IN ('issued','revoked')"
    )
    .bind(row.id, row.tenant_id, row.workspace_id)
    .all<{ id: string; action: string }>();
  if (audit.success !== true || !Array.isArray(audit.results))
    throw new Error("key_audit_unavailable");
  const issued = audit.results.find((value) => value.action === "issued")?.id,
    revoked = audit.results.find((value) => value.action === "revoked")?.id ?? null;
  if (!issued || Boolean(row.revoked_at) !== Boolean(revoked)) throw new Error("key_audit_missing");
  const status = row.revoked_at
    ? "revoked"
    : Date.parse(row.expires_at) <= Date.now()
      ? "expired"
      : (await issuerActive(db, row))
        ? "active"
        : "issuer_inactive";
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    permissions: JSON.parse(row.permissions_json),
    createdBy: row.created_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    revision: row.revision,
    effective: status === "active",
    status,
    audit: { issued, revoked },
  };
}
async function findKey(db: D1Database, scope: ApiKeyScope, id: string) {
  return db
    .prepare("SELECT * FROM platform_api_keys WHERE id=? AND tenant_id=? AND workspace_id=?")
    .bind(id, scope.tenantId, scope.workspaceId)
    .first<KeyRow>();
}
async function readInventory(db: D1Database, scope: ApiKeyScope, id?: string) {
  const result = await db
    .prepare(
      `SELECT * FROM platform_api_keys WHERE tenant_id=? AND workspace_id=? ${id ? "AND id=?" : ""} ORDER BY created_at DESC,id DESC LIMIT 101`
    )
    .bind(scope.tenantId, scope.workspaceId, ...(id ? [id] : []))
    .all<KeyRow>();
  if (result.success !== true || !Array.isArray(result.results))
    throw new Error("key_read_unavailable");
  const records = await Promise.all(result.results.slice(0, 100).map((row) => dto(db, row)));
  if (!(await currentManager(db, scope))) return reply({ error: "key_management_forbidden" }, 403);
  if (id && records.length === 0) return reply({ error: "key_not_found" }, 404);
  return reply(
    ApiKeyInventorySchema.parse({
      version: "api-keys.v1",
      scope,
      observedAt: new Date().toISOString(),
      truncated: result.results.length > 100,
      records,
    })
  );
}

/** Human management enters only with a request-bound assertion from Gateway. */
export async function handleApiKeyManagement(
  request: Request,
  env: AuthorityEnv
): Promise<Response> {
  const url = new URL(request.url),
    match = /^\/internal\/api-keys(?:\/(key_[a-f0-9]{64}))?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "not_found" }, 404);
  const id = match[1],
    method = request.method;
  if (!(method === "GET" || (method === "POST" && !id) || (method === "DELETE" && id)))
    return reply({ error: "method_not_allowed" }, 405);
  try {
    let body = "",
      input: unknown;
    if (method !== "GET") {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      try {
        input = await readMcpCommand(request);
        body = JSON.stringify(input);
      } catch {
        return reply({ error: "invalid_key_command" }, 400);
      }
    } else if (request.body) return reply({ error: "unexpected_body" }, 400);
    const secret = env.CONTEXT_GATEWAY_ASSERTION_SECRET,
      token = request.headers.get("x-iw-gateway-assertion");
    const claim = secret && token ? await verifyContextGatewayAssertion(secret, token) : null;
    if (!claim?.workspaceId || !claim.permissions.includes("api-keys:manage"))
      return reply({ error: "product_session_required" }, 401);
    const authority = await resolveBoundTenantAuthority(request, env, claim.tenantId, body);
    if (!authority.ok) return reply({ error: authority.code }, authority.status);
    const scope = {
      tenantId: authority.tenantId,
      workspaceId: claim.workspaceId,
      principalId: authority.principalId,
    };
    if (!(await currentManager(env.DB, scope)))
      return reply({ error: "key_management_forbidden" }, 403);
    if (method === "GET") return await readInventory(env.DB, scope, id);
    if (method === "POST") {
      const command = ApiKeyIssueSchema.safeParse(input);
      if (!command.success) return reply({ error: "invalid_key_command" }, 400);
      const { name, expiresInDays, requestKey } = command.data,
        permissions = [...command.data.permissions].sort();
      const requestHash = await hash(JSON.stringify({ name, permissions, expiresInDays }));
      const keyId = `key_${await hash(JSON.stringify([scope.tenantId, scope.workspaceId, scope.principalId, requestKey]))}`;
      const existing = await findKey(env.DB, scope, keyId);
      if (existing) {
        if (existing.request_hash !== requestHash)
          return reply({ error: "request_key_conflict" }, 409);
        const record = await dto(env.DB, existing);
        if (!(await currentManager(env.DB, scope)))
          return reply({ error: "key_management_forbidden" }, 403);
        return reply({ scope, record, secret: null, replayed: true });
      }
      const bytes = crypto.getRandomValues(new Uint8Array(32)),
        random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const plaintext = `spk_${keyId.slice(4)}.${random}`,
        digest = await hash(plaintext),
        prefix = plaintext.slice(0, 16),
        now = new Date().toISOString(),
        expiresAt = new Date(Date.now() + expiresInDays * 86400_000).toISOString();
      const batch = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO platform_api_keys(id,tenant_id,workspace_id,created_by,membership_id,issued_role,name,prefix,secret_hash,permissions_json,request_key,request_hash,created_at,expires_at)
          SELECT ?,m.tenant_id,?, ?,m.id,lower(trim(m.role)),?,?,?,?,?,?,?,? FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
          WHERE m.tenant_id=? AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')='')) AND lower(trim(m.status))='active' AND lower(trim(t.status))='active'
          AND lower(trim(m.role)) IN ('owner','admin') AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=? AND w.tenant_id=m.tenant_id)
          ON CONFLICT(id) DO NOTHING`
        ).bind(
          keyId,
          scope.workspaceId,
          scope.principalId,
          name,
          prefix,
          digest,
          JSON.stringify(permissions),
          requestKey,
          requestHash,
          now,
          expiresAt,
          scope.tenantId,
          scope.principalId,
          scope.principalId,
          scope.workspaceId
        ),
        env.DB.prepare(
          `INSERT INTO platform_api_key_audit(id,key_id,tenant_id,workspace_id,actor_id,action,request_key,created_at)
          SELECT ?,id,tenant_id,workspace_id,created_by,'issued',request_key,created_at FROM platform_api_keys WHERE id=? AND tenant_id=? AND workspace_id=? AND secret_hash=? ON CONFLICT(id) DO NOTHING`
        ).bind(`audit_issue_${keyId}`, keyId, scope.tenantId, scope.workspaceId, digest),
      ]);
      if (batch.some((result) => result.success !== true)) throw new Error("key_write_unavailable");
      if (!(await currentManager(env.DB, scope)))
        return reply({ error: "key_management_forbidden" }, 403);
      const retained = await findKey(env.DB, scope, keyId);
      if (!retained) return reply({ error: "key_management_forbidden" }, 403);
      if (retained.request_hash !== requestHash)
        return reply({ error: "request_key_conflict" }, 409);
      const created = retained.secret_hash === digest;
      return reply(
        {
          scope,
          record: await dto(env.DB, retained),
          secret: created ? plaintext : null,
          replayed: !created,
        },
        created ? 201 : 200
      );
    }
    const command = ApiKeyRevokeSchema.safeParse(input);
    if (!command.success) return reply({ error: "invalid_key_command" }, 400);
    if (!id) return reply({ error: "not_found" }, 404);
    const row = await findKey(env.DB, scope, id);
    if (!row) return reply({ error: "key_not_found" }, 404);
    if (!row.revoked_at) {
      if (row.revision !== command.data.expectedRevision)
        return reply({ error: "key_changed" }, 409);
      const now = new Date().toISOString(),
        auditId = `audit_revoke_${row.id}`;
      const batch = await env.DB.batch([
        env.DB.prepare(
          `UPDATE platform_api_keys SET revoked_at=?,revision=2 WHERE id=? AND tenant_id=? AND workspace_id=? AND revoked_at IS NULL AND revision=? AND ${managerSql}`
        ).bind(
          now,
          row.id,
          scope.tenantId,
          scope.workspaceId,
          command.data.expectedRevision,
          ...managerArgs(scope)
        ),
        env.DB.prepare(
          `INSERT INTO platform_api_key_audit(id,key_id,tenant_id,workspace_id,actor_id,action,request_key,created_at)
          SELECT ?,id,tenant_id,workspace_id,?,'revoked',?,revoked_at FROM platform_api_keys WHERE id=? AND tenant_id=? AND workspace_id=? AND revoked_at=? AND ${managerSql} ON CONFLICT(id) DO NOTHING`
        ).bind(
          auditId,
          scope.principalId,
          command.data.requestKey,
          row.id,
          scope.tenantId,
          scope.workspaceId,
          now,
          ...managerArgs(scope)
        ),
      ]);
      if (batch.some((result) => result.success !== true))
        throw new Error("key_revoke_unavailable");
    }
    const observed = await findKey(env.DB, scope, id);
    if (!(await currentManager(env.DB, scope)))
      return reply({ error: "key_management_forbidden" }, 403);
    if (!observed?.revoked_at) return reply({ error: "key_changed" }, 409);
    return await readInventory(env.DB, scope, id);
  } catch {
    return reply({ error: "api_keys_unavailable" }, 503);
  }
}

/** Dedicated machine read lane. A key never becomes a browser/user session. */
export async function handleApiKeyRead(request: Request, env: AuthorityEnv): Promise<Response> {
  const url = new URL(request.url),
    match = /^\/internal\/key-access\/(workspace|activation)$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "key_operation_forbidden" }, 403);
  if (request.method !== "GET" || request.body)
    return reply({ error: "key_operation_forbidden" }, 403);
  const plaintext = /^Bearer (spk_[a-f0-9]{64}\.[a-f0-9]{64})$/.exec(
    request.headers.get("authorization") ?? ""
  )?.[1];
  const tenant = request.headers.get("x-tenant-id"),
    workspace = request.headers.get("x-expected-workspace-id");
  if (!plaintext || !tenant || !workspace) return reply({ error: "key_rejected" }, 401);
  try {
    const id = `key_${plaintext.slice(4, 68)}`,
      digest = await hash(plaintext),
      permission = `${match[1]}:read`;
    const valid = `k.id=? AND k.tenant_id=? AND k.workspace_id=? AND k.secret_hash=? AND k.revoked_at IS NULL AND julianday(k.expires_at)>julianday(?) AND ${issuerSql}`;
    const args = [id, tenant, workspace, digest, new Date().toISOString()];
    const row = await env.DB.prepare(`SELECT k.* FROM platform_api_keys k WHERE ${valid}`)
      .bind(...args)
      .first<KeyRow>();
    if (!row) return reply({ error: "key_rejected" }, 401);
    const permissions: unknown = JSON.parse(row.permissions_json);
    if (!Array.isArray(permissions) || !permissions.includes(permission))
      return reply({ error: "key_scope_forbidden" }, 403);
    // An issued key without its durable issue evidence is never usable.
    if (!(await dto(env.DB, row)).effective) return reply({ error: "key_rejected" }, 401);
    const selected =
      match[1] === "workspace"
        ? await env.DB.prepare(
            "SELECT id,name,type,created_at AS createdAt FROM workspaces WHERE id=? AND tenant_id=?"
          )
            .bind(workspace, tenant)
            .first()
        : await env.DB.prepare(
            "SELECT version,content_hash AS contentHash,created_at AS createdAt FROM workspace_activations WHERE workspace_id=? AND tenant_id=? ORDER BY version DESC LIMIT 1"
          )
            .bind(workspace, tenant)
            .first();
    if (match[1] === "workspace" && !selected) return reply({ error: "key_rejected" }, 401);
    const observedAt = new Date().toISOString(),
      auditId = `audit_read_${crypto.randomUUID()}`,
      requestKey = crypto.randomUUID();
    const batch = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO platform_api_key_audit(id,key_id,tenant_id,workspace_id,actor_id,action,request_key,created_at)
        SELECT ?,k.id,k.tenant_id,k.workspace_id,k.created_by,?,?,? FROM platform_api_keys k WHERE ${valid}`
      ).bind(auditId, permission, requestKey, observedAt, ...args.slice(0, 4), observedAt),
      env.DB.prepare(
        "UPDATE platform_api_keys SET last_used_at=? WHERE id=? AND tenant_id=? AND workspace_id=? AND EXISTS(SELECT 1 FROM platform_api_key_audit WHERE id=? AND key_id=platform_api_keys.id)"
      ).bind(observedAt, id, tenant, workspace, auditId),
    ]);
    if (batch.some((result) => result.success !== true))
      throw new Error("key_read_audit_unavailable");
    const audit = await env.DB.prepare(
      `SELECT a.id FROM platform_api_key_audit a JOIN platform_api_keys k ON k.id=a.key_id WHERE a.id=? AND ${valid}`
    )
      .bind(auditId, ...args.slice(0, 4), new Date().toISOString())
      .first();
    if (!audit) return reply({ error: "key_rejected" }, 401);
    const data = ApiKeyReadSchema.parse({
      version: "api-key-read.v1",
      operation: permission,
      keyId: id,
      scope: { tenantId: tenant, workspaceId: workspace },
      observedAt,
      auditId,
      [match[1]]: selected,
    });
    return reply(data);
  } catch {
    return reply({ error: "key_read_unavailable" }, 503);
  }
}
