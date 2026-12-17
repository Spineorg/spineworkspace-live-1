/**
 * Provider Management MCP — Descope provider adapter.
 *
 * Manages Descope outbound apps, connections, and OAuth flows through the
 * Descope management REST API. First provider in the plug-in model.
 *
 * Canonical: SpineWorkspace never exposes Descope SDK types or raw API
 * responses to Hermes. Domain objects (ProviderApp, ProviderConnection)
 * are the boundary.
 */

import type { ProviderAdapter, CreateAppConfig, CreateConnectionConfig } from "../provider-adapter";
import type {
  ProviderApp,
  ProviderConnection,
  OAuthStartResult,
  OAuthCompleteResult,
  ProviderHealth,
} from "../types";
const API_BASE = "https://api.descope.com";

export function createDescopeAdapter(projectId: string, managementKey: string): ProviderAdapter {
  const auth = `Bearer ${projectId}:${managementKey}`;

  async function api(path: string, opts?: { method?: string; body?: unknown }) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: opts?.method ?? "GET",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: opts?.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data as any)?.errorDescription ?? `HTTP ${res.status}`;
      throw new Error(`Descope API error: ${msg}`);
    }
    return data;
  }

  async function listApps(): Promise<ProviderApp[]> {
    const data = (await api("/v1/mgmt/outbound/apps")) as { apps?: any[] };
    return (data.apps ?? []).map(mapApp);
  }

  async function getApp(id: string): Promise<ProviderApp> {
    const apps = await listApps();
    const app = apps.find((a) => a.id === id);
    if (!app) throw new Error(`Descope app not found: ${id}`);
    return app;
  }

  async function createApp(config: CreateAppConfig): Promise<ProviderApp> {
    const descopeCallback = `https://auth.descope.com/oauth/callback/${projectId}`;
    const payload: Record<string, unknown> = {
      name: config.name,
      appType: "oauth",
      authorizationUrl: config.authorizationUrl ?? "",
      tokenUrl: config.tokenUrl ?? "",
      defaultRedirectUrl: config.defaultRedirectUrl ?? descopeCallback,
      callbackDomain: config.callbackDomain ?? "auth.descope.com",
      defaultScopes: config.scopes ?? [],
      useDcr: false,
      accessType: "offline",
      pkce: config.usePkce ?? true,
    };
    if (config.clientId) payload.clientId = config.clientId;
    if (config.description) payload.description = config.description;
    if (config.dcrUrl) {
      payload.useDcr = true;
      payload.dcrUrl = config.dcrUrl;
    }
    if (config.discoveryUrl) payload.discoveryUrl = config.discoveryUrl;

    const data = (await api("/v1/mgmt/outbound/apps", {
      method: "POST",
      body: payload,
    })) as any;
    return mapApp(data);
  }

  async function updateApp(id: string, config: Partial<CreateAppConfig>): Promise<ProviderApp> {
    const payload: Record<string, unknown> = {};
    if (config.name) payload.name = config.name;
    if (config.description !== undefined) payload.description = config.description;
    if (config.authorizationUrl !== undefined) payload.authorizationUrl = config.authorizationUrl;
    if (config.tokenUrl !== undefined) payload.tokenUrl = config.tokenUrl;
    if (config.defaultRedirectUrl !== undefined)
      payload.defaultRedirectUrl = config.defaultRedirectUrl;
    if (config.callbackDomain !== undefined) payload.callbackDomain = config.callbackDomain;
    if (config.scopes) payload.defaultScopes = config.scopes;
    if (config.clientId) payload.clientId = config.clientId;
    if (config.usePkce !== undefined) payload.pkce = config.usePkce;
    if (config.accessType) payload.accessType = config.accessType;
    if (config.dcrUrl) payload.useDcr = true;
    if (config.discoveryUrl) payload.discoveryUrl = config.discoveryUrl;

    const data = (await api(`/v1/mgmt/outbound/apps/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: payload,
    })) as any;
    return mapApp(data);
  }

  async function listConnections(appId?: string): Promise<ProviderConnection[]> {
    // Descope API: connections are nested under an app.
    // If no appId, list all apps and collect their connections.
    if (appId) {
      const data = (await api(
        `/v1/mgmt/outbound/apps/${encodeURIComponent(appId)}/connections`
      )) as any;
      return (Array.isArray(data.connections) ? data.connections : [data]).map((c: any) =>
        mapConnection(c, appId)
      );
    }
    const apps = await listApps();
    const results: ProviderConnection[] = [];
    for (const app of apps) {
      try {
        const data = (await api(
          `/v1/mgmt/outbound/apps/${encodeURIComponent(app.id)}/connections`
        )) as any;
        const conns = Array.isArray(data.connections) ? data.connections : [];
        results.push(...conns.map((c: any) => mapConnection(c, app.id)));
      } catch {
        /* skip apps without connections */
      }
    }
    return results;
  }

  async function getConnection(id: string): Promise<ProviderConnection> {
    // Descope: need to find which app this connection belongs to.
    const apps = await listApps();
    for (const app of apps) {
      try {
        const data = (await api(
          `/v1/mgmt/outbound/apps/${encodeURIComponent(app.id)}/connections/${encodeURIComponent(id)}`
        )) as any;
        if (data && data.id) return mapConnection(data, app.id);
      } catch {
        /* try next app */
      }
    }
    throw new Error(`Descope connection not found: ${id}`);
  }

  async function createConnection(_config: CreateConnectionConfig): Promise<ProviderConnection> {
    // Descope: connections are created by the OAuth consent flow, not a direct API.
    // For CLI management we proxy to the OAuth start.
    throw new Error(
      "Descope connections are created via OAuth consent. Use provider.oauth.start then complete in browser."
    );
  }

  async function deleteConnection(id: string): Promise<void> {
    // Find and delete
    const apps = await listApps();
    for (const app of apps) {
      try {
        await api(
          `/v1/mgmt/outbound/apps/${encodeURIComponent(app.id)}/connections/${encodeURIComponent(id)}`,
          {
            method: "DELETE",
          }
        );
        return;
      } catch {
        /* try next app */
      }
    }
    throw new Error(`Descope connection not found: ${id}`);
  }

  /**
   * Invoke an external API through a Descope outbound connection.
   *
   * Uses the Descope management API to exchange an authorizationRef for
   * temporary credentials and proxies the API call. The caller never
   * sees the raw access token.
   *
   * This is the canonical bridge between IW's connection model and
   * external provider APIs: authorizationRef → Descope token exchange →
   * API call → result.
   */
  async function invokeConnection({
    authorizationRef,
    method,
    path,
    body,
    query,
  }: {
    authorizationRef: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    query?: Record<string, string>;
  }): Promise<{ status: number; headers: Record<string, string>; data: unknown }> {
    // Descope provides an API proxy through outbound connections.
    // The authorizationRef is exchanged for credentials, and Descope
    // proxies the API call so tokens never leave Descope's backend.
    const proxyUrl = new URL(`${API_BASE}/v1/auth/outbound/call`);
    proxyUrl.searchParams.set("authorizationRef", authorizationRef);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        proxyUrl.searchParams.set(k, v);
      }
    }

    const proxyResponse = await fetch(proxyUrl.toString(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${projectId}:${managementKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        method: method.toUpperCase(),
        path,
        body,
      }),
    });

    const data = await proxyResponse.json().catch(() => ({}));
    const headers: Record<string, string> = {};
    proxyResponse.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    return {
      status: proxyResponse.status,
      headers,
      data,
    };
  }

  async function startOAuth(appId: string, redirectUri?: string): Promise<OAuthStartResult> {
    const app = await getApp(appId);
    const authUrl = new URL(app.authorizationUrl ?? `${API_BASE}/v1/oauth2/authorize`);
    authUrl.searchParams.set("client_id", app.clientId ?? "");
    // Use the app's registered defaultRedirectUrl (Descope proxy callback)
    // as the fallback when no explicit redirect_uri is provided.
    authUrl.searchParams.set(
      "redirect_uri",
      redirectUri ??
        app.defaultRedirectUrl ??
        `https://auth.descope.com/oauth/callback/${projectId}`
    );
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", app.scopes.join(" "));
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "consent");

    return {
      status: "human_consent_required",
      authorizationUrl: authUrl.toString(),
      resumeToken: `descope:${appId}`,
      message: `Open the URL in a browser, authorize the ${app.name} app, then use connections.resume with the returned code.`,
    };
  }

  async function completeOAuth(state: string, code: string): Promise<OAuthCompleteResult> {
    // state = `descope:${appId}`
    const appId = state.replace("descope:", "");
    await api(`/v1/mgmt/outbound/apps/${encodeURIComponent(appId)}/connections`, {
      method: "POST",
      body: { code, grantType: "authorization_code" },
    });
    return { status: "completed", connectionId: `descope:${appId}:${Date.now()}` };
  }

  async function oAuthStatus(
    connectionId: string
  ): Promise<{ status: string; connectionId?: string }> {
    try {
      const conn = await getConnection(connectionId);
      return { status: conn.status, connectionId: conn.id };
    } catch {
      return { status: "unknown" };
    }
  }

  async function health(): Promise<ProviderHealth> {
    try {
      await api("/v1/mgmt/project");
      return { provider: "descope", healthy: true };
    } catch (e: any) {
      return { provider: "descope", healthy: false, message: e.message };
    }
  }

  return {
    id: "descope",
    name: "Descope",
    listApps,
    getApp,
    createApp,
    updateApp,
    listConnections,
    getConnection,
    createConnection,
    deleteConnection,
    startOAuth,
    completeOAuth,
    oAuthStatus,
    health,
    invokeConnection,
  };
}

function mapApp(a: any): ProviderApp {
  return {
    id: String(a.id ?? ""),
    name: String(a.name ?? ""),
    description: a.description ?? "",
    provider: "descope",
    clientId: a.clientId ?? "",
    scopes: a.defaultScopes ?? [],
    authorizationUrl: a.authorizationUrl ?? "",
    tokenUrl: a.tokenUrl ?? "",
    defaultRedirectUrl: a.defaultRedirectUrl ?? "",
    callbackDomain: a.callbackDomain ?? "",
    createdAt: a.createdAt ?? new Date().toISOString(),
    updatedAt: a.updatedAt ?? new Date().toISOString(),
  };
}

function mapConnection(c: any, appId: string): ProviderConnection {
  return {
    id: String(c.id ?? ""),
    appId,
    provider: "descope",
    userId: c.userId ?? c.externalUserId ?? "",
    status: normalizeStatus(c.status),
    scopes: c.scopes ?? [],
    createdAt: c.createdAt ?? new Date().toISOString(),
    updatedAt: c.updatedAt ?? new Date().toISOString(),
  };
}

function normalizeStatus(s?: string): ProviderConnection["status"] {
  switch ((s ?? "").toLowerCase()) {
    case "active":
    case "activated":
      return "active";
    case "expired":
      return "expired";
    case "revoked":
      return "revoked";
    case "suspended":
      return "suspended";
    default:
      return "active";
  }
}
