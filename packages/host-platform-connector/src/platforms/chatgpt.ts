/* eslint-disable @typescript-eslint/ban-ts-comment -- untyped upstream JSON surfaces; typed audit pending */
// @ts-nocheck
/**
 * ChatGPT / OpenAI Plugin Platform Client
 *
 * Connects to ChatGPT APIs to discover connected plugins/tools.
 * Uses the OpenAI Plugin/ChatGPT plugin APIs.
 */

import type {
  HostPlatformClient,
  HostPlatformCredentials,
  HostPlatformDiscoveryRequest,
  HostPlatformDiscoveryResponse,
  DiscoveredTool,
  DiscoveryError,
} from "../types";

const OPENAI_API_BASE = "https://api.openai.com/v1";
const PLUGIN_API_BASE = "https://chat.openai.com/api";

export class ChatGPTPlatformClient implements HostPlatformClient {
  constructor(_credentials: HostPlatformCredentials) {
    // Credentials passed to methods directly
  }

  getPlatform(): "chatgpt" {
    return "chatgpt";
  }

  async validateCredentials(credentials: HostPlatformCredentials): Promise<boolean> {
    try {
      const response = await fetch(`${OPENAI_API_BASE}/models`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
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
      // First, try to get plugins from the OpenAI Plugin API
      const plugins = await this.fetchPlugins(request.credentials);

      for (const plugin of plugins) {
        try {
          const tool = await this.normalizePlugin(plugin, request.credentials);
          if (tool) {
            tools.push(tool);
          }
        } catch (error) {
          errors.push({
            toolId: String(plugin.id),
            code: "NORMALIZE_FAILED",
            message: error instanceof Error ? error.message : "Unknown error",
            severity: "warning",
          });
        }
      }

      // Also check for connected GPTs (custom GPTs with actions)
      const gpts = await this.fetchConnectedGPTs(request.credentials);
      for (const gpt of gpts) {
        try {
          const tool = await this.normalizeGPT(gpt, request.credentials);
          if (tool) {
            tools.push(tool);
          }
        } catch (error) {
          errors.push({
            toolId: String(gpt.id),
            code: "NORMALIZE_FAILED",
            message: error instanceof Error ? error.message : "Unknown error",
            severity: "warning",
          });
        }
      }
    } catch (error) {
      errors.push({
        code: "DISCOVERY_FAILED",
        message: error instanceof Error ? error.message : "Failed to discover tools from ChatGPT",
        severity: "error",
      });
    }

    return {
      tenantId: request.tenantId,
      platform: "chatgpt",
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
    // Fetch specific plugin/GPT details
    try {
      const plugin = await this.fetchPluginById(toolId, credentials);
      if (plugin) {
        return this.normalizePlugin(plugin, credentials);
      }

      const gpt = await this.fetchGPTById(toolId, credentials);
      if (gpt) {
        return this.normalizeGPT(gpt, credentials);
      }
    } catch {
      // Ignore errors, return null
    }
    return null;
  }

  private async fetchPlugins(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // OpenAI Plugin API - list installed plugins
      const response = await fetch(`${PLUGIN_API_BASE}/plugins`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        // Fallback: try OpenAI API for connected apps
        return await this.fetchConnectedApps(credentials);
      }

      const data = await response.json();
      return data.plugins || data.data || [];
    } catch {
      return await this.fetchConnectedApps(credentials);
    }
  }

  private async fetchConnectedApps(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // OpenAI Connected Apps API
      const response = await fetch(`${OPENAI_API_BASE}/organization/apps`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return [];

      const data = await response.json();
      return data.data || [];
    } catch {
      return [];
    }
  }

  private async fetchConnectedGPTs(
    credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown>[]> {
    try {
      // Fetch custom GPTs with actions/tools
      const response = await fetch(`${PLUGIN_API_BASE}/gpts`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return [];

      const data = await response.json();
      return data.gpts || data.data || [];
    } catch {
      return [];
    }
  }

  async fetchPluginById(
    toolId: string,
    _credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(`${PLUGIN_API_BASE}/plugins/${toolId}`, {
        headers: {
          Authorization: `Bearer ${_credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  async fetchGPTById(
    toolId: string,
    _credentials: HostPlatformCredentials
  ): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(`${PLUGIN_API_BASE}/gpts/${toolId}`, {
        headers: {
          Authorization: `Bearer ${_credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  private async normalizePlugin(
    plugin: Record<string, unknown>,
    _credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null> {
    if (!plugin.id || !plugin.name) return null;

    // Extract capabilities from plugin manifest
    const capabilities = this.extractCapabilities(plugin);

    return {
      id: `chatgpt-plugin-${String(plugin.id)}`,
      name: String(plugin.name),
      type: "plugin",
      category: this.categorizePlugin(plugin),
      description: (plugin.description || plugin.short_description) as string | undefined,
      iconUrl: (plugin.icon_url || plugin.logo_url) as string | undefined,
      config: {
        pluginId: String(plugin.id),
        manifestUrl: plugin.manifest_url,
        apiUrl: plugin.api_url,
        authType: plugin.auth_type,
        ...((plugin.config as Record<string, unknown>) || {}),
      },
      capabilities,
      authType: this.mapAuthType(plugin.auth_type),
      isConnected: Boolean(plugin.is_installed || plugin.enabled || false),
      connectedAt: plugin.installed_at as string | undefined,
      metadata: {
        version: plugin.version,
        author: plugin.author,
        verified: plugin.verified,
        ...(plugin as Record<string, unknown>),
      },
    };
  }

  private async normalizeGPT(
    gpt: Record<string, unknown>,
    _credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null> {
    if (!gpt.id || !gpt.name) return null;

    const capabilities = this.extractGPTCapabilities(gpt);

    return {
      id: `chatgpt-gpt-${String(gpt.id)}`,
      name: String(gpt.name),
      type: "gpt",
      category: "ai-assistant",
      description: gpt.description as string | undefined,
      iconUrl: (gpt.icon_url || gpt.profile_image_url) as string | undefined,
      config: {
        gptId: String(gpt.id),
        actions: gpt.actions || [],
        knowledge: gpt.knowledge || [],
        ...((gpt.config as Record<string, unknown>) || {}),
      },
      capabilities,
      authType: "oauth",
      isConnected: Boolean(gpt.is_pinned || gpt.enabled || false),
      connectedAt: gpt.created_at as string | undefined,
      metadata: {
        creator: gpt.creator,
        conversationStarters: gpt.conversation_starters,
        ...(gpt as Record<string, unknown>),
      },
    };
  }

  private extractCapabilities(plugin: Record<string, unknown>): DiscoveredTool["capabilities"] {
    const capabilities: DiscoveredTool["capabilities"] = [];

    // From OpenAPI spec in manifest
    if (plugin.manifest?.openapi) {
      const paths = plugin.manifest.openapi.paths;
      if (paths) {
        for (const [path, methods] of Object.entries(paths)) {
          for (const [method, spec] of Object.entries(
            methods as Record<string, Record<string, unknown>>
          )) {
            capabilities.push({
              name: `${method.toUpperCase()} ${path}`,
              description:
                (spec as Record<string, unknown>).summary ||
                (spec as Record<string, unknown>).description ||
                "",
              inputSchema:
                (spec as Record<string, unknown>).parameters ||
                (spec as Record<string, unknown>).requestBody?.content?.["application/json"]
                  ?.schema ||
                {},
              outputSchema: (spec as Record<string, unknown>).responses?.["200"]?.content?.[
                "application/json"
              ]?.schema,
            });
          }
        }
      }
    }

    // From declared capabilities
    if (plugin.capabilities && Array.isArray(plugin.capabilities)) {
      for (const cap of plugin.capabilities) {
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

  private extractGPTCapabilities(gpt: Record<string, unknown>): DiscoveredTool["capabilities"] {
    const capabilities: DiscoveredTool["capabilities"] = [];

    // From actions (tools the GPT can call)
    if (gpt.actions && Array.isArray(gpt.actions)) {
      for (const action of gpt.actions) {
        capabilities.push({
          name: action.name,
          description: action.description || "",
          inputSchema: action.parameters || {},
          outputSchema: action.responseSchema,
        });
      }
    }

    // From knowledge (files the GPT can access)
    if (gpt.knowledge && Array.isArray(gpt.knowledge)) {
      for (const knowledge of gpt.knowledge) {
        capabilities.push({
          name: `knowledge:${knowledge.name}`,
          description: `Access to ${knowledge.name}`,
          inputSchema: { query: { type: "string" } },
          outputSchema: { type: "object" },
        });
      }
    }

    return capabilities;
  }

  private categorizePlugin(plugin: Record<string, unknown>): string {
    const categoryMap: Record<string, string> = {
      productivity: "productivity",
      communication: "communication",
      development: "developer-tools",
      data: "analytics",
      finance: "finance",
      marketing: "marketing",
      sales: "crm",
      support: "support",
      design: "design",
      automation: "automation",
    };

    return categoryMap[plugin.category?.toLowerCase()] || "other";
  }

  private mapAuthType(authType?: string): "oauth" | "api_key" | "personal_access_token" {
    if (!authType) return "oauth";
    const lower = authType.toLowerCase();
    if (lower.includes("api_key") || lower === "api") return "api_key";
    if (lower.includes("pat") || lower.includes("personal")) return "personal_access_token";
    return "oauth";
  }
}
