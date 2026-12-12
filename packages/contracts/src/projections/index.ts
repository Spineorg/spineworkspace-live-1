/**
 * Projection Contract — Shared Workbench Projection
 *
 * The canonical projection shape returned by the Projection Engine.
 * Version: 1.0.0
 *
 * ── Contract relationship (frozen) ──────────────────────────────────────────
 * `SharedWorkbenchProjection` is the internal runtime/composition model.
 * `WorkbenchProjection` (see ./workbench-projection) is the versioned,
 * browser-safe, user-facing API contract.
 *
 * Every WorkbenchProjection must be deterministically derived from a
 * SharedWorkbenchProjection or equivalent canonical context bundle.
 * Pattern: internal model → public DTO (projection mapper / redaction layer).
 * The two contracts do not evolve independently — see the projection mapper
 * and its mapping tests.
 * ───────────────────────────────────────────────────────────────────────────
 */

import type { ActiveContextBundle } from "@spineworkspace/context-contracts";

export type { ActiveContextBundle } from "@spineworkspace/context-contracts";
export { ACTIVE_CONTEXT_CONTRACT_VERSION } from "@spineworkspace/context-contracts";

export interface SharedWorkbenchProjection {
  /** Projection identifier */
  projectionId: string;

  /** Projection version */
  projectionVersion: string;

  /** Contract version for compatibility */
  contractVersion: string;

  /** Tenant isolation */
  tenantId: string;

  /** Workspace isolation */
  workspaceId: string;

  /** User context */
  userId: string;

  /** Projected entities */
  entities: ProjectedEntity[];

  /** Relationships between entities */
  relationships: ProjectedRelationship[];

  /** Timeline of events */
  timeline: ProjectedEvent[];

  /** Knowledge references */
  knowledge: KnowledgeReference[];

  /** Memory references */
  memory: MemoryReference[];

  /** Resolved capabilities available to this user */
  capabilities: ResolvedCapability[];

  /** Pending approvals */
  approvals: ApprovalReference[];

  /** Active context bundle for Twin/L2 */
  activeContext: ActiveContextBundle;

  /** Capability availability graph */
  availability: AvailabilityGraph;

  /** Projection provenance */
  provenance: ProjectionProvenance;

  /** Projection metadata */
  metadata: ProjectionMetadata;
}

export interface ProjectedEntity {
  entityId: string;
  entityType: string;
  fields: Record<string, unknown>;
  displayName?: string;
  icon?: string;
  permissions?: string[];
}

export interface ProjectedRelationship {
  relationshipId: string;
  sourceEntityId: string;
  targetEntityId: string;
  relationshipType: string;
  fields?: Record<string, unknown>;
}

export interface ProjectedEvent {
  eventId: string;
  eventType: string;
  timestamp: string;
  entityId?: string;
  entityType?: string;
  payload?: Record<string, unknown>;
  severity?: "info" | "warning" | "error" | "critical";
}

export interface KnowledgeReference {
  knowledgeId: string;
  title: string;
  type: "document" | "chunk" | "entity" | "evidence";
  relevanceScore?: number;
}

export interface MemoryReference {
  memoryId: string;
  type: "item" | "candidate" | "promotion" | "episode";
  summary: string;
  confidence?: number;
}

export interface ResolvedCapability {
  capabilityId: string;
  capabilityVersion: string;
  name: string;
  description?: string;
  availability: CapabilityAvailability;
  requiredAuthority: "user" | "manager" | "admin" | "human_approval";
  governanceRequired: boolean;
}

export type CapabilityAvailability = "available" | "degraded" | "unavailable" | "pending_approval";

export interface ApprovalReference {
  approvalId: string;
  entityId: string;
  entityType: string;
  status: "pending" | "approved" | "rejected" | "expired";
  requestedAt: string;
  requiredAuthority: "user" | "manager" | "admin" | "human_approval";
}

/** @deprecated Use ActiveContextBundle from @spineworkspace/context-contracts. */
export interface LegacyActiveContextBundleV1 {
  contextId: string;
  contextVersion: string;
  relevantEntities: string[];
  relevantEvents: string[];
  relevantKnowledge: string[];
  relevantMemory: string[];
  twinProposals?: string[];
  generatedAt: string;
}

export interface AvailabilityGraph {
  capabilities: Map<string, CapabilityAvailability>;
  connectors: Map<string, ConnectorAvailability>;
  services: Map<string, ServiceAvailability>;
}

export type ConnectorAvailability = "healthy" | "degraded" | "unhealthy" | "unknown";
export type ServiceAvailability = "operational" | "degraded" | "down" | "maintenance";

export interface ProjectionProvenance {
  compiledAt: string;
  compiledBy: string;
  sourceEvents: string[];
  schemaVersions: Record<string, string>;
  traceId: string;
}

export interface ProjectionMetadata {
  cursor?: string;
  sequence: number;
  totalEntities: number;
  totalRelationships: number;
  totalTimelineEvents: number;
  fingerprint: string;
}

// Workbench Visual Contract — testable UX invariants for SpineWorkspace surfaces.
// See ./visual-contract for the full doctrine and structured vision-review output.
export * from "./visual-contract";

// Canonical WorkbenchProjection — the compiled screen contract every Workbench
// screen renders from. See ./workbench-projection for the full contract.
export * from "./workbench-projection";
