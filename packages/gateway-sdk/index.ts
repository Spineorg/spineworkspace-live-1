export {
  getUser,
  getOrganization,
  getUserRole,
  getConnectedApps,
  hydrateEntity360,
  searchMemory,
  addMemory,
} from "./client";

export type {
  GatewayUser,
  GatewayOrganization,
  GatewayUserRole,
  GatewayConnectedApp,
  GatewayEntity360,
  GatewayMemoryEntry,
} from "./types";

// Canonical IW Spine Tools contract — 19 public tools, frozen.
export { IW_SPINE_TOOL_NAMES, IW_SPINE_TOOLS } from "./spine-tools";
export type { IwSpineToolName, SpineToolDescriptor } from "./spine-tools";
