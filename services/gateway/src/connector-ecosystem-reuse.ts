/**
 * Tenant connector ecosystem reuse (canon: Connector Projections §6).
 *
 * Once a connector, MCP, tool, or plugin is connected for a tenant (org-wide or
 * user-scoped), new surfaces must bind to the existing connection registry —
 * not start a parallel OAuth / Nango / registration flow. Execution resolves
 * through continuity context + ADK/capability fabric + MCP pool.
 */

import { isManagedConnectionRef } from "@spineworkspace/types";

export type ConnectorEcosystemOrigin = "managed" | "nango" | "capability_fabric" | "mcp";

export interface ConnectorEcosystemReuse {
  provider: string;
  connectionRef: string;
  origin: ConnectorEcosystemOrigin;
  status: string;
  /** Where downstream callers should resolve invocation (no re-connect). */
  resolutionPath: "iw_spine_continuity" | "adk_orchestrator" | "mcp_pool";
}

export interface GatewayReuseDb {
  prepare(query: string): {
    bind(...args: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
}

const REUSABLE_INTEGRATION_STATUS = new Set(["active", "connected"]);
const REUSABLE_FABRIC_STATUS = new Set(["healthy"]);

function normalizeProvider(provider: string): string {
  return provider.trim().toLowerCase();
}

/**
 * Find an existing reusable connection for this tenant + provider.
 * Optional `ownerActorId` prefers user-owned rows when both org and user exist.
 */
export async function findReusableConnectorEcosystem(
  db: GatewayReuseDb | undefined,
  tenantId: string,
  provider: string,
  options?: { ownerActorId?: string }
): Promise<ConnectorEcosystemReuse | null> {
  if (!db) return null;
  const key = normalizeProvider(provider);

  const integration = await db
    .prepare(
      `SELECT provider_config_key, nango_connection_id, status
         FROM tenant_integrations
        WHERE tenant_id = ? AND lower(provider_config_key) = ?
        LIMIT 1`
    )
    .bind(tenantId, key)
    .first<{ provider_config_key?: string; nango_connection_id?: string | null; status?: string }>();

  if (integration?.nango_connection_id) {
    const status = (integration.status || "").toLowerCase();
    const managed = isManagedConnectionRef(integration.nango_connection_id);
    if (managed && REUSABLE_INTEGRATION_STATUS.has(status)) {
      return {
        provider: integration.provider_config_key || key,
        connectionRef: integration.nango_connection_id,
        origin: "managed",
        status: status || "connected",
        resolutionPath: "iw_spine_continuity",
      };
    }
    if (REUSABLE_INTEGRATION_STATUS.has(status)) {
      return {
        provider: integration.provider_config_key || key,
        connectionRef: integration.nango_connection_id,
        origin: "nango",
        status,
        resolutionPath: "adk_orchestrator",
      };
    }
  }

  const fabric = await db
    .prepare(
      `SELECT id, provider, status, owner_actor_id
         FROM tenant_connections
        WHERE tenant_id = ? AND lower(provider) = ?
        ORDER BY updated_at DESC
        LIMIT 5`
    )
    .bind(tenantId, key)
    .all<{ id: string; provider: string; status: string; owner_actor_id?: string | null }>()
    .catch(() => ({ results: [] as { id: string; provider: string; status: string; owner_actor_id?: string | null }[] }));

  const rows = fabric.results ?? [];
  const preferred =
    (options?.ownerActorId
      ? rows.find(
          (r) =>
            REUSABLE_FABRIC_STATUS.has(r.status) && r.owner_actor_id === options.ownerActorId
        )
      : undefined) ??
    rows.find((r) => REUSABLE_FABRIC_STATUS.has(r.status));

  if (preferred) {
    return {
      provider: preferred.provider,
      connectionRef: preferred.id,
      origin: "capability_fabric",
      status: preferred.status,
      resolutionPath: "adk_orchestrator",
    };
  }

  return null;
}

/** Statuses where a fresh OAuth authorize is allowed without `force_reconnect`. */
export function allowsFreshConnectorAuthorize(status: string | null | undefined): boolean {
  const s = (status || "").toLowerCase();
  return s === "" || s === "not_connected" || s === "revoked" || s === "pending" || s === "expired";
}
