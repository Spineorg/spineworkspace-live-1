import {
  AccessGrantRevokeSchema,
  parseAccessGrantRevokeAck,
  parseAccessGrants,
  readMcpCommand,
} from "@spineworkspace/contracts";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
export async function handleAccessGrantsGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: {
    tenants?: { fetch(request: Request): Promise<Response> };
    assertionSecret?: string;
  }
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  if (
    !["owner", "admin", "member", "manager", "analyst", "operator"].includes(
      scope.membershipRole.toLowerCase()
    )
  )
    return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_changed" }, 409);
  const url = new URL(request.url),
    match = /^\/api\/v1\/access\/grants(?:\/([\w-]{1,240})(\/revoke)?)?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== (match[2] ? "POST" : "GET"))
    return reply({ error: "method_not_allowed" }, 405);
  if (!deps.tenants || !deps.assertionSecret)
    return reply({ error: "access_grants_unavailable" }, 503);
  try {
    let body = "";
    if (match[2]) {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      let value: unknown;
      try {
        value = await readMcpCommand(request);
      } catch {
        return reply({ error: "invalid_revoke" }, 400);
      }
      const parsed = AccessGrantRevokeSchema.safeParse(value);
      if (!parsed.success) return reply({ error: "invalid_revoke" }, 400);
      body = JSON.stringify(parsed.data);
    }
    const path = `/internal/access-grants${match[1] ? `/${match[1]}` : ""}${match[2] || ""}`,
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
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      })
    );
    if (!response.ok)
      return reply(
        { error: response.status === 409 ? "grant_changed" : "access_grants_unavailable" },
        [400, 401, 403, 404, 409, 413].includes(response.status) ? response.status : 503
      );
    const expected = {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
      },
      value: unknown = await response.json();
    if (match[2]) {
      const ack = parseAccessGrantRevokeAck(value, expected, match[1]);
      return ack ? reply(ack) : reply({ error: "access_grants_invalid_response" }, 503);
    }
    const evidence = parseAccessGrants(value, expected);
    return evidence &&
      (!match[1] || (evidence.records.length === 1 && evidence.records[0].id === match[1]))
      ? reply(evidence)
      : reply({ error: "access_grants_invalid_response" }, 503);
  } catch {
    return reply({ error: "access_grants_unavailable" }, 503);
  }
}
