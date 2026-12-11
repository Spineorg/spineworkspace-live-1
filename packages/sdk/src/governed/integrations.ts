import { pathSegment, requireValue, type GovernedTransport } from "../transport.js";

export interface HostConnectionReport {
  adapter: string;
  connections?: Record<string, unknown>[];
}

export interface McpServerRegistration {
  name: string;
  url: string;
}

/**
 * Tenant integrations and the host-reported estate.
 *
 * SpineWorkspace does not create its own tool connections: `authorize` is
 * retired and always refuses. A tool is connected in the AI host and the host
 * reports the projection here, or a managed connection is used.
 */
export function createIntegrationsApi(transport: GovernedTransport) {
  return {
    /** Every connected integration for the tenant. */
    list: () => transport.request<Record<string, unknown>>("/api/v1/integrations"),

    /** Connection status for one provider. */
    status: (provider: string) =>
      transport.request<Record<string, unknown>>(
        `/api/v1/integrations/${pathSegment(provider, "provider")}`
      ),

    /**
     * Retired. Always rejects with 410 `own_connections_retired`. Kept on the
     * client so a caller migrating from 1.1.0 gets the Gateway's explanation
     * rather than a 404.
     */
    authorize: (provider: string) =>
      transport.request<Record<string, unknown>>(
        `/api/v1/integrations/${pathSegment(provider, "provider")}/authorize`,
        { method: "POST" }
      ),

    /** Disconnect a provider integration. */
    disconnect: (provider: string) =>
      transport.request<Record<string, unknown>>(
        `/api/v1/integrations/${pathSegment(provider, "provider")}`,
        { method: "DELETE" }
      ),

    /** Report the host's own connector projection. */
    reportHostConnections: (report: HostConnectionReport) =>
      transport.request<Record<string, unknown>>("/api/v1/integrations/host-report", {
        method: "POST",
        body: {
          adapter: requireValue(report.adapter, "adapter"),
          ...(report.connections ? { connections: report.connections } : {}),
        },
      }),

    /** The persisted host-reported estate. Unknown adapters stay not_reported. */
    hostEstate: () =>
      transport.request<Record<string, unknown>>("/api/v1/integrations/host-estate"),

    /** MCP servers registered for the tenant. */
    listMcpServers: () =>
      transport.request<Record<string, unknown>>("/api/v1/integrations/mcp/servers"),

    /** Register an MCP server for the tenant. */
    registerMcpServer: (server: McpServerRegistration) =>
      transport.request<Record<string, unknown>>("/api/v1/integrations/mcp/servers", {
        method: "POST",
        body: {
          name: requireValue(server.name, "name"),
          url: requireValue(server.url, "url"),
        },
      }),
  };
}
