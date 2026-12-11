/**
 * The published marketplace (spine-marketplace.v1), read from the public connector catalog. A listing is never a
 * connection: connection state comes from the connection registry for a signed-in member. Built by
 * @spineworkspace/connectors/marketplace inside the Gateway; the Gateway test checks it still matches these types.
 */
export type MarketplaceRoute = "spine-connector" | "composio-managed" | "composio-user-key";

export interface MarketplaceApp {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly departments: readonly string[];
  readonly domains: readonly string[];
  /** How the app can be connected. Empty means it is listed but not available yet. */
  readonly routes: readonly MarketplaceRoute[];
  readonly availability: "available" | "not_available_yet";
  readonly liveRead: boolean;
  readonly vetting: string;
}

export interface MarketplaceAiHost {
  readonly id: string;
  readonly name: string;
  readonly connectsThrough: "spine-network-mcp";
}

export interface MarketplaceMcpServer {
  readonly id: string;
  readonly name: string;
  readonly linkedConnector: string | null;
  readonly vetting: string;
  readonly registration: "not_registered";
}

export interface Marketplace {
  readonly version: "spine-marketplace.v1";
  readonly curatedAt: string;
  readonly rule: string;
  readonly external: {
    readonly categories: readonly string[];
    readonly apps: readonly MarketplaceApp[];
    readonly aiHosts: readonly MarketplaceAiHost[];
    readonly mcpServers: readonly MarketplaceMcpServer[];
  };
  readonly internal: {
    readonly spineNetwork: {
      readonly id: string;
      readonly name: string;
      readonly description: string;
      readonly endpoint: string;
      readonly authorization: "oauth";
    } | null;
    readonly accelerators: readonly {
      readonly id: string;
      readonly name: string;
      readonly requiredConnectorIds: readonly string[];
      readonly autoActivates: readonly string[];
    }[];
    readonly mcpTools: readonly {
      readonly id: string;
      readonly name: string;
      readonly description: string;
      readonly requiredConnectorIds: readonly string[];
    }[];
    readonly capabilities: { readonly published: false; readonly note: string };
  };
  readonly counts: {
    readonly apps: number;
    readonly available: number;
    readonly aiHosts: number;
    readonly mcpServers: number;
    readonly accelerators: number;
    readonly mcpTools: number;
  };
}
