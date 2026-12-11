/**
 * Descope MCP Adapter — server-side client boundary.
 *
 * Translates between SpineWorkspace authorization references and Descope
 * outbound connection state. Uses environment bindings only; never hardcodes
 * credentials. Descope SDK types stay adapter-local (we call the management
 * HTTP API directly to avoid leaking SDK shapes across the boundary).
 *
 * Canonical law: SpineWorkspace stores the reference. Descope owns
 * authorization state. No tokens are materialized into SpineWorkspace state.
 */

import type {
  AuthorizationResolutionRequest,
  ResolvedAuthorizationContext,
  ConnectionHealth,
  ConnectionLifecycle,
} from "./descope-types";
import { DescopeAdapterError, DescopeAdapterErrors } from "./descope-errors";

export interface DescopeClientConfig {
  projectId: string;
  /** Management key — bound from Secret Store as DESCOPE_MANAGEMENT_KEY. */
  managementKey: string;
}

const DESCOPE_API_BASE = "https://api.descope.com";

/**
 * Parse an SpineWorkspace authorizationRef into its components.
 *
 * Canonical shape: `descope:<provider>:<integration>`
 * Example:          `descope:github:integration`
 */
export function parseAuthorizationRef(authorizationRef: string): {
  authority: string;
  provider: string;
  integration: string;
} {
  const parts = authorizationRef.split(":");
  if (parts.length < 2 || parts[0] !== "descope") {
    throw DescopeAdapterErrors.UNKNOWN_CONNECTION(authorizationRef);
  }
  const [, provider, integration = "integration"] = parts;
  return { authority: "descope", provider, integration };
}

export class DescopeClient {
  private readonly config: DescopeClientConfig;

  constructor(config: DescopeClientConfig) {
    this.config = config;
  }

  /** Public project id (safe to read; never the management key). */
  get projectId(): string {
    return this.config.projectId;
  }

  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config.managementKey}`,
      "Content-Type": "application/json",
    };
  }

  /**
   * Resolve an authorizationRef to a Descope-managed outbound connection.
   *
   * In production this calls the Descope management API to read the outbound
   * app + connection state. The management key never leaves this adapter.
   */
  async resolveConnection(
    req: AuthorizationResolutionRequest
  ): Promise<ResolvedAuthorizationContext> {
    if (!req.authorizationRef) {
      throw DescopeAdapterErrors.MISSING_AUTHORIZATION_REF();
    }

    const { provider } = parseAuthorizationRef(req.authorizationRef);
    const { outboundAppId, externalConnectionId } = req;

    if (!outboundAppId) {
      throw new Error("outboundAppId is required — use authoritative Descope resource ID");
    }
    if (!externalConnectionId) {
      throw new Error("externalConnectionId is required — use authoritative Descope connection ID");
    }

    let lifecycle: ConnectionLifecycle;
    try {
      const resolved = await this.fetchOutboundConnection(outboundAppId, externalConnectionId);
      lifecycle = resolved.lifecycle;
    } catch (err) {
      if (err instanceof DescopeAdapterError) throw err;
      throw DescopeAdapterErrors.DESCOPE_UNREACHABLE(String(err));
    }

    if (lifecycle !== "activated") {
      throw DescopeAdapterErrors.INACTIVE_CONNECTION(lifecycle);
    }

    return {
      tenantId: req.tenantId,
      organizationId: req.organizationId,
      connectorId: req.connectorId,
      connectionId: req.connectionId,
      authorizationRef: req.authorizationRef,
      outboundAppId, // authoritative Descope app ID (not derived)
      descopeConnectionId: externalConnectionId, // authoritative Descope connection ID
      provider,
      lifecycle,
      resolvedAt: new Date().toISOString(),
    };
  }

  async checkHealth(connectionId: string): Promise<ConnectionHealth> {
    // In production this reads the Descope connection status. Degraded
    // connectivity to Descope surfaces as a non-healthy but retryable state.
    try {
      const status = await this.fetchConnectionStatus(connectionId);
      return {
        connectionId,
        lifecycle: status.lifecycle,
        healthy: status.lifecycle === "activated",
        checkedAt: new Date().toISOString(),
      };
    } catch {
      return {
        connectionId,
        lifecycle: "suspended",
        healthy: false,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Read the Descope outbound connection for the given authoritative
   * outbound-app and connection IDs. No derivation from provider name.
   */
  private async fetchOutboundConnection(
    outboundAppId: string,
    externalConnectionId: string
  ): Promise<{ lifecycle: ConnectionLifecycle }> {
    const url = `${DESCOPE_API_BASE}/v1/mgmt/outbound/apps/${encodeURIComponent(
      outboundAppId
    )}/connections/${encodeURIComponent(externalConnectionId)}`;

    const res = await fetch(url, {
      method: "GET",
      headers: this.authHeaders(),
    });

    if (res.status === 404) {
      throw DescopeAdapterErrors.UNKNOWN_CONNECTION(
        `outboundAppId=${outboundAppId}, externalConnectionId=${externalConnectionId}`
      );
    }
    if (!res.ok) {
      throw DescopeAdapterErrors.DESCOPE_UNREACHABLE(`status ${res.status}`);
    }

    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
    };

    return {
      lifecycle: normalizeLifecycle(data.status),
    };
  }

  private async fetchConnectionStatus(
    connectionId: string
  ): Promise<{ lifecycle: ConnectionLifecycle }> {
    const res = await fetch(
      `${DESCOPE_API_BASE}/v1/mgmt/outbound/connections/${encodeURIComponent(connectionId)}`,
      { method: "GET", headers: this.authHeaders() }
    );
    if (!res.ok) {
      throw DescopeAdapterErrors.DESCOPE_UNREACHABLE(`status ${res.status}`);
    }
    const data = (await res.json().catch(() => ({}))) as { status?: string };
    return { lifecycle: normalizeLifecycle(data.status) };
  }
}

function normalizeLifecycle(status?: string): ConnectionLifecycle {
  switch ((status || "").toLowerCase()) {
    case "active":
    case "activated":
      return "activated";
    case "authorized":
      return "authorized";
    case "suspended":
    case "revoked":
      return "suspended";
    default:
      return "discovered";
  }
}
