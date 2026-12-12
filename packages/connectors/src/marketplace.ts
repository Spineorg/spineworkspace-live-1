/**
 * Published marketplace (ADR-2026-11-25-02, ADR-2026-11-26-02). Built here, served by the Gateway inside the public
 * connector catalog (`GET /api/v1/connectors/catalog`) as `marketplace`, and read by applications through
 * `@spineworkspace/sdk` (`client.marketplace()`). The curated inventory is `./curated-catalog`.
 *
 * - external: third-party apps with how each one connects, the Connected AI Hosts, and third-party MCP servers.
 * - internal: what Spine itself provides: Spine Network MCP, its accelerators and its MCP tool bundles.
 *
 * A listing is never a connection. Nothing here says "connected"; connection state comes from the connection
 * registry for a signed-in member.
 */
import {
  CURATED_AI_HOSTS,
  CURATED_CATALOG_DATE,
  CURATED_CATEGORIES,
  CURATED_CONNECTORS,
  CURATED_MCP_SERVERS,
  type CuratedConnector,
} from "./curated-catalog";
export {
  SPINE_PLATFORM_MCP_URL,
  VERIFIED_DYNAMIC_OAUTH_HOSTS,
  CustomerByoAgentRegistrationSchema,
  buildCustomerByoAgentRegistration,
  findVerifiedDynamicHostByClientId,
  type CustomerByoAgentRegistrationSpec,
  type DynamicOAuthHostClient,
} from "./dynamic-hosts";

export const MARKETPLACE_VERSION = "spine-marketplace.v1" as const;

/**
 * The only connectors the marketplace may show as able to run a live read (`liveRead`). An id goes on this list only
 * once a real read has been observed for a tenant: a call that reached the provider and returned that tenant's data.
 * Curation is not evidence. Empty until such a read is observed.
 */
export const VERIFIED_LIVE_READ_CONNECTOR_IDS: readonly string[] = [];

/** How an app can be connected. `spine-connector` is Spine's own connector; the Composio routes use the person's account. */
export type MarketplaceRoute = "spine-connector" | "composio-managed" | "composio-user-key";

/** What Spine itself offers. The Gateway passes its own Spine Network, accelerator and MCP tool definitions. */
export interface MarketplaceInternalSources {
  spineNetwork: { id: string; name: string; description?: string; endpoint: string } | null;
  accelerators: ReadonlyArray<{ id: string; name: string; required_connector_ids: readonly string[]; autoActivates?: readonly string[] }>;
  mcpTools: ReadonlyArray<{ id: string; name: string; description?: string; required_connector_ids: readonly string[] }>;
}

export function marketplaceRoutes(app: CuratedConnector): MarketplaceRoute[] {
  const routes: MarketplaceRoute[] = [];
  if (app.direct) routes.push("spine-connector");
  if (app.composio?.tier === "managed") routes.push("composio-managed");
  if (app.composio?.tier === "user-credential") routes.push("composio-user-key");
  return routes;
}

export function buildMarketplace(internal: MarketplaceInternalSources) {
  const apps = CURATED_CONNECTORS.map((app) => {
    const routes = marketplaceRoutes(app);
    return {
      id: app.id,
      name: app.name,
      category: app.category,
      departments: app.departments,
      domains: app.domains,
      routes,
      availability: routes.length ? ("available" as const) : ("not_available_yet" as const),
      liveRead: VERIFIED_LIVE_READ_CONNECTOR_IDS.includes(app.id),
      vetting: app.vetting,
    };
  });
  return {
    version: MARKETPLACE_VERSION,
    curatedAt: CURATED_CATALOG_DATE,
    rule: "A listing is never a connection. Connection state comes from the connection registry.",
    external: {
      categories: CURATED_CATEGORIES,
      apps,
      aiHosts: CURATED_AI_HOSTS.map((host) => ({ ...host, connectsThrough: "spine-network-mcp" as const })),
      mcpServers: CURATED_MCP_SERVERS.map((server) => ({ ...server, registration: "not_registered" as const })),
    },
    internal: {
      spineNetwork: internal.spineNetwork
        ? { ...internal.spineNetwork, description: internal.spineNetwork.description ?? "", authorization: "oauth" as const }
        : null,
      accelerators: internal.accelerators.map((a) => ({
        id: a.id,
        name: a.name,
        requiredConnectorIds: a.required_connector_ids,
        autoActivates: a.autoActivates ?? [],
      })),
      mcpTools: internal.mcpTools.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description ?? "",
        requiredConnectorIds: t.required_connector_ids,
      })),
      capabilities: {
        published: false as const,
        note: "Capabilities are resolved per workspace for a signed-in member: POST /api/v1/workbench/capabilities/resolve.",
      },
    },
    counts: {
      apps: apps.length,
      available: apps.filter((app) => app.availability === "available").length,
      aiHosts: CURATED_AI_HOSTS.length,
      mcpServers: CURATED_MCP_SERVERS.length,
      accelerators: internal.accelerators.length,
      mcpTools: internal.mcpTools.length,
    },
  };
}

export type Marketplace = ReturnType<typeof buildMarketplace>;
