/** Canonical host/client registry shared across the One Access suite. */
import type { HostClient, HostClientId } from "./context";

export const HOST_CLIENTS: Record<HostClientId, HostClient> = {
  "spineworkspace-web": {
    id: "spineworkspace-web",
    name: "SpineWorkspace Web",
    kind: "first-party-web",
    description: "Primary SpineWorkspace web application.",
    trusted: true,
  },
  "spineworkspace-platform": {
    id: "spineworkspace-platform",
    name: "SpineWorkspace Platform",
    kind: "first-party-platform",
    description: "Platform control plane consuming One Access.",
    trusted: true,
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT",
    kind: "ai-assistant",
    description: "OpenAI ChatGPT marketplace app host.",
    trusted: true,
  },
  claude: {
    id: "claude",
    name: "Claude",
    kind: "ai-assistant",
    description: "Anthropic Claude host with connected tools.",
    trusted: true,
  },
  "mcp-client": {
    id: "mcp-client",
    name: "MCP Client",
    kind: "mcp-client",
    description: "Generic Model Context Protocol client.",
    trusted: false,
  },
  "agent-runtime": {
    id: "agent-runtime",
    name: "Agent Runtime",
    kind: "agent-runtime",
    description: "Autonomous agent execution environment.",
    trusted: false,
  },
  "cloud-marketplace-app": {
    id: "cloud-marketplace-app",
    name: "Cloud Marketplace App",
    kind: "marketplace-app",
    description: "Third-party cloud marketplace application.",
    trusted: false,
  },
  "external-application": {
    id: "external-application",
    name: "External Application",
    kind: "external-app",
    description: "Arbitrary approved external application.",
    trusted: false,
  },
};

export const HOST_CLIENT_LIST: HostClient[] = Object.values(HOST_CLIENTS);
