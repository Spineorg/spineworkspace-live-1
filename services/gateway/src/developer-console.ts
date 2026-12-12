import type {
  DeveloperCheck,
  DeveloperConsoleSnapshot,
  DeveloperDelivery,
  DeveloperWebhook,
} from "@spineworkspace/contracts";
import catalogue from "./platform-contract.json";
import {
  approvedWebhookOrigins,
  approvedWebhookUrl,
  DEVELOPER_EVENT,
  deliveryConfigured,
  encryptWebhookSecret,
  sha256,
  type DeveloperDeliveryEnv,
} from "./developer-delivery";

export interface DeveloperAuthority {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
  productSessionVerified: boolean;
}
export interface DeveloperDeliveryBinding {
  dispatch(
    scope: { tenantId: string; workspaceId: string },
    deliveryId?: string
  ): Promise<{ available: boolean; attempted: number; acknowledged: number }>;
}
export interface DeveloperConsoleDeps extends DeveloperDeliveryEnv {
  delivery?: DeveloperDeliveryBinding;
  /** Existing Gateway ingress, not an arbitrary fetch target or caller-authored authority. */
  dispatchRead(request: Request): Promise<Response>;
  defer?(task: Promise<unknown>): void;
}
const READS = {
  session_actor: "Current identity and workspace",
  workspace_discovery: "Workspace discovery",
  connector_catalog: "Connector catalogue",
} as const;
const readPaths = {
  session_actor: "/api/v1/workbench/actor",
  workspace_discovery: "/api/v1/workspace/discovery",
  connector_catalog: "/api/v1/connectors/catalog",
} as const;
export function developerReadOperations() {
  return Object.entries(READS).flatMap(([operationId, label]) => {
    const path = readPaths[operationId as keyof typeof READS];
    const operation = catalogue.operations.find((item) => item.operationId === operationId);
    return operation?.method === "GET" && operation.path === path
      ? [{ operationId, label, method: "GET" as const, path }]
      : [];
  });
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store", vary: "Cookie, Authorization" },
  });
const id = (value: unknown, max = 200): value is string =>
  typeof value === "string" &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= max &&
  ![...value].some((char) => char.charCodeAt(0) < 32);
const obj = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
async function boundedText(
  body: ReadableStream<Uint8Array> | null,
  limit: number
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let text = "",
    size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new Error("body_too_large");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
  }
}
async function requestBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await boundedText(request.body, 8192);
    const value: unknown = JSON.parse(text);
    return obj(value) ? value : null;
  } catch {
    return null;
  }
}
interface CheckRow {
  id: string;
  actor_id: string;
  operation_id: string;
  method: "GET";
  path: string;
  state: DeveloperCheck["state"];
  status_code: number | null;
  duration_ms: number | null;
  created_at: string;
  completed_at: string | null;
  request_key: string;
}
interface HookRow {
  id: string;
  name: string;
  url: string;
  event_type: typeof DEVELOPER_EVENT;
  state: DeveloperWebhook["state"];
  revision: number;
  created_at: string;
  updated_at: string;
}
interface DeliveryRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  payload_sha256: string;
  state: DeveloperDelivery["state"];
  attempts: number;
  created_at: string;
  delivered_at: string | null;
  receipt_json: string | null;
  last_error: string | null;
}
const checkDto = (row: CheckRow): DeveloperCheck => ({
  id: row.id,
  actorId: row.actor_id,
  operationId: row.operation_id,
  method: row.method,
  path: row.path,
  state: row.state,
  statusCode: row.status_code,
  durationMs: row.duration_ms,
  createdAt: row.created_at,
  completedAt: row.completed_at,
});
const hookDto = (row: HookRow): DeveloperWebhook => ({
  id: row.id,
  name: row.name,
  url: row.url,
  eventType: row.event_type,
  state: row.state,
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  signingConfigured: true,
});
const deliveryDto = (row: DeliveryRow): DeveloperDelivery => ({
  id: row.id,
  eventId: row.event_id,
  endpointId: row.endpoint_id,
  payloadSha256: row.payload_sha256,
  state: row.state,
  attempts: row.attempts,
  createdAt: row.created_at,
  deliveredAt: row.delivered_at,
  receiptVerified: row.state === "delivered" && Boolean(row.receipt_json),
  lastError: row.last_error,
});
export async function developerSnapshot(
  scope: DeveloperAuthority,
  deps: DeveloperConsoleDeps
): Promise<DeveloperConsoleSnapshot> {
  const db = deps.DB!;
  const since = new Date(Date.now() - 86400_000).toISOString();
  const [requests, hooks, deliveries, usage] = await Promise.all([
    db
      .prepare(
        "SELECT * FROM developer_checks WHERE tenant_id=?1 AND workspace_id=?2 ORDER BY created_at DESC,id DESC LIMIT 50"
      )
      .bind(scope.tenantId, scope.workspaceId)
      .all<CheckRow>(),
    db
      .prepare(
        "SELECT id,name,url,event_type,state,revision,created_at,updated_at FROM developer_webhooks WHERE tenant_id=?1 AND workspace_id=?2 ORDER BY created_at DESC,id DESC LIMIT 50"
      )
      .bind(scope.tenantId, scope.workspaceId)
      .all<HookRow>(),
    db
      .prepare(
        "SELECT id,event_id,endpoint_id,payload_sha256,state,attempts,created_at,delivered_at,receipt_json,last_error FROM developer_delivery_outbox WHERE tenant_id=?1 AND workspace_id=?2 ORDER BY created_at DESC,id DESC LIMIT 50"
      )
      .bind(scope.tenantId, scope.workspaceId)
      .all<DeliveryRow>(),
    db
      .prepare(
        "SELECT COUNT(*) AS requests, SUM(CASE WHEN state='completed' THEN 1 ELSE 0 END) AS completed, SUM(CASE WHEN status_code>=400 OR state='unavailable' THEN 1 ELSE 0 END) AS errors, AVG(duration_ms) AS averageDurationMs FROM developer_checks WHERE tenant_id=?1 AND workspace_id=?2 AND created_at>=?3"
      )
      .bind(scope.tenantId, scope.workspaceId, since)
      .first<{
        requests: number;
        completed: number | null;
        errors: number | null;
        averageDurationMs: number | null;
      }>(),
  ]);
  if (
    [requests, hooks, deliveries].some(
      (result) => result.success !== true || !Array.isArray(result.results)
    ) ||
    !usage ||
    !Number.isSafeInteger(usage.requests) ||
    usage.requests < 0 ||
    [usage.completed, usage.errors].some(
      (value) => value !== null && (!Number.isSafeInteger(value) || value < 0)
    ) ||
    (usage.requests > 0 && (usage.completed === null || usage.errors === null)) ||
    (usage.averageDurationMs !== null &&
      (!Number.isFinite(usage.averageDurationMs) || usage.averageDurationMs < 0))
  )
    throw new Error("developer_snapshot_unavailable");
  return {
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    coverage: "console_api_checks",
    asOf: new Date().toISOString(),
    operations: developerReadOperations(),
    requests: requests.results.map(checkDto),
    usage: {
      since,
      requests: usage.requests,
      completed: usage.completed ?? 0,
      errors: usage.errors ?? 0,
      averageDurationMs: usage.averageDurationMs,
    },
    webhookRuntime: {
      available: deliveryConfigured(deps) && Boolean(deps.delivery),
      allowedOrigins: approvedWebhookOrigins(deps.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS),
      eventTypes: [DEVELOPER_EVENT],
    },
    webhooks: hooks.results.map(hookDto),
    deliveries: deliveries.results.map(deliveryDto),
  };
}
function safeJson(value: unknown, depth = 0): unknown {
  if (depth > 10) return "[depth limit]";
  if (typeof value === "string") return value.length > 4000 ? value.slice(0, 4000) + "…" : value;
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeJson(item, depth + 1));
  if (obj(value))
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 100)
        .filter(
          ([key]) =>
            !/(token|secret|credential|authorization|cookie|password|private.?key)/i.test(key)
        )
        .map(([key, item]) => [key, safeJson(item, depth + 1)])
    );
  return null;
}
async function check(
  request: Request,
  scope: DeveloperAuthority,
  deps: DeveloperConsoleDeps
): Promise<Response> {
  const body = await requestBody(request);
  if (
    !body ||
    Object.keys(body).some((key) => !["operationId", "requestKey"].includes(key)) ||
    !id(body.requestKey, 100) ||
    !id(body.operationId, 80)
  )
    return reply({ error: "invalid_check" }, 400);
  const operation = developerReadOperations().find((item) => item.operationId === body.operationId);
  if (!operation) return reply({ error: "unsupported_read_operation" }, 400);
  const db = deps.DB!,
    checkId = `dck_${crypto.randomUUID()}`,
    created = new Date().toISOString();
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO developer_checks(id,tenant_id,workspace_id,actor_id,request_key,operation_id,method,path,state,created_at) VALUES(?1,?2,?3,?4,?5,?6,'GET',?7,'running',?8)"
    )
    .bind(
      checkId,
      scope.tenantId,
      scope.workspaceId,
      scope.actorId,
      body.requestKey,
      operation.operationId,
      operation.path,
      created
    )
    .run();
  if (inserted.success !== true) throw new Error("check_persistence_unavailable");
  if (!inserted.meta.changes) {
    const prior = await db
      .prepare(
        "SELECT * FROM developer_checks WHERE tenant_id=?1 AND workspace_id=?2 AND actor_id=?3 AND request_key=?4"
      )
      .bind(scope.tenantId, scope.workspaceId, scope.actorId, body.requestKey)
      .first<CheckRow>();
    return prior?.operation_id === operation.operationId
      ? reply({
          scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
          check: checkDto(prior),
          replayed: true,
          result: null,
        })
      : reply({ error: "request_key_conflict" }, 409);
  }
  const started = Date.now();
  let status = 503,
    result: unknown = null,
    state: "completed" | "unavailable" = "unavailable";
  try {
    const headers = new Headers({
      "x-tenant-id": scope.tenantId,
      "x-expected-workspace-id": scope.workspaceId,
    });
    const credential = request.headers.get("authorization");
    if (credential) headers.set("authorization", credential);
    const upstream = await deps.dispatchRead(
      new Request(new URL(operation.path, request.url), {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      })
    );
    status = upstream.status;
    const text = await boundedText(upstream.body, 128_000);
    result = safeJson(JSON.parse(text));
    state = "completed";
  } catch {
    result = { error: "read_unavailable" };
  }
  const ended = new Date().toISOString(),
    duration = Math.max(0, Date.now() - started);
  const eventId = `dce_${checkId}`,
    payload = JSON.stringify({
      id: eventId,
      type: DEVELOPER_EVENT,
      occurredAt: ended,
      scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
      data: {
        requestId: checkId,
        operationId: operation.operationId,
        statusCode: status,
        durationMs: duration,
      },
    });
  const digest = await sha256(payload);
  const persisted = await db.batch([
    db
      .prepare(
        "UPDATE developer_checks SET state=?1,status_code=?2,duration_ms=?3,completed_at=?4 WHERE id=?5"
      )
      .bind(state, status, duration, ended, checkId),
    db
      .prepare(
        "INSERT OR IGNORE INTO developer_delivery_outbox(id,event_id,endpoint_id,tenant_id,workspace_id,payload_json,payload_sha256,state,next_attempt_at,created_at) SELECT 'ddl_' || ?1 || '_' || id,?2,id,tenant_id,workspace_id,?3,?4,'queued',?5,?5 FROM developer_webhooks WHERE tenant_id=?6 AND workspace_id=?7 AND state='active' AND event_type=?8"
      )
      .bind(
        checkId,
        eventId,
        payload,
        digest,
        ended,
        scope.tenantId,
        scope.workspaceId,
        DEVELOPER_EVENT
      ),
  ]);
  if (persisted.length !== 2 || persisted.some((result) => result.success !== true))
    throw new Error("check_persistence_unavailable");
  // Outbox is durable before dispatch; binding failures leave work queued for the private owner.
  if (deps.delivery) {
    const task = deps.delivery
      .dispatch({ tenantId: scope.tenantId, workspaceId: scope.workspaceId })
      .catch(() => {});
    if (deps.defer) deps.defer(task);
    else await task;
  }
  const stored = await db
    .prepare("SELECT * FROM developer_checks WHERE id=?1 AND tenant_id=?2 AND workspace_id=?3")
    .bind(checkId, scope.tenantId, scope.workspaceId)
    .first<CheckRow>();
  if (!stored) throw new Error("check_readback_unavailable");
  return reply({
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    check: checkDto(stored),
    replayed: false,
    result,
  });
}
async function createWebhook(
  request: Request,
  scope: DeveloperAuthority,
  deps: DeveloperConsoleDeps
): Promise<Response> {
  if (!deliveryConfigured(deps)) return reply({ error: "webhook_runtime_unavailable" }, 503);
  const body = await requestBody(request);
  if (
    !body ||
    Object.keys(body).some(
      (key) => !["name", "url", "signingSecret", "requestKey"].includes(key)
    ) ||
    !id(body.requestKey, 100) ||
    !id(body.name, 120) ||
    typeof body.signingSecret !== "string" ||
    body.signingSecret.length < 32 ||
    body.signingSecret.length > 256
  )
    return reply({ error: "invalid_webhook" }, 400);
  const url = approvedWebhookUrl(body.url, deps.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS);
  if (!url) return reply({ error: "webhook_destination_not_approved" }, 400);
  const db = deps.DB!,
    now = new Date().toISOString(),
    endpointId = `dwh_${crypto.randomUUID()}`;
  const requestHash = await sha256(JSON.stringify([body.name, url, body.signingSecret]));
  const prior = await db
    .prepare(
      "SELECT id,name,url,event_type,state,revision,created_at,updated_at,request_hash FROM developer_webhooks WHERE tenant_id=?1 AND workspace_id=?2 AND created_by=?3 AND request_key=?4"
    )
    .bind(scope.tenantId, scope.workspaceId, scope.actorId, body.requestKey)
    .first<HookRow & { request_hash: string }>();
  if (prior)
    return prior.request_hash === requestHash
      ? reply({
          scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
          webhook: hookDto(prior),
          replayed: true,
        })
      : reply({ error: "request_key_conflict" }, 409);
  const encrypted = await encryptWebhookSecret(
    body.signingSecret,
    deps.DEVELOPER_WEBHOOK_ENCRYPTION_KEY!
  );
  await db
    .prepare(
      "INSERT OR IGNORE INTO developer_webhooks(id,tenant_id,workspace_id,name,url,event_type,secret_ciphertext,state,revision,created_by,updated_by,created_at,updated_at,request_key,request_hash) VALUES(?1,?2,?3,?4,?5,?6,?7,'paused',1,?8,?8,?9,?9,?10,?11)"
    )
    .bind(
      endpointId,
      scope.tenantId,
      scope.workspaceId,
      body.name,
      url,
      DEVELOPER_EVENT,
      encrypted,
      scope.actorId,
      now,
      body.requestKey,
      requestHash
    )
    .run();
  const row = await db
    .prepare(
      "SELECT id,name,url,event_type,state,revision,created_at,updated_at,request_hash FROM developer_webhooks WHERE tenant_id=?1 AND workspace_id=?2 AND created_by=?3 AND request_key=?4"
    )
    .bind(scope.tenantId, scope.workspaceId, scope.actorId, body.requestKey)
    .first<HookRow & { request_hash: string }>();
  if (row && row.request_hash !== requestHash) return reply({ error: "request_key_conflict" }, 409);
  if (!row) throw new Error("webhook_readback_unavailable");
  return reply(
    { scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId }, webhook: hookDto(row) },
    201
  );
}
async function updateWebhook(
  request: Request,
  scope: DeveloperAuthority,
  deps: DeveloperConsoleDeps,
  endpointId: string
): Promise<Response> {
  const body = await requestBody(request);
  if (
    !body ||
    Object.keys(body).some((key) => !["revision", "state"].includes(key)) ||
    !Number.isSafeInteger(body.revision) ||
    !["active", "paused", "revoked"].includes(String(body.state))
  )
    return reply({ error: "invalid_webhook_change" }, 400);
  if (body.state === "active" && (!deliveryConfigured(deps) || !deps.delivery))
    return reply({ error: "webhook_runtime_unavailable" }, 503);
  const db = deps.DB!;
  const existing = await db
    .prepare(
      "SELECT id,name,url,event_type,state,revision,created_at,updated_at FROM developer_webhooks WHERE id=?1 AND tenant_id=?2 AND workspace_id=?3"
    )
    .bind(endpointId, scope.tenantId, scope.workspaceId)
    .first<HookRow>();
  if (!existing) return reply({ error: "webhook_not_found" }, 404);
  if (existing.state === "revoked" || existing.revision !== body.revision)
    return reply({ error: "webhook_revision_conflict" }, 409);
  if (
    body.state === "active" &&
    !approvedWebhookUrl(existing.url, deps.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS)
  )
    return reply({ error: "webhook_destination_not_approved" }, 400);
  const now = new Date().toISOString();
  const updated = await db
    .prepare(
      "UPDATE developer_webhooks SET state=?1,revision=revision+1,updated_by=?2,updated_at=?3 WHERE id=?4 AND tenant_id=?5 AND workspace_id=?6 AND revision=?7 AND state!='revoked' RETURNING id,name,url,event_type,state,revision,created_at,updated_at"
    )
    .bind(
      body.state,
      scope.actorId,
      now,
      endpointId,
      scope.tenantId,
      scope.workspaceId,
      body.revision
    )
    .first<HookRow>();
  if (!updated) return reply({ error: "webhook_revision_conflict" }, 409);
  if (body.state !== "active")
    await db
      .prepare(
        "UPDATE developer_delivery_outbox SET state=?1 WHERE endpoint_id=?2 AND tenant_id=?3 AND workspace_id=?4 AND state IN ('queued','retry','held')"
      )
      .bind(
        body.state === "revoked" ? "cancelled" : "held",
        endpointId,
        scope.tenantId,
        scope.workspaceId
      )
      .run();
  else
    await db
      .prepare(
        "UPDATE developer_delivery_outbox SET state='queued',next_attempt_at=?1 WHERE endpoint_id=?2 AND tenant_id=?3 AND workspace_id=?4 AND state='held'"
      )
      .bind(now, endpointId, scope.tenantId, scope.workspaceId)
      .run();
  if (body.state === "active" && deps.delivery) {
    const task = deps.delivery
      .dispatch({ tenantId: scope.tenantId, workspaceId: scope.workspaceId })
      .catch(() => {});
    if (deps.defer) deps.defer(task);
    else await task;
  }
  return reply({
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    webhook: hookDto(updated),
  });
}
export async function handleDeveloperConsole(
  request: Request,
  scope: DeveloperAuthority,
  deps: DeveloperConsoleDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "developer_admin_required" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url);
  if (url.search) return reply({ error: "invalid_developer_request" }, 400);
  if (!deps.DB) return reply({ error: "developer_store_unavailable" }, 503);
  try {
    if (url.pathname === "/api/v1/developers" && request.method === "GET")
      return reply(await developerSnapshot(scope, deps));
    if (url.pathname === "/api/v1/developers/checks" && request.method === "POST")
      return await check(request, scope, deps);
    if (url.pathname === "/api/v1/developers/webhooks" && request.method === "POST")
      return await createWebhook(request, scope, deps);
    const webhook = /^\/api\/v1\/developers\/webhooks\/(dwh_[a-f0-9-]{36})$/.exec(url.pathname);
    if (webhook && request.method === "PATCH")
      return await updateWebhook(request, scope, deps, webhook[1]);
    const retry = /^\/api\/v1\/developers\/deliveries\/(ddl_[a-z0-9_-]{1,150})\/retry$/.exec(
      url.pathname
    );
    if (retry && request.method === "POST") {
      const row = await deps.DB.prepare(
        "SELECT id,event_id,endpoint_id,payload_sha256,state,attempts,created_at,delivered_at,receipt_json,last_error FROM developer_delivery_outbox WHERE id=?1 AND tenant_id=?2 AND workspace_id=?3"
      )
        .bind(retry[1], scope.tenantId, scope.workspaceId)
        .first<DeliveryRow>();
      if (!row) return reply({ error: "delivery_not_found" }, 404);
      if (!deps.delivery || !deliveryConfigured(deps))
        return reply({ error: "webhook_runtime_unavailable" }, 503);
      if (!["retry", "queued"].includes(row.state))
        return reply({ error: "delivery_not_retryable" }, 409);
      await deps.DB.prepare(
        "UPDATE developer_delivery_outbox SET next_attempt_at=?1 WHERE id=?2 AND tenant_id=?3 AND workspace_id=?4 AND state IN ('queued','retry')"
      )
        .bind(new Date().toISOString(), row.id, scope.tenantId, scope.workspaceId)
        .run();
      const result = await deps.delivery.dispatch(
        { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
        row.id
      );
      return reply({
        scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
        dispatch: result,
      });
    }
    return reply({ error: "developer_route_not_found" }, 404);
  } catch {
    return reply({ error: "developer_operation_unconfirmed" }, 503);
  }
}
