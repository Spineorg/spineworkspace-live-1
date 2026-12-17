/**
 * Host Platform Connector — Base Types
 *
 * Defines the contract for discovering tools from host platforms (ChatGPT, Claude, etc.)
 * This is the missing piece for cascade discovery.
 */

export type HostPlatform = "chatgpt" | "claude" | "github" | "notion" | "coda";

export interface HostPlatformCredentials {
  platform: HostPlatform;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string[];
  workspaceId?: string;
  teamId?: string;
}

export interface DiscoveredTool {
  id: string;
  name: string;
  type: string;
  category: string;
  description?: string;
  iconUrl?: string;
  config: Record<string, unknown>;
  capabilities: DiscoveredCapability[];
  authType: "oauth" | "api_key" | "personal_access_token";
  isConnected: boolean;
  connectedAt?: string;
  metadata?: Record<string, unknown>;
}

export interface DiscoveredCapability {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface HostPlatformDiscoveryRequest {
  tenantId: string;
  platform: HostPlatform;
  credentials: HostPlatformCredentials;
  options?: DiscoveryOptions;
}

export interface DiscoveryOptions {
  includeDisabled?: boolean;
  includeMetadata?: boolean;
  maxTools?: number;
  filterCategories?: string[];
}

export interface HostPlatformDiscoveryResponse {
  tenantId: string;
  platform: HostPlatform;
  discoveredAt: string;
  tools: DiscoveredTool[];
  totalCount: number;
  errors?: DiscoveryError[];
}

export interface DiscoveryError {
  toolId?: string;
  code: string;
  message: string;
  severity: "warning" | "error";
}

export interface ToolImportRequest {
  tenantId: string;
  toolId: string;
  platform: HostPlatform;
  config: Record<string, unknown>;
  targetConnectorId?: string;
}

export interface ToolImportResponse {
  success: boolean;
  connectorId?: string;
  bindingId?: string;
  installationId?: string;
  errors?: string[];
}

export interface HostPlatformClient {
  /**
   * Discover all tools connected to the host platform
   */
  discoverTools(request: HostPlatformDiscoveryRequest): Promise<HostPlatformDiscoveryResponse>;

  /**
   * Get detailed info for a specific tool
   */
  getToolDetails(
    toolId: string,
    credentials: HostPlatformCredentials
  ): Promise<DiscoveredTool | null>;

  /**
   * Test if credentials are valid
   */
  validateCredentials(credentials: HostPlatformCredentials): Promise<boolean>;

  /**
   * Get the platform identifier
   */
  getPlatform(): HostPlatform;
}

export interface HostPlatformRegistry {
  register(platform: HostPlatform, client: HostPlatformClient): void;
  get(platform: HostPlatform): HostPlatformClient | undefined;
  getAll(): HostPlatformClient[];
}

export interface CascadeDiscoveryService {
  /**
   * Full cascade discovery: discover from host platform, explore, normalize, and import
   */
  runFullDiscovery(request: HostPlatformDiscoveryRequest): Promise<CascadeDiscoveryResult>;

  /**
   * Discover and import a specific tool
   */
  discoverAndImport(request: ToolImportRequest): Promise<ToolImportResponse>;

  /**
   * List previously discovered tools for a tenant
   */
  listDiscoveredTools(tenantId: string, platform?: HostPlatform): Promise<DiscoveredTool[]>;
}

export interface CascadeDiscoveryResult {
  tenantId: string;
  platform: HostPlatform;
  discovered: DiscoveredTool[];
  imported: ToolImportResponse[];
  failed: Array<{ toolId: string; error: string }>;
  totalDiscovered: number;
  totalImported: number;
  totalFailed: number;
}
