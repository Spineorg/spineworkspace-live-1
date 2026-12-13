// Gateway Context Fetch — System path (Platform owns).
// Gateway validates One Auth session → TrustedContextIdentity → forwards to context-fetch service.
// This is the boundary between System path (identity/authority) and User path (context assembly).
// Workbench selects entity → Gateway resolves identity → context-fetch assembles ActiveContextBundle.
// Twin/Agent OODA then reasons over the bundle → proposes → governed capability → receipt → Spine updated.

import {
  digestContextRequestBody,
  EFFECTIVE_CONFIG_AUTHORITY_HEADER,
  EFFECTIVE_CONFIG_SHA_HEADER,
  resolveConfigPin,
  signContextGatewayAssertion,
  type ContextConfigPin,
  type ContextGatewayAssertionClaim,
  type ContextScope,
} from "@spineworkspace/context-contracts";
import { withDomainEvidenceBoundary } from "./domain-evidence-boundary";

export interface OneAccessContext {
  tenantId: string;
  principalId: string;
  sessionId: string;
  workspaceId?: string;
  roles: string[];
  permissions: string[];
}

const OWNER_PERMISSIONS = [
  "context:read",
  "knowledge:read",
  "memory:read",
  "evidence:read",
  "capability:read",
  "entity360:degraded:read",
  "platform:read",
] as const;

const DIRECT_ACCESS_KEYS = new Set([
  "store",
  "storage",
  "database",
  "db",
  "sql",
  "cache",
  "vector",
  "vectorStore",
  "provider",
  "providerToken",
  "credentials",
]);

const IDENTITY_KEYS = new Set([
  "principal",
  "principalId",
  "roles",
  "role",
  "permissions",
  "sessionId",
]);
const FORWARD_KEYS = [
  "tenantId",
  "projection",
  "selection",
  "requestedScopes",
  "relationshipDepth",
  "returnState",
  "purpose",
  "workId",
  "intendedCapability",
  "temporalScope",
] as const;

const SCOPE_PERMISSION: Partial<Record<ContextScope, string>> = {
  knowledge: "knowledge:read",
  memory: "memory:read",
  evidence: "evidence:read",
  capabilities: "capability:read",
  ai_output: "evidence:read",
};

export function deriveContextPermissions(role: string): string[] {
  return ["owner", "admin"].includes(role.toLowerCase())
    ? [...OWNER_PERMISSIONS]
    : ["context:read"];
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function containsDirectAccess(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsDirectAccess);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(
    ([key, child]) => DIRECT_ACCESS_KEYS.has(key) || containsDirectAccess(child)
  );
}

function sanitizeBrowserRequest(
  input: Record<string, unknown>,
  oneAccess: OneAccessContext
): { body?: Record<string, unknown>; response?: Response } {
  if (containsDirectAccess(input)) {
    return { response: json({ error: "DIRECT_STORE_ACCESS_REJECTED" }, 400) };
  }
  if (typeof input.tenantId === "string" && input.tenantId !== oneAccess.tenantId) {
    return { response: json({ error: "TENANT_MISMATCH" }, 403) };
  }

  const requestedScopes = input.requestedScopes;
  if (
    !Array.isArray(requestedScopes) ||
    requestedScopes.some((scope) => typeof scope !== "string")
  ) {
    return { response: json({ error: "INVALID_REQUEST" }, 400) };
  }
  const permissions = new Set(oneAccess.permissions);
  const unauthorizedScope = (requestedScopes as ContextScope[]).find((scope) => {
    const required = SCOPE_PERMISSION[scope];
    return required ? !permissions.has(required) : !permissions.has("context:read");
  });
  if (unauthorizedScope) {
    return {
      response: json({ error: "CONTEXT_SCOPE_FORBIDDEN", scope: unauthorizedScope }, 403),
    };
  }

  const sanitized: Record<string, unknown> = {};
  for (const key of FORWARD_KEYS) {
    if (key in input) sanitized[key] = input[key];
  }
  sanitized.tenantId = oneAccess.tenantId;
  for (const key of IDENTITY_KEYS) delete sanitized[key];
  return { body: sanitized };
}

/**
 * The one browser-to-context boundary. It accepts only bounded selection and
 * projection input, then injects identity and authority from One Access.
 */
export function contextConfigPinFromEnv(env: {
  EFFECTIVE_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_AUTHORITY?: string;
}): ContextConfigPin {
  return resolveConfigPin(env.EFFECTIVE_CONFIG_SHA, env.EFFECTIVE_CONFIG_AUTHORITY);
}

export async function routeContextFetchRequest(
  request: Request,
  binding: Fetcher | undefined,
  oneAccess: OneAccessContext,
  gatewayAssertion: string | undefined,
  configPin?: ContextConfigPin | null,
  authorityDb?: D1Database
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  }
  if (!binding) {
    return json({ error: "CONTEXT_FETCH_UNAVAILABLE" }, 503);
  }
  if (!gatewayAssertion) {
    return json({ error: "CONTEXT_FETCH_AUTH_UNAVAILABLE" }, 503);
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ error: "INVALID_REQUEST" }, 400);
  }
  if (!isRecord(input)) return json({ error: "INVALID_REQUEST" }, 400);

  const sanitized = sanitizeBrowserRequest(input, oneAccess);
  if (sanitized.response) return sanitized.response;

  const headers = new Headers({
    "content-type": "application/json",
    "x-iw-gateway-context": "active-context.v1",
  });
  const correlationId = request.headers.get("x-correlation-id");
  if (correlationId) headers.set("x-correlation-id", correlationId);

  const url = new URL(request.url);
  url.pathname = `/v1/tenants/${encodeURIComponent(oneAccess.tenantId)}/context:fetch`;
  const forwardedBody = JSON.stringify(sanitized.body);
  const issuedAt = Math.floor(Date.now() / 1000);
  const claim: ContextGatewayAssertionClaim = {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt,
    expiresAt: issuedAt + 30,
    method: "POST",
    path: url.pathname,
    bodyDigest: await digestContextRequestBody(forwardedBody),
    tenantId: oneAccess.tenantId,
    principalId: oneAccess.principalId,
    sessionId: oneAccess.sessionId,
    ...(oneAccess.workspaceId ? { workspaceId: oneAccess.workspaceId } : {}),
    roles: [...oneAccess.roles],
    permissions: [...oneAccess.permissions],
  };
  headers.set("x-iw-context-assertion", await signContextGatewayAssertion(gatewayAssertion, claim));
  if (configPin?.configSha) {
    headers.set(EFFECTIVE_CONFIG_SHA_HEADER, configPin.configSha);
    headers.set(EFFECTIVE_CONFIG_AUTHORITY_HEADER, configPin.configAuthority);
  }
  return withDomainEvidenceBoundary(authorityDb, oneAccess, request, () =>
    binding.fetch(
      new Request(url.toString(), {
        method: "POST",
        headers,
        body: forwardedBody,
      })
    )
  );
}

/**
 * Browser-facing assembly-trace read. Gateway injects One Access tenant;
 * the worker never trusts a browser tenant claim.
 */
export async function routeContextTracesRequest(
  request: Request,
  binding: Fetcher | undefined,
  oneAccess: OneAccessContext,
  gatewayAssertion: string | undefined
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  }
  if (!binding) {
    return json({ error: "CONTEXT_FETCH_UNAVAILABLE" }, 503);
  }
  if (!gatewayAssertion) {
    return json({ error: "CONTEXT_FETCH_AUTH_UNAVAILABLE" }, 503);
  }
  if (!oneAccess.permissions.includes("platform:read")) {
    return json({ error: "PLATFORM_READ_REQUIRED" }, 403);
  }

  let input: unknown = {};
  try {
    const raw = await request.text();
    if (raw.trim()) input = JSON.parse(raw) as unknown;
  } catch {
    return json({ error: "INVALID_REQUEST" }, 400);
  }
  if (!isRecord(input)) return json({ error: "INVALID_REQUEST" }, 400);
  if (containsDirectAccess(input)) {
    return json({ error: "DIRECT_STORE_ACCESS_REJECTED" }, 400);
  }
  if (typeof input.tenantId === "string" && input.tenantId !== oneAccess.tenantId) {
    return json({ error: "TENANT_MISMATCH" }, 403);
  }

  const forwardedBody = "{}";
  const path = `/v1/tenants/${encodeURIComponent(oneAccess.tenantId)}/context:traces`;
  const issuedAt = Math.floor(Date.now() / 1000);
  const claim: ContextGatewayAssertionClaim = {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt,
    expiresAt: issuedAt + 30,
    method: "POST",
    path,
    bodyDigest: await digestContextRequestBody(forwardedBody),
    tenantId: oneAccess.tenantId,
    principalId: oneAccess.principalId,
    sessionId: oneAccess.sessionId,
    ...(oneAccess.workspaceId ? { workspaceId: oneAccess.workspaceId } : {}),
    roles: [...oneAccess.roles],
    permissions: [...oneAccess.permissions],
  };
  return binding.fetch(
    new Request(`https://context-fetch.internal${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-iw-gateway-context": "active-context.v1",
        "x-iw-context-assertion": await signContextGatewayAssertion(gatewayAssertion, claim),
      },
      body: forwardedBody,
    })
  );
}
