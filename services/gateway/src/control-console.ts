import {
  isControlView,
  parseControlCommand,
  parseControlEvidence,
} from "@spineworkspace/contracts";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
export async function handleControlConsoleGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: { tenants?: { fetch(request: Request): Promise<Response> }; assertionSecret?: string }
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "platform_operator_required" }, 403);
  const url = new URL(request.url),
    view = /^\/api\/v1\/control-console\/([^/]+)$/.exec(url.pathname)?.[1];
  if (!isControlView(view) || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "POST" && view !== "access"))
    return reply({ error: "method_not_allowed" }, 405);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_changed" }, 409);
  if (!deps.tenants || !deps.assertionSecret)
    return reply({ error: "control_console_unavailable" }, 503);
  try {
    const raw = request.method === "POST" ? await request.text() : "";
    if (raw.length > 16_384) return reply({ error: "request_too_large" }, 413);
    const command = request.method === "POST" ? parseControlCommand(JSON.parse(raw)) : null;
    if (request.method === "POST" && !command)
      return reply({ error: "invalid_control_command" }, 400);
    const body = command ? JSON.stringify(command) : "",
      path = `/internal/control-console/${view}`,
      now = Math.floor(Date.now() / 1000);
    const assertion = await signContextGatewayAssertion(deps.assertionSecret, {
      version: "context-gateway.v1",
      nonce: crypto.randomUUID(),
      issuedAt: now,
      expiresAt: now + 30,
      method: request.method,
      path,
      bodyDigest: await digestContextRequestBody(body),
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
      sessionId: `verified-product:${crypto.randomUUID()}`,
      roles: [scope.membershipRole],
      permissions: [],
    });
    const response = await deps.tenants.fetch(
      new Request(`https://tenants${path}`, {
        method: request.method,
        body: body || undefined,
        headers: {
          "content-type": "application/json",
          "x-iw-gateway-assertion": assertion,
          "x-tenant-id": scope.tenantId,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      })
    );
    if (!response.ok)
      return reply(
        {
          error:
            response.status === 403
              ? "platform_operator_required"
              : response.status === 409
                ? "control_revision_conflict"
                : response.status === 404
                  ? "control_target_missing"
                  : "control_console_unavailable",
        },
        [400, 401, 403, 404, 409, 413].includes(response.status) ? response.status : 503
      );
    const value: unknown = await response.json();
    if (command) {
      if (
        !value ||
        typeof value !== "object" ||
        !("accepted" in value) ||
        value.accepted !== true ||
        !("eventId" in value) ||
        typeof value.eventId !== "string" ||
        !/^pce_[a-f0-9-]{36}$/.test(value.eventId) ||
        !("targetId" in value) ||
        typeof value.targetId !== "string" ||
        value.targetId.length > 240
      )
        return reply({ error: "control_response_invalid" }, 503);
      return reply({ accepted: true, eventId: value.eventId, targetId: value.targetId });
    }
    const data = parseControlEvidence(
      value,
      { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
      view
    );
    return data ? reply(data) : reply({ error: "control_response_invalid" }, 503);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof SyntaxError ? "invalid_control_command" : "control_console_unavailable",
      },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
