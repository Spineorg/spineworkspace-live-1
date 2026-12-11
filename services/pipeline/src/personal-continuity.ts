import {
  readTwinCommand,
  readTwinDomainContext,
  PersonalContinuityScopeSchema,
  PersonalMemorySaveSchema,
  PersonalMemoryDeleteSchema,
  PersonalContinuityAckSchema,
  parsePersonalContinuity,
  type PersonalContinuityScope,
  type PersonalMemoryRecord,
} from "@spineworkspace/contracts";
export interface PersonalContinuityEnv {
  CACHE_DB?: D1Database;
  SERVICE_SECRET?: string;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
const digest = async (value: unknown) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)))
    ),
    (b) => b.toString(16).padStart(2, "0")
  ).join("");
class PersonalFailure extends Error {
  constructor(
    readonly code: string,
    readonly status: number
  ) {
    super(code);
  }
}
type ContextRow = {
  route: string;
  department: string | null;
  context_id: string;
  view_id: string;
  entity_id: string | null;
  work_id: string | null;
  expires_at: string;
};
type RecordRow = {
  id: string;
  thread_id: string;
  parent_record_id: string | null;
  origin_context_key: string;
  origin_route: string;
  title: string | null;
  content: string | null;
  created_at: string;
  deleted_at: string | null;
};
type CommandRow = {
  id: string;
  request_hash: string;
  record_id: string;
  operation: "save" | "delete";
};
const scopeArgs = (scope: PersonalContinuityScope) => [
  scope.tenantId,
  scope.workspaceId,
  scope.principalId,
];
const memberSql = `EXISTS(SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id AND w.id=?
 WHERE m.tenant_id=? AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
 AND lower(trim(m.status))='active' AND lower(trim(t.status))='active'
 AND lower(trim(m.role)) IN ('owner','admin','member','manager','analyst','operator'))`;
const memberArgs = (scope: PersonalContinuityScope) => [
  scope.workspaceId,
  scope.tenantId,
  scope.principalId,
  scope.principalId,
];
async function context(
  db: D1Database,
  scope: PersonalContinuityScope,
  expected: string
): Promise<ContextRow> {
  if (
    !(await db
      .prepare(`SELECT 1 WHERE ${memberSql}`)
      .bind(...memberArgs(scope))
      .first())
  )
    throw new PersonalFailure("personal_membership_required", 403);
  const row = await db
    .prepare(
      `SELECT route,department,context_id,view_id,entity_id,work_id,expires_at FROM active_work_context WHERE tenant_id=? AND user_id=? AND julianday(expires_at)>julianday('now') LIMIT 1`
    )
    .bind(scope.tenantId, scope.principalId)
    .first<ContextRow>();
  if (
    !row ||
    !/^\/workspace\/personal(?:\/[^?#]*)?$/.test(row.route) ||
    (row.department !== null && row.department !== "personal") ||
    !row.context_id ||
    !row.view_id ||
    row.entity_id ||
    row.work_id
  )
    throw new PersonalFailure("personal_context_required", 409);
  const actual = await digest([
    "personal",
    row.route,
    row.context_id,
    row.view_id,
    row.entity_id ?? null,
    row.work_id ?? null,
  ]);
  if (actual !== expected) throw new PersonalFailure("personal_context_changed", 409);
  return row;
}
/** Same-current-context predicate participates in every commit/read, not only preflight. */
function authority(scope: PersonalContinuityScope, row: ContextRow) {
  return {
    sql: `${memberSql} AND EXISTS(SELECT 1 FROM active_work_context a WHERE a.tenant_id=? AND a.user_id=? AND a.route=? AND (a.department IS NULL OR a.department='personal') AND a.context_id=? AND a.view_id=? AND COALESCE(a.entity_id,'')='' AND COALESCE(a.work_id,'')='' AND julianday(a.expires_at)>julianday('now'))`,
    args: [
      ...memberArgs(scope),
      scope.tenantId,
      scope.principalId,
      row.route,
      row.context_id,
      row.view_id,
    ],
  };
}
function project(row: RecordRow): PersonalMemoryRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    parentRecordId: row.parent_record_id,
    authorship: "human",
    source: "explicit_user_note",
    origin: {
      contextKey: row.origin_context_key,
      route: row.origin_route,
      threadProvenance: "user_supplied_correlation",
    },
    state: row.deleted_at ? "deleted" : "active",
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}
async function read(db: D1Database, scope: PersonalContinuityScope, key: string, id?: string) {
  const current = await context(db, scope, key),
    guard = authority(scope, current);
  const result = await db
    .prepare(
      `SELECT r.* FROM personal_memory_records r WHERE tenant_id=? AND workspace_id=? AND principal_id=? ${id ? "AND id=?" : "AND deleted_at IS NULL"} AND ${guard.sql} ORDER BY created_at DESC,id LIMIT 51`
    )
    .bind(...scopeArgs(scope), ...(id ? [id] : []), ...guard.args)
    .all<RecordRow>();
  if (!result.success || !Array.isArray(result.results)) throw new Error("personal_read_failed");
  await context(db, scope, key);
  if (id && !result.results.length) throw new PersonalFailure("personal_memory_not_found", 404);
  const value = parsePersonalContinuity(
    {
      version: "personal-continuity.v1",
      scope,
      contextKey: key,
      observedAt: new Date().toISOString(),
      records: result.results.slice(0, 50).map(project),
      truncated: result.results.length > 50,
      canonicalAuthority: false,
    },
    scope
  );
  if (!value) throw new Error("personal_readback_invalid");
  return value;
}
export async function handlePersonalContinuity(
  request: Request,
  env: PersonalContinuityEnv
): Promise<Response> {
  const url = new URL(request.url),
    match = /^\/internal\/personal-continuity(?:\/(pmr_[a-f0-9]{64}))?$/.exec(url.pathname),
    id = match?.[1];
  if (!match || url.search) return reply({ error: "route_not_found" }, 404);
  if (
    !(
      request.method === "GET" ||
      (request.method === "POST" && !id) ||
      (request.method === "DELETE" && id)
    )
  )
    return reply({ error: "method_not_allowed" }, 405);
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET)
    return reply({ error: "verified_personal_scope_required" }, 403);
  const parsedScope = PersonalContinuityScopeSchema.safeParse({
    tenantId: request.headers.get("x-tenant-id"),
    workspaceId: request.headers.get("x-workspace-id"),
    principalId: request.headers.get("x-actor-id"),
  });
  const access = readTwinDomainContext(request);
  if (!parsedScope.success || access?.domainId !== "personal" || !access.contextKey)
    return reply({ error: "personal_context_required" }, 409);
  const scope = parsedScope.data,
    key = access.contextKey,
    db = env.CACHE_DB;
  if (!db) return reply({ error: "personal_continuity_unavailable" }, 503);
  try {
    if (request.method === "GET") {
      if (request.body) return reply({ error: "unexpected_body" }, 400);
      return reply(await read(db, scope, key, id));
    }
    if (
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    )
      return reply({ error: "json_required" }, 415);
    let body: unknown;
    try {
      body = await readTwinCommand(request);
    } catch {
      return reply({ error: "invalid_personal_command" }, 400);
    }
    const deleting = request.method === "DELETE";
    const parsed = deleting
      ? PersonalMemoryDeleteSchema.safeParse(body)
      : PersonalMemorySaveSchema.safeParse(body);
    if (!parsed.success) return reply({ error: "invalid_personal_command" }, 400);
    const command = parsed.data,
      operation = deleting ? "delete" : "save",
      now = new Date().toISOString();
    const current = await context(db, scope, key),
      guard = authority(scope, current);
    const commandId = `pmc_${await digest([...scopeArgs(scope), command.requestKey])}`;
    const recordId = id ?? `pmr_${await digest([...scopeArgs(scope), command.requestKey])}`;
    // Context is authority for this invocation. Replay keeps original provenance,
    // while the same immutable command may resume in another current Personal view.
    const hash = await digest([operation, recordId, command]);
    const old = await db
      .prepare(
        "SELECT id,request_hash,record_id,operation FROM personal_memory_commands WHERE tenant_id=? AND workspace_id=? AND principal_id=? AND request_key=?"
      )
      .bind(...scopeArgs(scope), command.requestKey)
      .first<CommandRow>();
    if (old && old.request_hash !== hash) return reply({ error: "personal_command_conflict" }, 409);
    if (!old) {
      const save = deleting ? null : PersonalMemorySaveSchema.parse(command);
      const parent = save?.parentRecordId;
      const targetGuard =
        deleting || parent
          ? ` AND EXISTS(SELECT 1 FROM personal_memory_records r WHERE r.id=? AND r.tenant_id=? AND r.workspace_id=? AND r.principal_id=? AND r.deleted_at IS NULL)`
          : "";
      const targetArgs =
        deleting || parent ? [deleting ? recordId : parent!, ...scopeArgs(scope)] : [];
      const commands = [
        db
          .prepare(
            `INSERT INTO personal_memory_commands(id,tenant_id,workspace_id,principal_id,request_key,request_hash,record_id,operation,created_at)
    SELECT ?,?,?,?,?,?,?,?,? WHERE ${guard.sql}${targetGuard} ON CONFLICT(tenant_id,workspace_id,principal_id,request_key) DO NOTHING`
          )
          .bind(
            commandId,
            ...scopeArgs(scope),
            command.requestKey,
            hash,
            recordId,
            operation,
            now,
            ...guard.args,
            ...targetArgs
          ),
      ];
      const exact = `EXISTS(SELECT 1 FROM personal_memory_commands c WHERE c.id=? AND c.tenant_id=? AND c.workspace_id=? AND c.principal_id=? AND c.request_hash=? AND c.operation=?)`;
      const exactArgs = [commandId, ...scopeArgs(scope), hash, operation];
      if (save)
        commands.push(
          db
            .prepare(
              `INSERT INTO personal_memory_records(id,tenant_id,workspace_id,principal_id,thread_id,parent_record_id,origin_context_key,origin_route,title,content,created_at,deleted_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,NULL WHERE ${exact} ON CONFLICT(id) DO NOTHING`
            )
            .bind(
              recordId,
              ...scopeArgs(scope),
              save.threadId,
              save.parentRecordId ?? null,
              key,
              current.route,
              save.title,
              save.content,
              now,
              ...exactArgs
            )
        );
      else
        commands.push(
          db
            .prepare(
              `UPDATE personal_memory_records SET title=NULL,content=NULL,deleted_at=? WHERE id=? AND tenant_id=? AND workspace_id=? AND principal_id=? AND deleted_at IS NULL AND ${exact}`
            )
            .bind(now, recordId, ...scopeArgs(scope), ...exactArgs)
        );
      const result = await db.batch(commands);
      if (result.some((item) => !item.success)) throw new Error("personal_commit_unconfirmed");
    }
    await context(db, scope, key);
    const recorded = await db
      .prepare(
        "SELECT id,request_hash,record_id,operation FROM personal_memory_commands WHERE id=? AND tenant_id=? AND workspace_id=? AND principal_id=?"
      )
      .bind(commandId, ...scopeArgs(scope))
      .first<CommandRow>();
    if (!recorded)
      return reply(
        {
          error: deleting ? "personal_memory_not_found" : "personal_context_or_parent_changed",
        },
        deleting ? 404 : 409
      );
    if (
      recorded.request_hash !== hash ||
      recorded.record_id !== recordId ||
      recorded.operation !== operation
    )
      return reply({ error: "personal_command_conflict" }, 409);
    const actual = await read(db, scope, key, recordId);
    if (deleting && actual.records[0]?.state !== "deleted")
      throw new Error("personal_delete_unconfirmed");
    return reply(
      PersonalContinuityAckSchema.parse({
        version: "personal-continuity-command.v1",
        scope,
        commandId,
        recordId,
        operation,
      })
    );
  } catch (error) {
    return error instanceof PersonalFailure
      ? reply({ error: error.code }, error.status)
      : reply({ error: "personal_continuity_unavailable" }, 503);
  }
}
