/* eslint-disable @typescript-eslint/ban-ts-comment -- untyped upstream JSON surfaces; typed audit pending */
// @ts-nocheck
/**
 * Cascade Discovery Service
 *
 * Orchestrates the full cascade discovery flow:
 * 1. Discover tools from host platform
 * 2. Explore capabilities and normalize schemas
 * 3. Import into Spine Network via Integration Manager
 * 4. Configure via Configuration Manager
 * 5. Activate via Activation Manager
 */

import type {
  HostPlatform,
  HostPlatformDiscoveryRequest,
  DiscoveredTool,
  ToolImportRequest,
  ToolImportResponse,
  CascadeDiscoveryService,
  CascadeDiscoveryResult,
} from "../types";
import { getPlatformClient } from "../platforms";

export class CascadeDiscoveryServiceImpl implements CascadeDiscoveryService {
  private integrationManager: IntegrationManagerClient;
  private configurationManager: ConfigurationManagerClient;
  private activationManager: ActivationManagerClient;

  constructor(
    integrationManagerUrl: string,
    configurationManagerUrl: string,
    activationManagerUrl: string,
    authToken: string
  ) {
    this.integrationManager = new IntegrationManagerClient(integrationManagerUrl, authToken);
    this.configurationManager = new ConfigurationManagerClient(configurationManagerUrl, authToken);
    this.activationManager = new ActivationManagerClient(activationManagerUrl, authToken);
  }

  async runFullDiscovery(request: HostPlatformDiscoveryRequest): Promise<CascadeDiscoveryResult> {
    const platform = request.platform;
    const client = getPlatformClient(platform, request.credentials);

    if (!client) {
      throw new Error(`Unsupported platform: ${platform}`);
    }

    // Validate credentials first
    const valid = await client.validateCredentials(request.credentials);
    if (!valid) {
      throw new Error(`Invalid credentials for platform: ${platform}`);
    }

    // Step 1: Discover tools from host platform
    const discoveryResponse = await client.discoverTools(request);

    // Step 2: For each discovered tool, explore and import
    const imported: ToolImportResponse[] = [];
    const failed: Array<{ toolId: string; error: string }> = [];

    for (const tool of discoveryResponse.tools) {
      try {
        // Explore tool capabilities in detail
        const details = await client.getToolDetails(tool.id, request.credentials);
        const toolToImport = details || tool;

        // Import into Spine Network
        const importResult = await this.importTool({
          tenantId: request.tenantId,
          toolId: toolToImport.id,
          platform,
          config: toolToImport.config,
        });

        if (importResult.success) {
          imported.push(importResult);
        } else {
          failed.push({
            toolId: tool.id,
            error: importResult.errors?.join(", ") || "Import failed",
          });
        }
      } catch (error) {
        failed.push({
          toolId: tool.id,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    return {
      tenantId: request.tenantId,
      platform,
      discovered: discoveryResponse.tools,
      imported,
      failed,
      totalDiscovered: discoveryResponse.tools.length,
      totalImported: imported.length,
      totalFailed: failed.length,
    };
  }

  async discoverAndImport(request: ToolImportRequest): Promise<ToolImportResponse> {
    return this.importTool(request);
  }

  async listDiscoveredTools(tenantId: string, platform?: HostPlatform): Promise<DiscoveredTool[]> {
    // Fetch from Integration Manager's discovered tools store
    return this.integrationManager.listDiscoveredTools(tenantId, platform);
  }

  private async importTool(request: ToolImportRequest): Promise<ToolImportResponse> {
    try {
      // Step 1: Register with Integration Manager (creates discovered tool entry)
      const integrationResult = await this.integrationManager.registerDiscoveredTool({
        tenantId: request.tenantId,
        toolId: request.toolId,
        platform: request.platform,
        config: request.config,
      });

      if (!integrationResult.success) {
        return {
          success: false,
          errors: integrationResult.errors || ["Integration Manager registration failed"],
        };
      }

      // Step 2: Configure via Configuration Manager
      const configResult = await this.configurationManager.configureTool({
        tenantId: request.tenantId,
        connectorId: integrationResult.connectorId || request.toolId,
        config: request.config,
      });

      if (!configResult.success) {
        return {
          success: false,
          errors: configResult.errors || ["Configuration Manager failed"],
        };
      }

      // Step 3: Activate via Activation Manager (starts marketplace installation flow)
      const activationResult = await this.activationManager.startActivation({
        tenantId: request.tenantId,
        connectorId: integrationResult.connectorId || request.toolId,
        channel: request.platform,
        externalInstallationId: request.toolId,
        requestedScopes: this.extractScopes(request.config),
        returnUrl: `${process.env.FRONTEND_URL}/connector-tray`,
      });

      if (!activationResult.success) {
        return {
          success: false,
          connectorId: integrationResult.connectorId,
          errors: activationResult.errors || ["Activation Manager failed"],
        };
      }

      return {
        success: true,
        connectorId: integrationResult.connectorId,
        bindingId: configResult.bindingId,
        installationId: activationResult.installationId,
      };
    } catch (error) {
      return {
        success: false,
        errors: [error instanceof Error ? error.message : "Unknown error"],
      };
    }
  }

  private extractScopes(config: Record<string, unknown>): string[] {
    const scopes = config.scopes || config.requested_scopes || config.permissions;
    if (Array.isArray(scopes)) return scopes as string[];
    if (typeof scopes === "string") return scopes.split(",").map((s) => s.trim());
    return [];
  }
}

// Client classes for communicating with the three managers

class IntegrationManagerClient {
  constructor(
    private baseUrl: string,
    private authToken: string
  ) {}

  async registerDiscoveredTool(params: {
    tenantId: string;
    toolId: string;
    platform: string;
    config: Record<string, unknown>;
  }): Promise<{ success: boolean; connectorId?: string; errors?: string[] }> {
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/integrations/discover`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
          "x-tenant-id": params.tenantId,
        },
        body: JSON.stringify({
          toolId: params.toolId,
          platform: params.platform,
          config: params.config,
        }),
      });

      const data = await response.json();
      return {
        success: response.ok && data.success,
        connectorId: data.connectorId,
        errors: data.errors,
      };
    } catch (error) {
      return { success: false, errors: [error instanceof Error ? error.message : "Network error"] };
    }
  }

  async listDiscoveredTools(tenantId: string, platform?: string): Promise<DiscoveredTool[]> {
    try {
      const url = new URL(`${this.baseUrl}/api/v1/integrations/tools`);
      url.searchParams.set("tenantId", tenantId);
      if (platform) url.searchParams.set("platform", platform);

      const response = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) return [];
      const data = await response.json();
      return data.tools || data.data || [];
    } catch {
      return [];
    }
  }
}

class ConfigurationManagerClient {
  constructor(
    private baseUrl: string,
    private authToken: string
  ) {}

  async configureTool(params: {
    tenantId: string;
    connectorId: string;
    config: Record<string, unknown>;
  }): Promise<{ success: boolean; bindingId?: string; errors?: string[] }> {
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/providers/configure`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
          "x-tenant-id": params.tenantId,
        },
        body: JSON.stringify({
          connectorId: params.connectorId,
          config: params.config,
        }),
      });

      const data = await response.json();
      return {
        success: response.ok && data.success,
        bindingId: data.bindingId,
        errors: data.errors,
      };
    } catch (error) {
      return { success: false, errors: [error instanceof Error ? error.message : "Network error"] };
    }
  }
}

class ActivationManagerClient {
  constructor(
    private baseUrl: string,
    private authToken: string
  ) {}

  async startActivation(params: {
    tenantId: string;
    connectorId: string;
    channel: string;
    externalInstallationId: string;
    requestedScopes: string[];
    returnUrl: string;
  }): Promise<{ success: boolean; installationId?: string; errors?: string[] }> {
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/marketplace/installations`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
          "x-tenant-id": params.tenantId,
        },
        body: JSON.stringify({
          channel: params.channel as string,
          externalInstallationId: params.externalInstallationId,
          requestedScopes: params.requestedScopes,
          returnUrl: params.returnUrl,
        }),
      });

      const data = await response.json();
      return {
        success: response.ok && data.installationAttemptId,
        installationId: data.installationAttemptId,
        errors: data.error ? [data.error] : undefined,
      };
    } catch (error) {
      return { success: false, errors: [error instanceof Error ? error.message : "Network error"] };
    }
  }
}
