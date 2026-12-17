/**
 * Nango API Client for Cloudflare Workers
 *
 * Talks to Nango Cloud (or self-hosted) to manage external OAuth connections
 * and trigger integration logic. The gateway uses this as the sole escape hatch
 * into third-party APIs — Workers handle control, Nango handles integration.
 *
 * @see https://docs.nango.dev/reference/api
 */

const NANGO_BASE_URL = "https://api.nango.dev";

export interface NangoConfig {
  secretKey: string;
  baseUrl?: string;
}

export interface NangoConnection {
  id: number;
  connection_id: string;
  provider_config_key: string;
  provider: string;
  created_at: string;
  updated_at: string;
  credentials_iv?: string;
  credentials_tag?: string;
  metadata?: Record<string, any>;
}

export interface NangoConnectionCredentials {
  type: string;
  access_token?: string;
  refresh_token?: string;
  expires_at?: string;
  raw: Record<string, any>;
}

export interface NangoAuthorizationUrl {
  url: string;
}

export interface NangoTriggerResult {
  success: boolean;
  [key: string]: any;
}

export class NangoClient {
  private secretKey: string;
  private baseUrl: string;

  constructor(config: NangoConfig) {
    this.secretKey = config.secretKey;
    this.baseUrl = (config.baseUrl || NANGO_BASE_URL).replace(/\/$/, "");
  }

  private async request<T>(
    method: string,
    path: string,
    body?: any,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    };

    const init: RequestInit = { method, headers };
    if (body && method !== "GET") {
      init.body = JSON.stringify(body);
    }

    const res = await fetch(`${this.baseUrl}${path}`, init);

    if (!res.ok) {
      const text = await res.text();
      throw new NangoError(res.status, text, path);
    }

    if (res.status === 204) return {} as T;
    return res.json() as Promise<T>;
  }

  // ── Connection Management ──

  /**
   * List all connections, optionally filtered by connection_id (our tenant-scoped ID).
   */
  async listConnections(connectionId?: string): Promise<{ connections: NangoConnection[] }> {
    const qs = connectionId ? `?connectionId=${encodeURIComponent(connectionId)}` : "";
    return this.request("GET", `/connections${qs}`);
  }

  /**
   * Get a specific connection by connectionId + providerConfigKey.
   * Returns credentials if force_refresh is false (default).
   */
  async getConnection(
    connectionId: string,
    providerConfigKey: string,
    forceRefresh = false
  ): Promise<NangoConnection & { credentials: NangoConnectionCredentials }> {
    const qs = forceRefresh ? "?force_refresh=true" : "";
    return this.request("GET", `/connection/${encodeURIComponent(connectionId)}${qs}`, undefined, {
      "Provider-Config-Key": providerConfigKey,
    });
  }

  /**
   * Delete a connection.
   */
  async deleteConnection(connectionId: string, providerConfigKey: string): Promise<void> {
    await this.request("DELETE", `/connection/${encodeURIComponent(connectionId)}`, undefined, {
      "Provider-Config-Key": providerConfigKey,
    });
  }

  /**
   * Set connection metadata (merge).
   */
  async setMetadata(
    connectionId: string,
    providerConfigKey: string,
    metadata: Record<string, any>
  ): Promise<void> {
    await this.request(
      "POST",
      `/connection/${encodeURIComponent(connectionId)}/metadata`,
      metadata,
      { "Provider-Config-Key": providerConfigKey }
    );
  }

  // ── Auth Flow ──

  /**
   * Get the authorization URL for a new OAuth connection.
   * The frontend redirects the user here to start the OAuth dance.
   */
  getAuthorizationUrl(
    providerConfigKey: string,
    connectionId: string,
    extraParams?: Record<string, string>
  ): string {
    const params = new URLSearchParams({
      provider_config_key: providerConfigKey,
      connection_id: connectionId,
      ...extraParams,
    });
    return `${this.baseUrl}/oauth/connect?${params.toString()}`;
  }

  // ── Syncs ──

  /**
   * Trigger a sync for a connection.
   */
  async triggerSync(
    providerConfigKey: string,
    connectionId: string,
    syncs?: string[]
  ): Promise<NangoTriggerResult> {
    return this.request("POST", "/sync/trigger", {
      provider_config_key: providerConfigKey,
      connection_id: connectionId,
      syncs,
    });
  }

  /**
   * Get sync status for a connection.
   */
  async getSyncStatus(
    providerConfigKey: string,
    connectionId: string,
    syncs?: string[]
  ): Promise<any> {
    return this.request("POST", "/sync/status", {
      provider_config_key: providerConfigKey,
      connection_id: connectionId,
      syncs,
    });
  }

  // ── Actions (Nango Functions) ──

  /**
   * Trigger a Nango Action (server-side function) for a connection.
   */
  async triggerAction<T = any>(
    providerConfigKey: string,
    connectionId: string,
    actionName: string,
    input?: Record<string, any>
  ): Promise<T> {
    return this.request("POST", `/action/trigger`, {
      provider_config_key: providerConfigKey,
      connection_id: connectionId,
      action_name: actionName,
      input,
    });
  }

  // ── Proxy (passthrough API requests) ──

  /**
   * Make an API request through Nango's proxy, using the stored credentials.
   */
  async proxy<T = any>(
    method: string,
    providerConfigKey: string,
    connectionId: string,
    endpoint: string,
    data?: any
  ): Promise<T> {
    return this.request(method, `/proxy${endpoint}`, data, {
      "Provider-Config-Key": providerConfigKey,
      "Connection-Id": connectionId,
    });
  }
}

export class NangoError extends Error {
  status: number;
  path: string;

  constructor(status: number, body: string, path: string) {
    super(`Nango API error ${status} on ${path}: ${body}`);
    this.name = "NangoError";
    this.status = status;
    this.path = path;
  }
}

// ── Factory ──

export function createNangoClient(secretKey: string, baseUrl?: string): NangoClient {
  return new NangoClient({ secretKey, baseUrl });
}

/**
 * Build the tenant-scoped Nango connection ID.
 * Convention: {tenantId}:{provider}
 */
export function nangoConnectionId(tenantId: string, provider: string): string {
  return `${tenantId}:${provider}`;
}
