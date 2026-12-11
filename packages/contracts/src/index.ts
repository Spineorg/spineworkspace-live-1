/**
 * @spineworkspace/contracts — Frozen Integration Contracts
 *
 * This package contains the canonical contracts that both frontend (Codex)
 * and backend (Hermes) build against. Version is frozen; changes require
 * contract version bump.
 *
 * Version: 1.0.0
 */

// Surface contracts
export * from "./surfaces/types";
export * from "./surfaces/platform";
export * from "./surfaces/admin";
export * from "./surfaces/iw-spine-network";
export * from "./surfaces/index";

// Projection contracts
export * from "./projections";

// Command contracts
export * from "./commands";

// Event contracts
export * from "./events";

// Capability contracts
export * from "./capabilities";

// Platform evidence + shell bindings
export * from "./platform";
export * from "./universal-provisioning";
export * from "./mcp-provisioning";
export * from "./approval-workflow";
export * from "./governance-console";

// Tenant MCP Pool configuration
export * from "./tenant-mcp-pool";
export * from "./mcp-effective-tools";

// MCP Project Configuration (tenant-scoped MCP pools)
export * from "./mcp-project-config";

// Availability contracts
export * from "./availability";

// Auth handoff (marketing return= → app session)
export * from "./auth/return-to";

// Error contracts
export * from "./errors";

// Runtime status contracts
export * from "./runtime-status";

// Re-export commonly used types from types.ts
export type {
  SurfaceBackendContract,
  SurfaceCommand,
  SurfaceRuntime,
  SurfaceEventRef,
  SurfaceEventSubscription,
  SurfaceScope,
  SurfaceAvailability,
} from "./surfaces/types";

// Re-export projection types
export type {
  SharedWorkbenchProjection,
  ProjectedEntity,
  ProjectedRelationship,
  ProjectedEvent,
  KnowledgeReference,
  MemoryReference,
  ResolvedCapability,
  CapabilityAvailability,
  ApprovalReference,
  ActiveContextBundle,
  LegacyActiveContextBundleV1,
  AvailabilityGraph,
  ConnectorAvailability,
  ServiceAvailability,
  ProjectionProvenance,
  ProjectionMetadata,
} from "./projections";

// Re-export command types
export type {
  WorkbenchCommand,
  CommandMetadata,
  CommandAcknowledgement,
  CommandOutcome,
  CommandError,
} from "./commands";

// Re-export event types
export type {
  ProjectionEvent,
  EventSubscription,
  EventPublication,
  EventEnvelope,
  EventMetadata,
} from "./events";

// Re-export capability types
export type {
  CapabilityContract,
  CapabilityCategory,
  CapabilityBinding,
  CapabilityRequirement,
  CapabilityRoleMatrix,
  CapabilityConnectorMatrix,
  CapabilityPolicyMatrix,
} from "./capabilities";

// Re-export availability types
export type {
  AvailabilityState,
  AvailabilityContract,
  DegradationDetails,
  AvailabilitySnapshot,
} from "./availability";

// Re-export error types
export type { ErrorContract, ErrorCategory, ErrorCode } from "./errors";

export { ErrorCodes, createError } from "./errors";

// Re-export runtime status types
export type {
  ServiceStatus,
  RuntimeStatusContract,
  HealthCheck,
  RuntimeMetrics,
  IncidentSummary,
} from "./runtime-status";
// Workspace discovery contracts
export * from "./workspace-discovery";

// Marketplace installation contracts
export * from "./marketplace/installation";

// Owner-scoped intent only; provider authorization is verified at runtime.
export * from "./managed-connections";

// Workspace-owned provider installations brokered by Vercel Connect.
export * from "./organization-installations";

// One connection identity across ownership modes (platform- and host-managed).
export * from "./connection-registry";
// Stage-by-stage revocation evidence (Spine access, broker account, provider credential).
export * from "./connection-revocation";
export * from "./connection-state";

// Spine compounding loop (context → propose → HITL → execute → reconcile)
export * from "./spine/compounding-loop";
export * from "./spine/truth-shape";
export * from "./spine/mcp-continuity-affinity";

// Infrastructure ports (substrate adapters — no Cloudflare imports in this package)
export * from "./infrastructure";

// Role-to-Twin Capability Pairings & Workflow DAGs
export * from "./platform/role-twin-pairing";
export * from "./pipeline-console";

export * from "./context-graph";

export * from "./control-console";
export * from "./developer-console";

export * from "./intelligence-console";
export * from "./configuration-lifecycle";
export * from "./mcp-discovery";
export * from "./personal-activation";
export * from "./continuity-console";
export * from "./operator-reconciliation";

export * from "./access-grants";
export * from "./registry-console";
export * from "./api-keys";
export * from "./domain-roles";
export * from "./twin-domain-context";

export * from "./personal-continuity";

// Build and deployment markers (ADR-2026-11-26-02)
export * from "./build-marker";

// Shared Platform Runtime Projection & Marketplace Provenance Contract
export * from "./platform-runtime";
export * from "./agent-registry";
export * from "./data-quality";
