/**
 * Surface Contracts — All Platform and Admin Surfaces
 *
 * Version: 1.0.0
 * Namespace: platform.* for Platform surfaces, admin.* for Administration surfaces
 *
 * Architecture:
 * - Chat surface IS the Triage Hub (AI chat interface + brainstorming + memory)
 * - Spine Access Plane is the authorized continuity bundle for external consumers
 * - Every other surface is a managed capability or governance layer
 */

// Re-export types explicitly to avoid ambiguity
export type {
  SurfaceBackendContract,
  SurfaceCommand,
  SurfaceRuntime,
  SurfaceEventRef,
  SurfaceEventSubscription,
  SurfaceScope,
  SurfaceAvailability,
} from "./types";

// Re-export all platform surfaces
export {
  integrationManagerSurface,
  connectorMarketplaceSurface,
  activationHubSurface,
  capabilityManagerSurface,
  mcpPoolSurface,
  aiModelsSurface,
  knowledgeSurface,
  memoryContinuitySurface,
  automationSurface,
  pipelinesSurface,
  governanceSurface,
  observabilitySurface,
  platformSurfaces,
} from "./platform";

// Re-export all admin surfaces
export {
  organizationsSurface,
  usersSurface,
  rolesSurface,
  permissionsSurface,
  auditSurface,
  billingSurface,
  deploymentsSurface,
  apiKeysSurface,
  securitySurface,
  adminSurfaces,
} from "./admin";

// Re-export Chat/Triage Hub (primary AI communication boundary)
export { chatSurface, triageHubSurface } from "./chat";

// Re-export IW-Spine-Network (external access point)
export { iwSpineNetworkSurface } from "./iw-spine-network";

// Re-export Spine Access Plane (authorized continuity for external consumers)
export { spineAccessPlaneSurface } from "./spine-access-plane";

// Combined surfaces array for easy iteration
import { platformSurfaces } from "./platform";
import { adminSurfaces } from "./admin";
import { chatSurface } from "./chat";
import { iwSpineNetworkSurface } from "./iw-spine-network";
import { spineAccessPlaneSurface } from "./spine-access-plane";

export const allSurfaces = [
  chatSurface, // Chat/Triage Hub — primary entry point
  ...platformSurfaces.slice(0, 5), // Up to MCP Pool
  iwSpineNetworkSurface, // IW-Spine-Network after MCP Pool
  spineAccessPlaneSurface, // Spine Access Plane
  ...platformSurfaces.slice(5), // AI Models onwards
  ...adminSurfaces,
];

// Projection ID constants for easy reference
export const ProjectionIds = {
  // Platform (Chat/Triage Hub = primary)
  CHAT: "platform.chat",
  INTEGRATIONS: "platform.integrations",
  CONNECTOR_MARKETPLACE: "platform.connector-marketplace",
  ACTIVATION: "platform.activation",
  CAPABILITIES: "platform.capabilities",
  MCP_POOL: "platform.mcp-pool",
  SPINE_NETWORK: "platform.spine-network",
  SPINE_ACCESS_PLANE: "platform.spine-access-plane",
  AI_MODELS: "platform.ai-models",
  KNOWLEDGE: "platform.knowledge",
  MEMORY_CONTINUITY: "platform.memory-continuity",
  AUTOMATION: "platform.automation",
  PIPELINES: "platform.pipelines",
  GOVERNANCE: "platform.governance",
  OBSERVABILITY: "platform.observability",

  // Admin
  ORGANIZATIONS: "admin.organizations",
  USERS: "admin.users",
  ROLES: "admin.roles",
  PERMISSIONS: "admin.permissions",
  AUDIT: "admin.audit",
  BILLING: "admin.billing",
  DEPLOYMENTS: "admin.deployments",
  API_KEYS: "admin.api-keys",
  SECURITY: "admin.security",
} as const;

// Nav ID constants
export const NavIds = {
  // Platform (Chat/Triage Hub = primary)
  CHAT: "chat",
  INTEGRATION_MANAGER: "integration-manager",
  CONNECTOR_MARKETPLACE: "connector-marketplace",
  ACTIVATION_HUB: "activation-hub",
  CAPABILITY_MANAGER: "capability-manager",
  MCP_POOL: "mcp-pool",
  IW_SPINE_NETWORK: "iw-spine-network",
  SPINE_ACCESS_PLANE: "spine-access-plane",
  AI_MODELS: "ai-models",
  KNOWLEDGE: "knowledge",
  MEMORY_CONTINUITY: "memory-continuity",
  AUTOMATION: "automation",
  PIPELINES: "pipelines",
  GOVERNANCE: "governance",
  OBSERVABILITY: "observability",

  // Admin
  ORGANIZATIONS: "organizations",
  USERS: "users",
  ROLES: "roles",
  PERMISSIONS: "permissions",
  AUDIT: "audit",
  BILLING: "billing",
  DEPLOYMENTS: "deployments",
  API_KEYS: "api-keys",
  SECURITY: "security",
} as const;

// Route constants
export const Routes = {
  // Platform (Chat/Triage Hub = primary)
  CHAT: "/app/chat",
  INTEGRATION_MANAGER: "/app/platform/integrations",
  CONNECTOR_MARKETPLACE: "/app/platform/connector-marketplace",
  ACTIVATION_HUB: "/app/platform/activation",
  CAPABILITY_MANAGER: "/app/platform/capabilities",
  MCP_POOL: "/app/platform/mcp-pool",
  IW_SPINE_NETWORK: "/app/platform/spine-network",
  SPINE_ACCESS_PLANE: "/app/platform/spine-access-plane",
  AI_MODELS: "/app/platform/ai-models",
  KNOWLEDGE: "/app/platform/knowledge",
  MEMORY_CONTINUITY: "/app/platform/memory-continuity",
  AUTOMATION: "/app/platform/automation",
  PIPELINES: "/app/platform/pipelines",
  GOVERNANCE: "/app/platform/governance",
  OBSERVABILITY: "/app/platform/observability",

  // Admin
  ORGANIZATIONS: "/app/admin/organizations",
  USERS: "/app/admin/users",
  ROLES: "/app/admin/roles",
  PERMISSIONS: "/app/admin/permissions",
  AUDIT: "/app/admin/audit",
  BILLING: "/app/admin/billing",
  DEPLOYMENTS: "/app/admin/deployments",
  API_KEYS: "/app/admin/api-keys",
  SECURITY: "/app/admin/security",
} as const;
