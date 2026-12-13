import {
  digestContextRequestBody,
  signContextGatewayAssertion,
  type ContextGatewayAssertionClaim,
  type ContextInvalidationEvent,
  type ContextInvalidationResult,
} from "@spineworkspace/context-contracts";

import type { OneAccessContext } from "./context-fetch";

async function resolveSecretString(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { get?: unknown }).get === "function") {
    return (raw as { get(): Promise<string> }).get();
  }
  return "";
}

export function approvalContextInvalidationEvent(input: {
  tenantId: string;
  workspaceId?: string;
  workId?: string;
  entityId?: string;
}): ContextInvalidationEvent {
  return {
    tenantId: input.tenantId,
    cause: "approval",
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.workId ? { workId: input.workId } : {}),
    ...(input.entityId ? { entityId: input.entityId } : {}),
  };
}

/**
 * Internal hop only. The browser never receives a context:invalidate surface.
 * Missing binding is a no-op so an unbound local gateway cannot fail an already
 * executed approval; producers must still attempt the hop when the binding exists.
 */
export async function hopContextInvalidation(
  env: {
    CONTEXT_FETCH?: Fetcher;
    CONTEXT_FETCH_ASSERTION_SECRET?: string | { get(): Promise<string> };
  },
  oneAccess: OneAccessContext,
  event: ContextInvalidationEvent
): Promise<ContextInvalidationResult | { skipped: string }> {
  if (!env.CONTEXT_FETCH) return { skipped: "CONTEXT_FETCH_UNAVAILABLE" };
  const assertionSecret = await resolveSecretString(env.CONTEXT_FETCH_ASSERTION_SECRET);
  if (!assertionSecret) return { skipped: "CONTEXT_FETCH_AUTH_UNAVAILABLE" };

  const payload: ContextInvalidationEvent = { ...event, tenantId: oneAccess.tenantId };
  const body = JSON.stringify(payload);
  const path = `/v1/tenants/${encodeURIComponent(oneAccess.tenantId)}/context:invalidate`;
  const issuedAt = Math.floor(Date.now() / 1000);
  const claim: ContextGatewayAssertionClaim = {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt,
    expiresAt: issuedAt + 30,
    method: "POST",
    path,
    bodyDigest: await digestContextRequestBody(body),
    tenantId: oneAccess.tenantId,
    principalId: oneAccess.principalId,
    sessionId: oneAccess.sessionId,
    ...(oneAccess.workspaceId ? { workspaceId: oneAccess.workspaceId } : {}),
    roles: [...oneAccess.roles],
    permissions: [...oneAccess.permissions],
  };
  const response = await env.CONTEXT_FETCH.fetch(
    new Request(`https://context-fetch.internal${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-iw-gateway-context": "active-context.v1",
        "x-iw-context-assertion": await signContextGatewayAssertion(assertionSecret, claim),
      },
      body,
    })
  );
  if (!response.ok) return { skipped: `CONTEXT_INVALIDATE_${response.status}` };
  return (await response.json()) as ContextInvalidationResult;
}
