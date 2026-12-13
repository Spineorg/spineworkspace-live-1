import {
  PersonalContextSelectSchema,
  PersonalContextEvidenceSchema,
  PersonalMemorySaveSchema,
  PersonalMemoryDeleteSchema,
  PersonalContinuityAckSchema,
  personalMemoryRecordId,
  parsePersonalContinuity,
  samePersonalScope,
  readTwinCommand,
  TWIN_DOMAIN_CONTEXT_HEADER,
  twinDomainContextHeader,
  sameTwinDomainContext,
} from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
import { resolveTwinDomainContext } from "./twin-domain-context";
export interface PersonalContinuityGatewayDeps {
  DB?: D1Database;
  pipeline?: { fetch(request: Request): Promise<Response> };
  serviceSecret?: string;
  mcpConnector?: { fetch(request: Request): Promise<Response> };
  gatewayConnectorSecret?: string;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
const errors = new Set([
  "personal_membership_required",
  "personal_context_required",
  "personal_context_changed",
  "personal_memory_not_found",
  "personal_command_conflict",
  "personal_context_or_parent_changed",
  "invalid_personal_command",
]);
export async function handlePersonalContinuityGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: PersonalContinuityGatewayDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url);
  if (url.pathname === "/api/v1/personal-continuity/context" && !url.search)
    return selectPersonalContext(request, scope, deps);
  const match = /^\/api\/v1\/personal-continuity(?:\/(pmr_[a-f0-9]{64}))?$/.exec(url.pathname),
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
  if (!deps.DB || !deps.pipeline || !deps.serviceSecret)
    return reply({ error: "personal_continuity_unavailable" }, 503);
  try {
    const access = await resolveTwinDomainContext(deps.DB, scope);
    if (access.domainId !== "personal" || !access.contextKey)
      return reply({ error: "personal_context_required" }, 409);
    let body: string | undefined;
    if (request.method !== "GET") {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      let raw: unknown;
      try {
        raw = await readTwinCommand(request);
      } catch {
        return reply({ error: "invalid_personal_command" }, 400);
      }
      const parsed =
        request.method === "POST"
          ? PersonalMemorySaveSchema.safeParse(raw)
          : PersonalMemoryDeleteSchema.safeParse(raw);
      if (!parsed.success) return reply({ error: "invalid_personal_command" }, 400);
      body = JSON.stringify(parsed.data);
    } else if (request.body) return reply({ error: "unexpected_body" }, 400);
    const response = await deps.pipeline.fetch(
      new Request(`https://pipeline/internal/personal-continuity${id ? `/${id}` : ""}`, {
        method: request.method,
        body,
        headers: {
          "content-type": "application/json",
          "x-service-secret": deps.serviceSecret,
          "x-tenant-id": scope.tenantId,
          "x-workspace-id": scope.workspaceId,
          "x-actor-id": scope.actorId,
          [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(access),
        },
        redirect: "manual",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      })
    );
    const value: unknown = await response.json();
    if (!sameTwinDomainContext(access, await resolveTwinDomainContext(deps.DB, scope)))
      return reply({ error: "personal_context_changed" }, 409);
    if (!response.ok) {
      const code =
        value &&
        typeof value === "object" &&
        "error" in value &&
        typeof value.error === "string" &&
        errors.has(value.error)
          ? value.error
          : "personal_continuity_unavailable";
      return reply(
        { error: code },
        [400, 403, 404, 409].includes(response.status) ? response.status : 503
      );
    }
    const actual = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
    };
    if (request.method === "GET") {
      const data = parsePersonalContinuity(value, actual);
      return data &&
        data.contextKey === access.contextKey &&
        (!id || (data.records.length === 1 && data.records[0].id === id))
        ? reply(data)
        : reply({ error: "personal_continuity_invalid_response" }, 503);
    }
    const ack = PersonalContinuityAckSchema.safeParse(value);
    return ack.success &&
      samePersonalScope(ack.data.scope, actual) &&
      ack.data.operation === (request.method === "POST" ? "save" : "delete") &&
      ack.data.recordId ===
        (id ?? (await personalMemoryRecordId(actual, JSON.parse(body!).requestKey)))
      ? reply(ack.data)
      : reply({ error: "personal_continuity_invalid_response" }, 503);
  } catch (error) {
    const denied = error instanceof Error && error.message === "twin_domain_not_authorized";
    const changed =
      error instanceof Error &&
      ["twin_domain_context_required", "twin_domain_context_changed"].includes(error.message);
    return reply(
      {
        error: denied
          ? "personal_membership_required"
          : changed
            ? "personal_context_changed"
            : "personal_continuity_unavailable",
      },
      denied ? 403 : changed ? 409 : 503
    );
  }
}

/** Selection uses the retained continuity owner, then reads actual current D1 state. */
async function selectPersonalContext(
  request: Request,
  scope: ApprovalReviewScope,
  deps: PersonalContinuityGatewayDeps
): Promise<Response> {
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  if (!deps.DB || !deps.mcpConnector || !deps.gatewayConnectorSecret)
    return reply({ error: "personal_context_unavailable" }, 503);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  )
    return reply({ error: "json_required" }, 415);
  try {
    const command = PersonalContextSelectSchema.safeParse(await readTwinCommand(request));
    if (!command.success) return reply({ error: "invalid_personal_command" }, 400);
    // Current membership is independently required even if the context being replaced is expired.
    const member = await deps.DB.prepare(
      `SELECT m.role FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE m.tenant_id=? AND (m.principal_id=? OR(m.id=? AND COALESCE(m.principal_id,'')='')) AND m.status='active' AND t.status='active'`
    )
      .bind(scope.workspaceId, scope.tenantId, scope.actorId, scope.actorId)
      .first<{ role: string }>();
    if (!member) return reply({ error: "personal_membership_required" }, 403);
    const event = {
      eventId: command.data.requestKey,
      route: "/workspace/personal/continuity",
      viewId: "personal-continuity",
      contextId: `personal:${command.data.requestKey}`,
      contextType: "personal",
      eventType: "view.opened",
      occurredAt: new Date().toISOString(),
      metadata: {
        domain: "personal",
        view: "continuity",
        source: "platform-console",
      },
    };
    const response = await deps.mcpConnector.fetch(
      new Request("https://mcp/v1/continuity-bridge/active-context", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": deps.gatewayConnectorSecret,
          "x-tenant-id": scope.tenantId,
          "x-user-id": scope.actorId,
          "x-workspace-id": scope.workspaceId,
          "x-user-role": member.role,
        },
        body: JSON.stringify({ event }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      })
    );
    if (!response.ok)
      return reply({ error: "personal_context_unavailable" }, response.status === 403 ? 403 : 503);
    const current = await resolveTwinDomainContext(deps.DB, scope);
    const expected = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            JSON.stringify(["personal", event.route, event.contextId, event.viewId, null, null])
          )
        )
      ),
      (b) => b.toString(16).padStart(2, "0")
    ).join("");
    if (current.domainId !== "personal" || current.contextKey !== expected)
      return reply({ error: "personal_context_changed" }, 409);
    return reply(
      PersonalContextEvidenceSchema.parse({
        version: "personal-context.v1",
        scope: {
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          principalId: scope.actorId,
        },
        contextKey: current.contextKey,
        observedAt: new Date().toISOString(),
      })
    );
  } catch {
    return reply({ error: "personal_context_unavailable" }, 503);
  }
}
