/**
 * IW-Spine-Network Surface Contract
 *
 * Nav ID: iw-spine-network
 * Route: /app/platform/spine-network
 * Projection ID: platform.spine-network
 * Version: 1.0.0
 * Distribution: MCP marketplace only; no separate plugin package.
 * Host surface: ChatGPT gets a thin IW overlay; other clients use the browser Workbench.
 */

import { SurfaceBackendContract } from "./types";

export const iwSpineNetworkSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",

  navId: "iw-spine-network",
  route: "/app/platform/spine-network",
  label: "IW-Spine-Network",

  projectionId: "platform.spine-network",
  projectionVersion: "1.0.0",

  primaryEntityType: "spine_network_client",
  primaryTable: "spine_network_clients",

  supportingTables: [
    "spine_network_client_types",
    "spine_network_installations",
    "spine_network_endpoints",
    "spine_network_packages",
    "spine_network_versions",
    "spine_network_scopes",
    "spine_network_sessions",
    "spine_network_usage",
    "spine_network_health",
    "spine_network_events",
    "spine_network_capability_bindings",
  ],

  readMode: "projection",

  commands: [
    {
      commandId: "spine-network.register-client",
      commandVersion: "1.0.0",
      capabilityId: "spine-network.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "spine-network.change-scopes",
      commandVersion: "1.0.0",
      capabilityId: "spine-network.manage-scopes",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "spine-network.revoke-session",
      commandVersion: "1.0.0",
      capabilityId: "spine-network.revoke",
      authority: "admin",
      governanceRequired: true,
    },
  ],

  runtime: {
    queue: "spine-network-runtime",

    publishEvents: [
      {
        eventType: "spine-network.client.registered",
        version: "1.0.0",
      },
      {
        eventType: "spine-network.installation.completed",
        version: "1.0.0",
      },
      {
        eventType: "spine-network.health.changed",
        version: "1.0.0",
      },
    ],

    consumeEvents: [
      {
        eventType: "capability.availability.changed",
        supportedVersions: ">=1.0.0 <2.0.0",
      },
      {
        eventType: "mcp.discovery.completed",
        supportedVersions: ">=1.0.0 <2.0.0",
      },
    ],

    idempotencyScope: "tenant:spine-network-client:command:idempotency-key",

    reprocessingPolicy: "governed",
  },

  availability: "mandatory",

  scope: {
    tenant: true,
    workspace: true,
    user: false,
    role: true,
    department: false,
  },
};
