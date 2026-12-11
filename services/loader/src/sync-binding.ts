/**
 * Broker-neutral sync binding — how the loader gets the right to read one
 * connected account for one sync page (founder direction 2026-11-17: provide
 * every credential mode).
 *
 * The connection id prefix names who holds the credential:
 *   nango:{provider}:{tenant}   Nango (frozen broker; existing rows keep syncing)
 *   composio:{intentId}         Composio, per-user managed connections. The
 *                               Connector answers proxy mode (Composio executes
 *                               each request; no token reaches the loader) or
 *                               token mode (a short-lived token for this page).
 *   native:{provider}:{tenant}  Spine's own OAuth app or API key, stored
 *                               encrypted in the connectors token store.
 *
 * Anything else is refused. A refusal (SyncBindingDenied) means the connection
 * needs the person's attention; any other error means the binding could not be
 * checked right now.
 */
import type { ProviderTransport } from "@spineworkspace/connectors";
import { resolveBoundSync, SyncBindingDenied } from "./bound-sync";
import { getValidAccessToken } from "./lib/token-refresh";

export { SyncBindingDenied };

export type SyncCredentialMode = "nango" | "composio-proxy" | "composio-token" | "native";

export interface SyncCredential {
  mode: SyncCredentialMode;
  accessToken: string | null;
  metadata: Record<string, unknown>;
  transport?: ProviderTransport;
  workspaceHydration?: { workspaceId: string; bindingId: string; bindingRevision: string };
}

export interface SyncScope {
  tenantId: string;
  workspaceId: string;
  provider: string;
  connectionId: string;
}

export interface SyncBindingEnv {
  EDGE_DB?: D1Database;
  NANGO_SECRET_KEY?: string;
  NANGO_BASE_URL?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  CONNECTOR_STATUS?: KVNamespace;
  SERVICE_SECRET?: string;
  CONNECTOR?: Fetcher;
}

/** Connector refusals that mean the person must reconnect or the record is not theirs. */
const COMPOSIO_REFUSED = new Set([400, 403, 409]);

async function composioBinding(env: SyncBindingEnv, scope: SyncScope): Promise<SyncCredential> {
  const connector = env.CONNECTOR;
  const secret = env.SERVICE_SECRET?.trim();
  if (!connector || !secret) throw new Error("sync_binding_unavailable");
  const call = (path: "binding" | "proxy", body: unknown) =>
    connector.fetch(
      new Request(`https://connector/internal/composio/sync/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-service-secret": secret },
        body: JSON.stringify(body),
      })
    );
  const scopeBody = {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    connectionId: scope.connectionId,
    provider: scope.provider,
  };

  const response = await call("binding", scopeBody);
  if (COMPOSIO_REFUSED.has(response.status)) {
    const reply = (await response.json().catch(() => ({}))) as { error?: string };
    throw new SyncBindingDenied(reply.error || "sync_binding_denied");
  }
  if (!response.ok) throw new Error("sync_binding_unavailable");
  const reply = (await response.json()) as {
    mode?: string;
    metadata?: Record<string, unknown>;
    accessToken?: string;
  };
  const metadata = reply.metadata && typeof reply.metadata === "object" ? reply.metadata : {};

  if (reply.mode === "token") {
    if (typeof reply.accessToken !== "string" || !reply.accessToken)
      throw new SyncBindingDenied("token_unavailable");
    return { mode: "composio-token", accessToken: reply.accessToken, metadata };
  }
  if (reply.mode !== "proxy") throw new Error("sync_binding_unavailable");

  const transport: ProviderTransport = async (request) => {
    const answer = await call("proxy", { ...scopeBody, request });
    if (!answer.ok) throw new Error(`broker_proxy_${answer.status}`);
    const body = (await answer.json()) as {
      status: number;
      data: unknown;
      headers?: Record<string, string>;
    };
    return { status: body.status, data: body.data, headers: body.headers ?? {} };
  };
  return { mode: "composio-proxy", accessToken: null, metadata, transport };
}

async function nativeBinding(env: SyncBindingEnv, scope: SyncScope): Promise<SyncCredential> {
  if (scope.connectionId !== `native:${scope.provider}:${scope.tenantId}`)
    throw new SyncBindingDenied("sync_binding_denied");
  if (!env.EDGE_DB || !env.TOKEN_ENCRYPTION_KEY) throw new Error("sync_binding_unavailable");
  const row = await env.EDGE_DB.prepare(
    `SELECT metadata FROM connectors WHERE tenant_id = ? AND provider = ? AND status = 'connected' LIMIT 1`
  )
    .bind(scope.tenantId, scope.provider)
    .first<{ metadata?: unknown }>();
  if (!row) throw new SyncBindingDenied("sync_binding_denied");
  let metadata: Record<string, unknown> = {};
  if (typeof row.metadata === "string") {
    try {
      metadata = JSON.parse(row.metadata) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  } else if (row.metadata && typeof row.metadata === "object") {
    metadata = row.metadata as Record<string, unknown>;
  }
  const accessToken = await getValidAccessToken(
    {
      EDGE_DB: env.EDGE_DB,
      TOKEN_ENCRYPTION_KEY: env.TOKEN_ENCRYPTION_KEY,
      CONNECTOR_STATUS: env.CONNECTOR_STATUS,
    },
    scope.tenantId,
    scope.provider
  );
  return { mode: "native", accessToken, metadata };
}

/** Resolve the credential mode and material for one sync page. */
export async function resolveSyncBinding(
  env: SyncBindingEnv,
  scope: SyncScope
): Promise<SyncCredential> {
  if (!scope.workspaceId) throw new SyncBindingDenied("sync_binding_denied");
  if (scope.connectionId.startsWith("nango:")) {
    const bound = await resolveBoundSync(env, scope);
    return { mode: "nango", ...bound };
  }
  if (scope.connectionId.startsWith("composio:")) return composioBinding(env, scope);
  if (scope.connectionId.startsWith("native:")) return nativeBinding(env, scope);
  throw new SyncBindingDenied("sync_binding_denied");
}
