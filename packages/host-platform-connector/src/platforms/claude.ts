/* eslint-disable @typescript-eslint/ban-ts-comment -- untyped upstream JSON surfaces; typed audit pending */
// @ts-nocheck
/**
 * Claude / Anthropic MCP Platform Client
 *
 * Connects to Claude APIs to discover connected MCP servers/tools.
 * Uses the Anthropic/Claude MCP discovery APIs.
 */

import type {
  HostPlatformClient,
  HostPlatformCredentials,
  HostPlatformDiscoveryRequest,
  HostPlatformDiscoveryResponse,
  DiscoveredTool,
  DiscoveryError,
} from "../types";

const ANTHROPIC_API_BASE = "https://api.anthropic.com/v1";
const CLAUDE_API_BASE = "https://claude.ai/api";

export class ClaudePlatformClient implements HostPlatformClient {
  constructor(_credentials: HostPlatformCredentials) {
    // Credentials passed to methods directly
  }

  getPlatform(): "claude" {
    return "claude";
  }

  async validateCredentials(credentials: HostPlatformCredentials): Promise<boolean> {
    try {
      // Try to fetch user info or organizations
      const response = await fetch(`${ANTHROPIC_API_BASE}/organizations`, {
        headers: {
          "x-api-key": credentials.accessToken,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async discoverTools(
    request: HostPlatformDiscoveryRequest
  ): Promise<HostPlatformDiscoveryResponse> {
    const errors: DiscoveryError[] = [];
    const tools: DiscoveredTool[] = [];

    try {
      // Discover MCP servers connected to Claude
      const mcpServers = await this.fetchMCPServers(request.credentials);

      for (const server of mcpServers) {
        try {
          const tool = await this.normalizeMCPServer(server, request.credentials);
          if (tool) {
            tools.push(tool);
          }
        } catch (error) {
          errors.push({
            toolId: server.id,
            code: "NORMALIZE_FAILED",
            message: error instanceof Error ? error.message : "Unknown error",
            severity: "warning",
          });
        }
      }

      // Also discover custom tools/integrations
      const customTools = await this.fetchCustomTools(request.credentials);
      for (const tool of customTools) {
        try {
          const normalized = await this.normalizeCustomTool(tool, request.credentials);
          if (normalized) {
            tools.push(normalized);
          }
        } catch (error) {
          errors.push({
            toolId: tool.id,
            code: "NORMALIZE_FAILED",
            message: error instanceof Error ? error.message : "Unknown error",
            severity: "warning",
          });
        }
      }
    } catch (error) {
      errors.push({
        code: "DISCOVERY_FAILED",
        message: error instanceof Error ? error.message : "Failed to discover tools from Claude",
        severity: "error",
      });
    }

    return {
      tenantId: request.tenantId,
      platform: "claude",
      discoveredAt: new Date().toISOString(),
      tools,
      totalCount: tools.length,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  async getToolDetails(
    toolId: string,
    credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null> {
    try {
      // Try as MCP server first
      const server = await this.fetchMCPServerById(toolId, credentials);
      if (server) {
        return this.normalizeMCPServer(server, credentials);
      }

      // Try as custom tool
      const tool = await this.fetchCustomToolById(toolId, credentials);
      if (tool) {
        return this.normalizeCustomTool(tool, credentials);
      }
    } catch {
      // Ignore errors
    }
    return null;
  }

  private async fetchMCPServers(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // Claude MCP server list API
      const response = await fetch(`${CLAUDE_API_BASE}/mcp/servers`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        // Fallback to Anthropic API for organization resources
        return await this.fetchAnthropicResources(credentials);
      }

      const data = await response.json();
      return data.servers || data.data || [];
    } catch {
      return await this.fetchAnthropicResources(credentials);
    }
  }

  private async fetchAnthropicResources(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // Anthropic API for organization resources/tools
      const response = await fetch(
        `${ANTHROPIC_API_BASE}/organizations/${credentials.workspaceId}/resources`,
        {
          headers: {
            "x-api-key": credentials.accessToken,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
        }
      );

      if (!response.ok) return [];

      const data = await response.json();
      return data.data || [];
    } catch {
      return [];
    }
  }

  private async fetchCustomTools(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // Custom integrations/tools in Claude
      const response = await fetch(`${CLAUDE_API_BASE}/integrations`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return [];

      const data = await response.json();
      return data.integrations || data.tools || data.data || [];
    } catch {
      return [];
    }
  }

  private async fetchMCPServerById(
    serverId: string,
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(`${CLAUDE_API_BASE}/mcp/servers/${serverId}`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  private async fetchCustomToolById(
    toolId: string,
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(`${CLAUDE_API_BASE}/integrations/${toolId}`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  async normalizeMCPServer(
    server: Record<string, unknown>,
    _credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null> {
    if (!server.id || !server.name) return null;

    const capabilities = this.extractMCPCapabilities(server);

    return {
      id: `claude-mcp-${server.id}`,
      name: server.name,
      type: "mcp-server",
      category: this.categorizeMCPServer(server),
      description: server.description,
      iconUrl: server.icon_url || server.avatar_url,
      config: {
        serverId: server.id,
        transport: server.transport || "stdio",
        command: server.command,
        args: server.args,
        env: server.env,
        url: server.url,
        ...server.config,
      },
      capabilities,
      authType: this.mapMCPAuthType(server),
      isConnected: server.status === "connected" || server.enabled || false,
      connectedAt: server.connected_at || server.created_at,
      metadata: {
        version: server.version,
        author: server.author,
        repository: server.repository,
        ...server,
      },
    };
  }

  async normalizeCustomTool(
    tool: Record<string, unknown>,
    _credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null> {
    if (!tool.id || !tool.name) return null;

    const capabilities = this.extractCustomToolCapabilities(tool);

    return {
      id: `claude-tool-${tool.id}`,
      name: tool.name,
      type: "integration",
      category: tool.category || "other",
      description: tool.description,
      iconUrl: tool.icon_url || tool.logo_url,
      config: {
        toolId: tool.id,
        config: tool.config,
        ...tool,
      },
      capabilities,
      authType: this.mapAuthType(tool.auth_type),
      isConnected: tool.enabled || tool.connected || false,
      connectedAt: tool.connected_at || tool.created_at,
      metadata: tool,
    };
  }

  private extractMCPCapabilities(server: Record<string, unknown>): DiscoveredTool["capabilities"] {
    const capabilities: DiscoveredTool["capabilities"] = [];

    // From MCP server manifest (tools, resources, prompts)
    if (server.manifest) {
      const manifest = server.manifest as Record<string, unknown>;

      // Tools
      if (manifest.tools && Array.isArray(manifest.tools)) {
        for (const tool of manifest.tools) {
          capabilities.push({
            name: tool.name,
            description: tool.description || "",
            inputSchema: tool.inputSchema || {},
            outputSchema: tool.outputSchema,
          });
        }
      }

      // Resources
      if (manifest.resources && Array.isArray(manifest.resources)) {
        for (const resource of manifest.resources) {
          capabilities.push({
            name: `resource:${resource.uri}`,
            description: resource.description || `Access to ${resource.uri}`,
            inputSchema: { uri: { type: "string", const: resource.uri } },
            outputSchema: { type: "object" },
          });
        }
      }

      // Prompts
      if (manifest.prompts && Array.isArray(manifest.prompts)) {
        for (const prompt of manifest.prompts) {
          capabilities.push({
            name: `prompt:${prompt.name}`,
            description: prompt.description || "",
            inputSchema: prompt.argumentsSchema || {},
            outputSchema: { type: "object" },
          });
        }
      }
    }

    // From declared capabilities
    if (server.capabilities && Array.isArray(server.capabilities)) {
      for (const cap of server.capabilities) {
        capabilities.push({
          name: cap.name || cap.id,
          description: cap.description || "",
          inputSchema: cap.inputSchema || {},
          outputSchema: cap.outputSchema,
        });
      }
    }

    return capabilities;
  }

  private extractCustomToolCapabilities(
    tool: Record<string, unknown>
  ): DiscoveredTool["capabilities"] {
    const capabilities: DiscoveredTool["capabilities"] = [];

    if (tool.functions && Array.isArray(tool.functions)) {
      for (const fn of tool.functions) {
        capabilities.push({
          name: fn.name,
          description: fn.description || "",
          inputSchema: fn.parameters || {},
          outputSchema: fn.returns,
        });
      }
    }

    if (tool.capabilities && Array.isArray(tool.capabilities)) {
      for (const cap of tool.capabilities) {
        capabilities.push({
          name: cap.name || cap.id,
          description: cap.description || "",
          inputSchema: cap.inputSchema || {},
          outputSchema: cap.outputSchema,
        });
      }
    }

    return capabilities;
  }

  private categorizeMCPServer(server: Record<string, unknown>): string {
    const name = String(server.name || "").toLowerCase();
    const desc = String(server.description || "").toLowerCase();
    const repo = String(server.repository || "").toLowerCase();

    const text = `${name} ${desc} ${repo}`;

    if (text.includes("github") || text.includes("gitlab") || text.includes("bitbucket"))
      return "developer-tools";
    if (text.includes("slack") || text.includes("discord") || text.includes("teams"))
      return "communication";
    if (text.includes("notion") || text.includes("obsidian") || text.includes("confluence"))
      return "productivity";
    if (text.includes("salesforce") || text.includes("hubspot") || text.includes("pipedrive"))
      return "crm";
    if (text.includes("stripe") || text.includes("quickbooks") || text.includes("xero"))
      return "finance";
    if (text.includes("postgres") || text.includes("mysql") || text.includes("database"))
      return "database";
    if (text.includes("aws") || text.includes("gcp") || text.includes("azure"))
      return "infrastructure";

    return "other";
  }

  private mapMCPAuthType(
    server: Record<string, unknown>
  ): "oauth" | "api_key" | "personal_access_token" {
    if (server.auth_type) {
      const lower = String(server.auth_type).toLowerCase();
      if (lower.includes("api_key") || lower === "api") return "api_key";
      if (lower.includes("pat") || lower.includes("personal")) return "personal_access_token";
    }
    // Most MCP servers use OAuth or PAT
    return "personal_access_token";
  }

  private mapAuthType(authType?: string): "oauth" | "api_key" | "personal_access_token" {
    if (!authType) return "oauth";
    const lower = authType.toLowerCase();
    if (lower.includes("api_key") || lower === "api") return "api_key";
    if (lower.includes("pat") || lower.includes("personal")) return "personal_access_token";
    return "oauth";
  }
}
