import { pathSegment, type GovernedTransport } from "../transport.js";
import type { ConnectorCatalogEntry, ContinuityStatus } from "../workbench-types.js";

/** Connectors the tenant can use. Credentials never leave the Gateway. */
export function createConnectorsApi(transport: GovernedTransport) {
  return {
    catalog: () => transport.request<ConnectorCatalogEntry[] | Record<string, unknown>>(
      "/api/v1/connectors/catalog"
    ),
    list: () => transport.request<Record<string, unknown>>("/api/v1/connectors/list"),
    syncStatus: (provider?: string) =>
      transport.request<Record<string, unknown>>(
        provider
          ? `/api/v1/connectors/${pathSegment(provider, "provider")}/sync-status`
          : "/api/v1/connectors/sync-status"
      ),
  };
}

/** MCP servers available to the caller's workbench, as evidence (read-only). */
export function createMcpApi(transport: GovernedTransport) {
  return {
    pool: () => transport.request<Record<string, unknown>>("/api/v1/workbench/mcp-pool"),
  };
}

/** Continuity — the caller's active Work anchor across tools and sessions. */
export function createContinuityApi(transport: GovernedTransport) {
  return {
    status: () => transport.request<ContinuityStatus>("/api/v1/continuity"),
  };
}
