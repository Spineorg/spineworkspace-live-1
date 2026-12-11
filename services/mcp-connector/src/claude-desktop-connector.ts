/**
 * Claude Desktop Connector Descriptor and Config Generator (Host 2)
 *
 * Provides canonical connection descriptor and `claude_desktop_config.json`
 * formatting for Claude Desktop as Host 2 alongside ChatGPT (Host 1).
 *
 * Claude Desktop communicates with Spine Network either via:
 *   1. Direct SSE (Server-Sent Events) endpoint: `${GATEWAY_URL}/mcp/sse`
 *   2. Stdio command proxy: `npx -y @modelcontextprotocol/server-sse-proxy` or `@spineworkspace/mcp-client`
 *
 * In both modes:
 *   - The caller authenticates via a Descope Host Access Key minted with `customClaims.host_adapter = "claude-desktop"`.
 *   - Gateway trust headers purge untrusted caller assertions and stamp `x-host-adapter: "claude-desktop"` from the validated token.
 *   - Capabilities and actions proposed by Claude Desktop resolve with `origin: "host_composed"` and `execution_route: "owning_host"`.
 *   - Consequential writes require Human Approval in Spine Workbench.
 *
 * URLs are resolved from config fabric bindings (platform-bindings url_rules):
 *   GATEWAY_URL     → custom/SSE connector endpoint
 *   MCP_GATEWAY_URL → direct marketplace/edge MCP endpoint
 *   AUTH_ORIGIN     → OAuth / token authority
 */

export type ClaudeDesktopTransportMode = "sse" | "stdio";

export interface ClaudeDesktopConnectorUrlBindings {
  GATEWAY_URL?: string;
  MCP_GATEWAY_URL?: string;
  AUTH_ORIGIN?: string;
}

function origin(value: string | undefined): string | null {
  const v = (value ?? "").trim().replace(/\/$/, "");
  return v.length > 0 ? v : null;
}

export interface ClaudeDesktopDescriptorOptions {
  bindings?: ClaudeDesktopConnectorUrlBindings;
  transport?: ClaudeDesktopTransportMode;
  apiKeyEnvVar?: string;
}

export function claudeDesktopConnectorDescriptor(
  options: ClaudeDesktopDescriptorOptions = {}
) {
  const transport = options.transport ?? "sse";
  const apiKeyVar = options.apiKeyEnvVar ?? "SPINE_CLAUDE_ACCESS_TOKEN";
  const gateway = origin(options.bindings?.GATEWAY_URL);
  const mcp = origin(options.bindings?.MCP_GATEWAY_URL);
  const auth = origin(options.bindings?.AUTH_ORIGIN);

  const customMcpUrl = gateway ? `${gateway}/mcp` : null;
  const sseUrl = gateway ? `${gateway}/mcp/sse` : null;

  const unconfigured = [
    ...(gateway ? [] : ["GATEWAY_URL"]),
    ...(mcp ? [] : ["MCP_GATEWAY_URL"]),
    ...(auth ? [] : ["AUTH_ORIGIN"]),
  ];

  const mcpServersConfig: Record<string, unknown> =
    transport === "sse"
      ? {
          url: sseUrl,
          headers: {
            Authorization: `Bearer \${${apiKeyVar}}`,
            "x-host-adapter": "claude-desktop",
          },
        }
      : {
          command: "npx",
          args: ["-y", "@spineworkspace/mcp-proxy", "--url", customMcpUrl || ""],
          env: {
            [apiKeyVar]: `\${${apiKeyVar}}`,
          },
        };

  return {
    host: "claude-desktop",
    host_family: "claude",
    name: "Spine Network (Claude Desktop)",
    transport,
    mcp_url: sseUrl || customMcpUrl,
    authorization_server: auth,
    required_claims: {
      host_adapter: "claude-desktop",
    },
    client_config: {
      mcpServers: {
        spineworkspace: mcpServersConfig,
      },
    },
    paths: {
      macos: "~/Library/Application Support/Claude/claude_desktop_config.json",
      windows: "%APPDATA%\\Claude\\claude_desktop_config.json",
      linux: "~/.config/Claude/claude_desktop_config.json",
    },
    ...(unconfigured.length > 0 ? { unconfigured } : {}),
    instructions:
      "Add the spineworkspace entry to your claude_desktop_config.json. Ensure the bearer token is a valid Spine Host Access Key with custom claim host_adapter set to 'claude-desktop'. All consequential writes will require human review in the Spine Workbench.",
  };
}
