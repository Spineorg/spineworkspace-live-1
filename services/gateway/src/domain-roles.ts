import {
  DomainRoleCommandSchema,
  parseDomainRoleAck,
  parseDomainRoles,
  readMcpCommand,
} from "@spineworkspace/contracts";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
export async function handleDomainRolesGateway(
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
    match = /^\/api\/v1\/access\/domain-roles(?:\/((?:[\w:-]|%3[Aa]){1,240}))?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "route_not_found" }, 404);
  // Only the colon escape used by canonical membership IDs is accepted.
  // Decode once after validating the segment; never forward raw URL syntax.
  const memberId = match[1] ? decodeURIComponent(match[1]) : undefined;
  const mutating = request.method === "PUT";
  if (request.method !== "GET" && !(mutating && memberId))
    return reply({ error: "method_not_allowed" }, 405);
  if (!deps.tenants || !deps.assertionSecret)
    return reply({ error: "domain_roles_unavailable" }, 503);
  try {
    let body = "";
    let command: import("@spineworkspace/contracts").DomainRoleCommand | undefined;
    if (mutating) {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      let value: unknown;
      try {
        value = await readMcpCommand(request);
      } catch {
        return reply({ error: "invalid_domain_role" }, 400);
      }
      const parsed = DomainRoleCommandSchema.safeParse(value);
      if (!parsed.success) return reply({ error: "invalid_domain_role" }, 400);
      command = parsed.data;
      body = JSON.stringify(command);
    }
    const path = `/internal/domain-roles${memberId ? `/${encodeURIComponent(memberId)}` : ""}`,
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
        { error: response.status === 409 ? "domain_role_changed" : "domain_roles_unavailable" },
        [400, 401, 403, 404, 409, 413].includes(response.status) ? response.status : 503
      );
    const expected = {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
      },
      value: unknown = await response.json();
    if (mutating) {
      const ack = command && memberId && parseDomainRoleAck(value, expected, memberId, command);
      return ack ? reply(ack) : reply({ error: "domain_roles_invalid_response" }, 503);
    }
    const evidence = parseDomainRoles(value, expected, memberId);
    return evidence ? reply(evidence) : reply({ error: "domain_roles_invalid_response" }, 503);
  } catch {
    return reply({ error: "domain_roles_unavailable" }, 503);
  }
}
