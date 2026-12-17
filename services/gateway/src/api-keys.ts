import {
  ApiKeyIssueSchema,
  ApiKeyRevokeSchema,
  ApiKeyIssueResultSchema,
  ApiKeyReadSchema,
  parseApiKeyInventory,
  sameApiKeyScope,
  readMcpCommand,
} from "@spineworkspace/contracts";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

export interface ApiKeyGatewayDeps {
  tenants?: { fetch(request: Request): Promise<Response> };
  assertionSecret?: string;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store", vary: "Authorization" },
  });
const ownerFailure = (status: number) =>
  reply(
    {
      error:
        status === 409
          ? "key_changed"
          : status === 403
            ? "key_forbidden"
            : status === 401
              ? "key_rejected"
              : "api_keys_unavailable",
    },
    [400, 401, 403, 404, 409, 413, 415].includes(status) ? status : 503
  );

export async function handleApiKeysGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: ApiKeyGatewayDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "key_management_forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_changed" }, 409);
  const url = new URL(request.url),
    match = /^\/api\/v1\/keys(?:\/(key_[a-f0-9]{64}))?$/.exec(url.pathname),
    method = request.method;
  if (!match || url.search) return reply({ error: "not_found" }, 404);
  const id = match[1];
  if (!(method === "GET" || (method === "POST" && !id) || (method === "DELETE" && id)))
    return reply({ error: "method_not_allowed" }, 405);
  if (!deps.tenants || !deps.assertionSecret) return reply({ error: "api_keys_unavailable" }, 503);
  try {
    let body = "";
    if (method !== "GET") {
      if (
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      )
        return reply({ error: "json_required" }, 415);
      let input: unknown;
      try {
        input = await readMcpCommand(request);
      } catch {
        return reply({ error: "invalid_key_command" }, 400);
      }
      const parsed = (method === "POST" ? ApiKeyIssueSchema : ApiKeyRevokeSchema).safeParse(input);
      if (!parsed.success) return reply({ error: "invalid_key_command" }, 400);
      body = JSON.stringify(parsed.data);
    }
    const path = `/internal/api-keys${id ? `/${id}` : ""}`,
      now = Math.floor(Date.now() / 1000);
    const assertion = await signContextGatewayAssertion(deps.assertionSecret, {
      version: "context-gateway.v1",
      nonce: crypto.randomUUID(),
      issuedAt: now,
      expiresAt: now + 30,
      method,
      path,
      bodyDigest: await digestContextRequestBody(body),
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
      sessionId: `verified-product:${crypto.randomUUID()}`,
      roles: [scope.membershipRole],
      permissions: ["api-keys:manage"],
    });
    const response = await deps.tenants.fetch(
      new Request(`https://tenants${path}`, {
        method,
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
    if (!response.ok) return ownerFailure(response.status);
    const expected = {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
      },
      value: unknown = await response.json();
    if (method === "POST") {
      const parsed = ApiKeyIssueResultSchema.safeParse(value);
      if (
        !parsed.success ||
        !sameApiKeyScope(parsed.data.scope, expected) ||
        parsed.data.replayed === Boolean(parsed.data.secret)
      )
        return reply({ error: "api_keys_invalid_response" }, 503);
      return reply(parsed.data, parsed.data.replayed ? 200 : 201);
    }
    const inventory = parseApiKeyInventory(value, expected);
    if (
      !inventory ||
      (id && (inventory.records.length !== 1 || inventory.records[0].id !== id)) ||
      (method === "DELETE" && inventory.records[0]?.status !== "revoked")
    )
      return reply({ error: "api_keys_invalid_response" }, 503);
    return reply(inventory);
  } catch {
    return reply({ error: "api_keys_unavailable" }, 503);
  }
}

/** Mount before session resolution for spk_ tokens and exact key-access paths.
 * All other routes are denied: a key cannot mint a session or dispatch arbitrary APIs. */
export async function handleApiKeyAccessGateway(
  request: Request,
  deps: ApiKeyGatewayDeps
): Promise<Response> {
  const url = new URL(request.url),
    match = /^\/api\/v1\/key-access\/(workspace|activation)$/.exec(url.pathname);
  if (!match || url.search || request.method !== "GET")
    return reply({ error: "key_operation_forbidden" }, 403);
  const authorization = request.headers.get("authorization") ?? "",
    tenant = request.headers.get("x-tenant-id"),
    workspace = request.headers.get("x-expected-workspace-id");
  const token = /^Bearer (spk_[a-f0-9]{64}\.[a-f0-9]{64})$/.exec(authorization)?.[1];
  if (!token || !tenant || !workspace) return reply({ error: "key_rejected" }, 401);
  if (!deps.tenants) return reply({ error: "api_keys_unavailable" }, 503);
  try {
    const response = await deps.tenants.fetch(
      new Request(`https://tenants/internal/key-access/${match[1]}`, {
        headers: { authorization, "x-tenant-id": tenant, "x-expected-workspace-id": workspace },
        redirect: "manual",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      })
    );
    if (!response.ok) return ownerFailure(response.status);
    const parsed = ApiKeyReadSchema.safeParse(await response.json());
    if (
      !parsed.success ||
      parsed.data.scope.tenantId !== tenant ||
      parsed.data.scope.workspaceId !== workspace ||
      parsed.data.keyId !== `key_${token.slice(4, 68)}` ||
      parsed.data.operation !== `${match[1]}:read`
    )
      return reply({ error: "api_keys_invalid_response" }, 503);
    return reply(parsed.data);
  } catch {
    return reply({ error: "api_keys_unavailable" }, 503);
  }
}
