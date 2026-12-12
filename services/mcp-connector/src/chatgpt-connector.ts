/**
 * ChatGPT custom connectors and marketplace installations use the same
 * canonical MCP resource. Installation state never changes the public endpoint.
 * Neither mode lists ChatGPT's private tools.
 *
 * Hosts are never hardcoded here. They come from the config fabric
 * (config/platform-bindings.yaml url_rules → deployment_env_map):
 *   mcp_url     → MCP_GATEWAY_URL  (canonical MCP resource)
 *   auth_url    → AUTH_ORIGIN      (OAuth authorization server)
 * Existing OAuth resource/issuer vars are authoritative fallbacks when the
 * config-fabric aliases are absent. Missing or conflicting bindings stay unavailable.
 */

export type ChatgptConnectionMode = "custom" | "direct";

/** Deployment vars rendered from the config fabric. */
export interface ChatgptConnectorUrlBindings {
  GATEWAY_URL?: string;
  MCP_GATEWAY_URL?: string;
  AUTH_ORIGIN?: string;
  OAUTH_RESOURCE?: string;
  OAUTH_ISSUER?: string;
}

export function chatgptConnectionMode(marketplaceStatus?: string | null): ChatgptConnectionMode {
  return marketplaceStatus === "active" ? "direct" : "custom";
}

function origin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function boundOrigin(alias: string | undefined, authority: string | undefined): string | null {
  const selected = origin(alias ?? authority);
  if (authority !== undefined && selected !== origin(authority)) return null;
  return selected;
}

export function chatgptConnectorDescriptor(
  input: {
    marketplaceStatus?: string | null;
    bindings?: ChatgptConnectorUrlBindings;
  } = {}
) {
  const connection = chatgptConnectionMode(input.marketplaceStatus);
  const mcp = boundOrigin(input.bindings?.MCP_GATEWAY_URL, input.bindings?.OAUTH_RESOURCE);
  const auth = boundOrigin(input.bindings?.AUTH_ORIGIN, input.bindings?.OAUTH_ISSUER);

  const mcpUrl = mcp ? `${mcp}/mcp` : null;

  const unconfigured = [
    ...(mcp ? [] : ["MCP_GATEWAY_URL"]),
    ...(auth ? [] : ["AUTH_ORIGIN"]),
  ];

  return {
    host: "chatgpt",
    name: "Spine Network",
    connection,
    mcp_url: mcpUrl,
    auth: "oauth2",
    authorization_server: auth,
    marketplace: {
      channel: "chatgpt",
      status: connection === "direct" ? "published" : "unpublished",
      direct_when: "active",
      direct_mcp_url: mcpUrl,
    },
    custom_connector: {
      name: "Spine Network",
      server_url: mcpUrl,
      authentication: "oauth",
    },
    ...(unconfigured.length > 0 ? { unconfigured } : {}),
    instructions:
      connection === "custom"
        ? "Add the server URL as a ChatGPT custom connector and sign in to SpineWorkspace."
        : "The ChatGPT marketplace installation is active. Use the same MCP server URL.",
  };
}
