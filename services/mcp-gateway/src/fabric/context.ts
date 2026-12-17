/**
 * spine-fabric-mcp — Context assembly.
 *
 * Context is the primary capability of the Spine fabric: every tool call,
 * agent turn, and connector dispatch should be grounded in an
 * ActiveContextBundle (@spineworkspace/context-contracts).
 *
 * Canonical path: CONTEXT_FETCH service binding →
 *   POST /v1/tenants/:tenantId/context:fetch
 * gated by a signed gateway assertion (context-gateway.v1) that binds
 * method + path + body digest + nonce inside a 60s window.
 *
 * Degraded path (context-fetch unbound or unavailable): fan out to the
 * Neon-backed workbench, continuity, and signals services and return a
 * clearly-marked partial bundle — never fabricate canonical truth.
 */

import type { SpineRequestContext } from "../gateway/request-context";
import {
  signContextGatewayAssertion,
  digestContextRequestBody,
} from "../../../../packages/context-contracts/src/gateway-assertion";

/** Minimal service-binding shape — matches the gateway's env typing. */
export interface ServiceBinding {
  fetch: (req: Request) => Promise<Response>;
}

export interface FabricBindings {
  CONTEXT_FETCH?: ServiceBinding;
  SPINE?: ServiceBinding;
  CONTINUITY?: ServiceBinding;
  SIGNALS?: ServiceBinding;
  CONTEXT_FETCH_ASSERTION_SECRET?: string;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
}

export interface SpineContextArgs {
  entity_id?: string;
  entity_type?: string;
  scopes?: string[];
  relationship_depth?: number;
  projection_id?: string;
  view_id?: string;
}

const ALL_SCOPES = [
  "entity",
  "relationships",
  "knowledge",
  "memory",
  "evidence",
  "capabilities",
  "entity360",
];

/**
 * Assemble the ActiveContextBundle for this principal.
 * Returns the canonical bundle on success; a degraded fan-out bundle
 * otherwise. Callers can rely on `bundle.contextId` and inspect
 * `bundle.degraded === true` for the fallback path.
 */
export async function assembleSpineContext(
  principal: SpineRequestContext,
  args: SpineContextArgs,
  env: FabricBindings
): Promise<Record<string, unknown>> {
  const requestedScopes = (args.scopes?.length ? args.scopes : ALL_SCOPES).filter((s) =>
    ALL_SCOPES.includes(s)
  );

  const entityId = args.entity_id ?? principal.accountId ?? "tenant";
  const body = JSON.stringify({
    projection: {
      projectionId: args.projection_id ?? "spine.workbench",
      ...(args.view_id ? { viewId: args.view_id } : {}),
    },
    selection: {
      entityId,
      ...(args.entity_type ? { entityType: args.entity_type } : {}),
    },
    requestedScopes,
    relationshipDepth: Math.min(Math.max(args.relationship_depth ?? 1, 0), 32),
    returnState: { route: "mcp://spine-fabric" },
  });

  if (env.CONTEXT_FETCH && env.CONTEXT_FETCH_ASSERTION_SECRET) {
    const path = `/v1/tenants/${encodeURIComponent(principal.tenantId)}/context:fetch`;
    const now = Math.floor(Date.now() / 1000);
    const assertion = await signContextGatewayAssertion(env.CONTEXT_FETCH_ASSERTION_SECRET, {
      version: "context-gateway.v1",
      nonce: crypto.randomUUID(),
      issuedAt: now,
      expiresAt: now + 55,
      method: "POST",
      path,
      bodyDigest: await digestContextRequestBody(body),
      tenantId: principal.tenantId,
      principalId: principal.userId,
      sessionId: principal.sessionId ?? principal.requestId,
      ...(principal.orgId ? { workspaceId: principal.orgId } : {}),
      roles: principal.roles,
      permissions: principal.permissions,
    });

    const res = await env.CONTEXT_FETCH.fetch(
      new Request(`https://context-fetch.internal${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-iw-gateway-context": "active-context.v1",
          "x-iw-context-assertion": assertion,
          "x-correlation-id": principal.requestId,
        },
        body,
      })
    );

    if (res.ok) {
      return (await res.json()) as Record<string, unknown>;
    }
    // Fall through to degraded assembly — log for diagnosis.
    console.warn(`[spine-fabric] context:fetch failed ${res.status}; degrading to fan-out bundle`);
  }

  return degradedContext(principal, args, requestedScopes, env);
}

/**
 * Partial context assembled directly from the Neon-backed services.
 * Marked `degraded: true` — consumers must treat this as best-effort
 * context, not the canonical ActiveContextBundle.
 */
async function degradedContext(
  principal: SpineRequestContext,
  args: SpineContextArgs,
  scopes: string[],
  env: FabricBindings
): Promise<Record<string, unknown>> {
  const bundle: Record<string, unknown> = {
    contextId: `degraded:${principal.requestId}`,
    degraded: true,
    tenantId: principal.tenantId,
    principal: {
      principalId: principal.userId,
      sessionId: principal.sessionId ?? principal.requestId,
      roles: principal.roles,
      permissions: principal.permissions,
      ...(principal.orgId ? { workspaceId: principal.orgId } : {}),
    },
    scopesRequested: scopes,
    assembledAt: new Date().toISOString(),
  };

  const internalHeaders: Record<string, string> = {
    "x-tenant-id": principal.tenantId,
    "x-user-id": principal.userId,
    "Content-Type": "application/json",
  };
  if (env.GATEWAY_CONNECTOR_AUTH_SECRET) {
    internalHeaders["cf-worker"] = "spine-mcp-gateway";
    internalHeaders["x-iw-gateway-auth"] = env.GATEWAY_CONNECTOR_AUTH_SECRET;
  }

  const calls: Array<Promise<void>> = [];

  if (env.SPINE) {
    calls.push(
      env.SPINE.fetch(
        new Request("https://spine.internal/api/v1/spine/workbench", {
          headers: internalHeaders,
        })
      )
        .then(async (r) => {
          if (r.ok) bundle.workbench = await r.json();
        })
        .catch(() => {})
    );
  }

  if (env.CONTINUITY && scopes.includes("memory")) {
    const qs = new URLSearchParams({ limit: "20" });
    qs.set("user_id", principal.userId);
    if (args.entity_id) qs.set("entity_id", args.entity_id);
    calls.push(
      env.CONTINUITY.fetch(
        new Request(`https://continuity.internal/v1/continuity/assemble?${qs}`, {
          headers: internalHeaders,
        })
      )
        .then(async (r) => {
          if (r.ok) bundle.continuity = await r.json();
        })
        .catch(() => {})
    );
  }

  if (env.SIGNALS) {
    // Signals uses the same configured service credential as MCP tool dispatch.
    const signalHeaders = new Headers(internalHeaders);
    if (env.GATEWAY_CONNECTOR_AUTH_SECRET) {
      signalHeaders.set("x-service-secret", env.GATEWAY_CONNECTOR_AUTH_SECRET);
    }
    calls.push(
      env.SIGNALS.fetch(
        new Request(
          `https://signals.internal/signals/list?tenant_id=${encodeURIComponent(
            principal.tenantId
          )}&limit=20`,
          { headers: signalHeaders }
        )
      )
        .then(async (r) => {
          if (r.ok) bundle.signals = await r.json();
        })
        .catch(() => {})
    );
  }

  await Promise.all(calls);
  return bundle;
}
