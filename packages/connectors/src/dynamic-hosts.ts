/**
 * Verified dynamic OAuth host registry & Customer BYO-Agent ingress contracts.
 * Tracks approved external AI host dynamic clients and self-serve customer BYO-Agent
 * registrations for `https://platform.spineworkspace.com/mcp`.
 */

import { z } from "zod";

export const SPINE_PLATFORM_MCP_URL = "https://platform.spineworkspace.com/mcp" as const;

export interface DynamicOAuthHostClient {
  readonly id: string;
  readonly clientId: string;
  readonly hostName: string;
  readonly transport: "streamable-http" | "stdio-bridge";
  readonly status: "verified" | "registered" | "preview";
  readonly mcpEndpoint: string;
}

export const VERIFIED_DYNAMIC_OAUTH_HOSTS: readonly DynamicOAuthHostClient[] = [
  {
    id: "cursor",
    clientId: "dyn_dd75ff0599334a9a",
    hostName: "Cursor MCP",
    transport: "streamable-http",
    status: "verified",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
  {
    id: "grok",
    clientId: "dyn_c705c85aac084a4b",
    hostName: "Grok CLI",
    transport: "streamable-http",
    status: "verified",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
  {
    id: "claude",
    clientId: "dyn_claude_desktop_mcp",
    hostName: "Claude Desktop / Code",
    transport: "streamable-http",
    status: "registered",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
  {
    id: "codex",
    clientId: "dyn_codex_cli_mcp",
    hostName: "Codex CLI",
    transport: "streamable-http",
    status: "registered",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
  {
    id: "antigravity",
    clientId: "dyn_antigravity_ide_mcp",
    hostName: "Antigravity IDE",
    transport: "streamable-http",
    status: "registered",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
  {
    id: "builder-gateway",
    clientId: "dyn_builder_agent_gateway",
    hostName: "Builder.io Agent-Native Gateway",
    transport: "streamable-http",
    status: "registered",
    mcpEndpoint: SPINE_PLATFORM_MCP_URL,
  },
] as const;

export const CustomerByoAgentRegistrationSchema = z.object({
  agentName: z.string().min(2).max(80),
  runtimeKind: z.enum(["mcp-http", "a2a-webhook", "gateway-worker", "custom-sdk"]),
  endpointUrl: z.string().url(),
  authMode: z.enum(["oauth2-pkce", "bearer-oidc", "mtls", "hmac-signed"]),
  scopes: z.array(z.string().min(1)).min(1),
  requireApprovalGate: z.boolean().default(true),
  mcpServerUrl: z.string().url().default(SPINE_PLATFORM_MCP_URL),
});

export type CustomerByoAgentRegistrationSpec = z.infer<
  typeof CustomerByoAgentRegistrationSchema
>;

export function buildCustomerByoAgentRegistration(
  input: z.input<typeof CustomerByoAgentRegistrationSchema>,
): CustomerByoAgentRegistrationSpec {
  return CustomerByoAgentRegistrationSchema.parse(input);
}

export function findVerifiedDynamicHostByClientId(
  clientId: string,
): DynamicOAuthHostClient | undefined {
  return VERIFIED_DYNAMIC_OAUTH_HOSTS.find((host) => host.clientId === clientId);
}
