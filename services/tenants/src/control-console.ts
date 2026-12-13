import { Hono } from "hono";
import {
  isControlView,
  parseControlCommand,
  parseControlEvidence,
  type ControlEvidence,
  type ControlRelease,
  type ControlScope,
  type ControlTenant,
  type ControlView,
} from "@spineworkspace/contracts";
import {
  digestContextRequestBody,
  verifyContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { Env } from "./context";
import { readBoundedTenantBody, resolveBoundTenantAuthority } from "./tenant-route-authority";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
type Grant = {
  role: "operator" | "observer";
  granted_at: string;
  granted_by: string;
  expires_at: string | null;
};
type TenantRow = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  status: string;
  updated_at: string;
  operator_revision: number;
  workspace_count: number;
  member_count: number;
};
type ReleaseRow = {
  id: string;
  service: string;
  environment: string;
  version: string;
  git_commit: string | null;
  status: string;
  provider: string;
  created_at: string;
  updated_at: string;
};
type EventRow = {
  id: string;
  actor_id: string;
  operation: string;
  target_id: string;
  reason: string;
  created_at: string;
  payload: string;
  request_hash: string;
};
const tenantColumns = `t.id,t.name,t.slug,t.plan,t.status,t.updated_at,t.operator_revision,
 (SELECT count(*) FROM workspaces w WHERE w.tenant_id=t.id) AS workspace_count,
 (SELECT count(*) FROM tenant_users m WHERE m.tenant_id=t.id AND lower(m.status)='active') AS member_count`;
const releaseColumns =
  "id,service,environment,version,git_commit,status,provider,created_at,updated_at";
async function revisionHash(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value))
  );
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function tenantRecord(row: TenantRow): Promise<ControlTenant> {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    status: row.status,
    updatedAt: row.updated_at,
    workspaceCount: row.workspace_count,
    memberCount: row.member_count,
    revision: await revisionHash([row.id, row.name, row.updated_at, row.operator_revision]),
  };
}
async function releaseRevision(row: ReleaseRow) {
  return revisionHash([
    row.id,
    row.service,
    row.environment,
    row.version,
    row.git_commit,
    row.status,
    row.provider,
    row.created_at,
    row.updated_at,
  ]);
}
async function checkedRows<T>(query: D1PreparedStatement): Promise<T[]> {
  const result = await query.all<T>();
  if (result.success !== true || !Array.isArray(result.results))
    throw new Error("Control ledger unavailable");
  return result.results;
}

/** Only the gateway can assert this surface. The live operator grant is separate
 * from membership and from Console visibility; an expired grant fails closed. */
export async function authorizeControlRequest(
  request: Request,
  env: Env,
  body: string
): Promise<{ scope: ControlScope; grant: Grant } | Response> {
  const token = request.headers.get("x-iw-gateway-assertion"),
    secret = env.CONTEXT_GATEWAY_ASSERTION_SECRET;
  if (!token || !secret) return reply({ error: "operator_assertion_required" }, 401);
  const claim = await verifyContextGatewayAssertion(secret, token);
  if (
    !claim ||
    !claim.workspaceId ||
    claim.method !== request.method ||
    claim.path !== new URL(request.url).pathname ||
    claim.bodyDigest !== (await digestContextRequestBody(body))
  )
    return reply({ error: "operator_assertion_rejected" }, 401);
  const authority = await resolveBoundTenantAuthority(request, env, claim.tenantId, body);
  if (!authority.ok) return reply({ error: authority.code }, authority.status);
  if (!["owner", "admin"].includes(authority.role.toLowerCase()))
    return reply({ error: "platform_operator_required" }, 403);
  const grant = await env.DB.prepare(
    `SELECT o.role,o.granted_at,o.granted_by,o.expires_at FROM platform_operators o
    JOIN tenants t ON t.id=o.tenant_id JOIN workspaces w ON w.tenant_id=o.tenant_id AND w.id=?
    WHERE o.principal_id=? AND o.tenant_id=? AND o.status='active' AND lower(t.status)='active'
      AND (o.expires_at IS NULL OR julianday(o.expires_at)>julianday('now'))`
  )
    .bind(claim.workspaceId, authority.principalId, authority.tenantId)
    .first<Grant>();
  if (!grant || !["operator", "observer"].includes(grant.role))
    return reply({ error: "platform_operator_required" }, 403);
  return {
    scope: {
      tenantId: authority.tenantId,
      workspaceId: claim.workspaceId,
      principalId: authority.principalId,
    },
    grant,
  };
}

async function evidence(
  env: Env,
  scope: ControlScope,
  grant: Grant,
  view: ControlView
): Promise<Response> {
  const data: ControlEvidence = {
    version: "control-console.v1",
    scope,
    view,
    observedAt: new Date().toISOString(),
    authority: {
      role: grant.role,
      grantedAt: grant.granted_at,
      grantedBy: grant.granted_by,
      expiresAt: grant.expires_at,
    },
    tenants: [],
    releases: [],
    incidents: [],
    events: [],
    truncated: false,
  };
  const events = await checkedRows<EventRow>(
    env.DB.prepare(
      `SELECT id,actor_id,operation,target_id,reason,created_at,payload,request_hash FROM platform_control_events
    WHERE (?='access' OR (?='tenants' AND operation='rename_tenant') OR (?='incidents' AND operation IN ('create_incident','transition_incident')) OR (?='releases' AND operation='review_release'))
    ORDER BY created_at DESC,id DESC LIMIT 101`
    ).bind(view, view, view, view)
  );
  data.truncated = events.length > 100;
  data.events = events
    .slice(0, 100)
    .map((e) => ({
      id: e.id,
      actorId: e.actor_id,
      operation: e.operation,
      targetId: e.target_id,
      reason: e.reason,
      at: e.created_at,
    }));
  if (view === "tenants") {
    const rows = await checkedRows<TenantRow>(
      env.DB.prepare(
        `SELECT ${tenantColumns} FROM tenants t ORDER BY t.updated_at DESC,t.id LIMIT 101`
      ).bind()
    );
    data.truncated ||= rows.length > 100;
    data.tenants = await Promise.all(rows.slice(0, 100).map(tenantRecord));
  }
  if (view === "incidents") {
    const rows = await checkedRows<ControlEvidence["incidents"][number]>(
      env.DB.prepare(
        `SELECT id,tenant_id AS tenantId,title,severity,state,revision,created_by AS createdBy,created_at AS createdAt,updated_by AS updatedBy,updated_at AS updatedAt
      FROM platform_incidents ORDER BY updated_at DESC,id DESC LIMIT 101`
      ).bind()
    );
    data.truncated ||= rows.length > 100;
    data.incidents = rows.slice(0, 100);
  }
  if (view === "releases") {
    // Read projection of the Deployment MCP ledger in the shared D1 binding.
    // The control service cannot dispatch deployments or alter their status.
    const rows = await checkedRows<
      ReleaseRow & {
        review_payload: string | null;
        review_actor: string;
        review_at: string;
        review_reason: string;
      }
    >(
      env.DB.prepare(
        `SELECT d.id,d.service,d.environment,d.version,d.git_commit,d.status,d.provider,d.created_at,d.updated_at,
      e.payload AS review_payload,e.actor_id AS review_actor,e.created_at AS review_at,e.reason AS review_reason
      FROM deployments d LEFT JOIN platform_control_events e ON e.id=(SELECT id FROM platform_control_events
        WHERE operation='review_release' AND target_id=d.id ORDER BY created_at DESC,id DESC LIMIT 1)
      ORDER BY d.updated_at DESC,d.id LIMIT 101`
      ).bind()
    );
    data.truncated ||= rows.length > 100;
    data.releases = await Promise.all(
      rows.slice(0, 100).map(async (row) => {
        let review: ControlRelease["review"] = null;
        if (row.review_payload !== null) {
          const payload: unknown = JSON.parse(row.review_payload);
          if (
            !payload ||
            typeof payload !== "object" ||
            !("verdict" in payload) ||
            (payload.verdict !== "accepted" && payload.verdict !== "needs_attention") ||
            !("expectedRevision" in payload) ||
            typeof payload.expectedRevision !== "string"
          )
            throw new Error("Invalid release review");
          review = {
            verdict: payload.verdict,
            revision: payload.expectedRevision,
            by: row.review_actor,
            at: row.review_at,
            reason: row.review_reason,
          };
        }
        return {
          id: row.id,
          service: row.service,
          environment: row.environment,
          version: row.version,
          commit: row.git_commit,
          status: row.status,
          provider: row.provider,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          revision: await releaseRevision(row),
          review,
        };
      })
    );
  }
  const verified = parseControlEvidence(data, scope, view);
  return verified ? reply(verified) : reply({ error: "control_evidence_invalid" }, 503);
}

async function mutate(
  env: Env,
  scope: ControlScope,
  view: ControlView,
  raw: string
): Promise<Response> {
  const command = parseControlCommand(JSON.parse(raw));
  if (
    !command ||
    (command.operation === "rename_tenant"
      ? view !== "tenants"
      : command.operation === "review_release"
        ? view !== "releases"
        : view !== "incidents")
  )
    return reply({ error: "invalid_control_command" }, 400);
  const requestHash = await digestContextRequestBody(JSON.stringify(command));
  const existing = await env.DB.prepare(
    "SELECT id,target_id,request_hash FROM platform_control_events WHERE actor_id=? AND operator_tenant_id=? AND request_key=?"
  )
    .bind(scope.principalId, scope.tenantId, command.requestKey)
    .first<EventRow>();
  if (existing)
    return existing.request_hash === requestHash
      ? reply({ accepted: true, eventId: existing.id, targetId: existing.target_id })
      : reply({ error: "idempotency_conflict" }, 409);
  const now = new Date().toISOString(),
    eventId = `pce_${crypto.randomUUID()}`;
  let targetId = "targetId" in command ? command.targetId : `inc_${crypto.randomUUID()}`;
  let payload: Record<string, unknown> = { ...command };
  let predicate = "1=1";
  let predicateArgs: (string | null)[] = [];
  if (command.operation === "rename_tenant") {
    const row = await env.DB.prepare(`SELECT ${tenantColumns} FROM tenants t WHERE t.id=?`)
      .bind(targetId)
      .first<TenantRow>();
    if (!row) return reply({ error: "control_target_missing" }, 404);
    if ((await tenantRecord(row)).revision !== command.expectedRevision)
      return reply({ error: "control_revision_conflict" }, 409);
    if (row.name === command.name) return reply({ error: "control_no_change" }, 409);
    payload = {
      ...command,
      previousName: row.name,
      previousUpdatedAt: row.updated_at,
      previousRevision: row.operator_revision,
    };
  } else if (command.operation === "review_release") {
    const row = await env.DB.prepare(`SELECT ${releaseColumns} FROM deployments WHERE id=?`)
      .bind(targetId)
      .first<ReleaseRow>();
    if (!row) return reply({ error: "control_target_missing" }, 404);
    if ((await releaseRevision(row)) !== command.expectedRevision)
      return reply({ error: "control_revision_conflict" }, 409);
    predicate = `EXISTS(SELECT 1 FROM deployments WHERE id=? AND service=? AND environment=? AND version=? AND git_commit IS ? AND status=? AND provider=? AND created_at=? AND updated_at=?)`;
    predicateArgs = [
      row.id,
      row.service,
      row.environment,
      row.version,
      row.git_commit,
      row.status,
      row.provider,
      row.created_at,
      row.updated_at,
    ];
  }
  try {
    const result = await env.DB.prepare(
      `INSERT INTO platform_control_events(id,actor_id,operator_tenant_id,request_key,request_hash,operation,target_id,payload,reason,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${predicate} ON CONFLICT(actor_id,operator_tenant_id,request_key) DO NOTHING`
    )
      .bind(
        eventId,
        scope.principalId,
        scope.tenantId,
        command.requestKey,
        requestHash,
        command.operation,
        targetId,
        JSON.stringify(payload),
        command.reason,
        now,
        ...predicateArgs
      )
      .run();
    if (result.success !== true) return reply({ error: "control_write_unavailable" }, 503);
    const readback = await env.DB.prepare(
      "SELECT id,target_id,request_hash FROM platform_control_events WHERE actor_id=? AND operator_tenant_id=? AND request_key=?"
    )
      .bind(scope.principalId, scope.tenantId, command.requestKey)
      .first<EventRow>();
    if (!readback || readback.request_hash !== requestHash)
      return reply({ error: "control_revision_conflict" }, 409);
    targetId = readback.target_id;
    return reply({ accepted: true, eventId: readback.id, targetId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("operator_revoked"))
      return reply({ error: "platform_operator_required" }, 403);
    if (message.includes("control_revision_conflict"))
      return reply({ error: "control_revision_conflict" }, 409);
    if (message.includes("control_target_missing"))
      return reply({ error: "control_target_missing" }, 404);
    return reply({ error: "control_write_unavailable" }, 503);
  }
}

export const controlConsole = new Hono<{ Bindings: Env }>();
controlConsole.all("/:view", async (c) => {
  const view = c.req.param("view");
  if (!isControlView(view) || new URL(c.req.url).search)
    return reply({ error: "route_not_found" }, 404);
  if (c.req.method !== "GET" && !(c.req.method === "POST" && view !== "access"))
    return reply({ error: "method_not_allowed" }, 405);
  try {
    const body = await readBoundedTenantBody(c.req.raw.clone());
    if (body === null) return reply({ error: "request_too_large" }, 413);
    const authorization = await authorizeControlRequest(c.req.raw, c.env, body);
    if (authorization instanceof Response) return authorization;
    const { scope, grant } = authorization;
    if (c.req.method === "GET") return await evidence(c.env, scope, grant, view);
    if (grant.role !== "operator") return reply({ error: "platform_operator_write_required" }, 403);
    try {
      JSON.parse(body);
    } catch {
      return reply({ error: "invalid_control_command" }, 400);
    }
    return await mutate(c.env, scope, view, body);
  } catch {
    return reply({ error: "control_console_unavailable" }, 503);
  }
});
