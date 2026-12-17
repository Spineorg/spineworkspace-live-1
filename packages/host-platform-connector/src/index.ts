/**
 * @spineworkspace/host-platform-connector — Host Platform Discovery
 *
 * The missing piece for cascade discovery. Connects to host platforms
 * (ChatGPT, Claude, etc.) to discover their connected tools and import
 * them into the Spine Network.
 */

// Types
export type {
  HostPlatform,
  HostPlatformCredentials,
  DiscoveredTool,
  DiscoveredCapability,
  HostPlatformDiscoveryRequest,
  DiscoveryOptions,
  HostPlatformDiscoveryResponse,
  DiscoveryError,
  ToolImportRequest,
  ToolImportResponse,
  HostPlatformClient,
  HostPlatformRegistry,
  CascadeDiscoveryService,
  CascadeDiscoveryResult,
} from "./types";

// Platform clients
export {
  ChatGPTPlatformClient,
  ClaudePlatformClient,
  getPlatformClient,
  hostPlatformRegistry,
  registerBuiltinPlatforms,
} from "./platforms";

// Services
export { CascadeDiscoveryServiceImpl } from "./services/cascade-discovery";
