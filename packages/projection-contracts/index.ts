/**
 * @spineworkspace/projection-contracts
 *
 * Canonical types for the Projection Engine and Workbench command bus.
 *
 * These types define the contract between the platform Projection Engine and
 * every surface (platform Workbench, MCP channel fallback, plugin host) that
 * consumes projections or issues commands. No surface should define these
 * types locally — import from this package.
 *
 * Promoted from iw-spine-network-mcp runtime-contracts.ts (Phase 1 audit).
 */

// Invalidation, freshness, lineage, source-conflict and canonical-write
// authority contracts. Re-exported here so every surface imports one package.
export * from "./invalidation";

// Promotion queue, triage outcomes, raw-capture receipt and the gate that
// decides whether a candidate may reach canonical truth.
export * from "./promotion";
export * from "./access-tier";

// Per-domain coverage, owner-reported freshness, context_hash, expires_at and
// confidence: the one response shape the Platform Board and Activation Hub read.
export * from "./domain-projection";
export * from "./coverage-readiness";

// ---------------------------------------------------------------------------
// Projection events
// ---------------------------------------------------------------------------

export type ProjectionOperation =
  | "snapshot"
  | "insert"
  | "update"
  | "remove"
  | "invalidate"
  | "rehydrate";

export type ProjectionChannel =
  | "projection.snapshot"
  | "projection.update"
  | "projection.invalidation"
  | "execution.outcome"
  | "notification.event"
  | "twin.stream"
  | "command"
  | "query"
  | "approval"
  | "presence";

export interface ProjectionEvent<T = unknown> {
  eventId: string;
  eventType: string;
  projectionId: string;
  projectionVersion: string;
  tenantId: string;
  workspaceId: string;
  userId?: string;
  sequence: number;
  occurredAt: string;
  operation: ProjectionOperation;
  entityType?: string;
  entityId?: string;
  payload: T;
  traceId: string;
}

// ---------------------------------------------------------------------------
// Workbench commands
// ---------------------------------------------------------------------------

export interface WorkbenchCommandTarget {
  entityType: string;
  entityId: string;
}

export interface WorkbenchCommand<T = unknown> {
  commandId: string;
  commandType: string;
  tenantId: string;
  workspaceId: string;
  userId: string;
  projectionId: string;
  target?: WorkbenchCommandTarget;
  payload: T;
  idempotencyKey: string;
  expectedVersion?: string;
  traceId: string;
  issuedAt: string;
}

// ---------------------------------------------------------------------------
// Projection delivery
// ---------------------------------------------------------------------------

export type ProjectionDeliveryStatus =
  | "applied"
  | "duplicate"
  | "unauthorized"
  | "stale-gap"
  | "invalid-sequence";

export interface ProjectionDeliveryResult {
  status: ProjectionDeliveryStatus;
  projectionId: string;
  eventId: string;
  rehydrateRequired: boolean;
}

export interface ProjectionCursor {
  projectionId: string;
  projectionVersion: string;
  lastSequence: number;
  stale: boolean;
  updatedAt: number;
}

export type CommandStatus = "queued" | "sent" | "applied" | "rejected";

export interface CommandJournalEntry {
  commandId: string;
  commandType: string;
  projectionId: string;
  traceId: string;
  idempotencyKey: string;
  status: CommandStatus;
  issuedAt: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Workspace discovery projection
//
// The first browser read: GET /api/v1/workspace/discovery
// Returned by the platform Gateway and consumed by every surface.
// ---------------------------------------------------------------------------

export type WorkspaceRole = "owner" | "admin" | "member" | "analyst" | "guest";

export type EntitlementLevel = "none" | "starter" | "growth" | "enterprise" | "unknown";

export interface WorkspaceCapability {
  id: string;
  /** Human-readable label. */
  label: string;
  /** Whether the acting user may access this capability. */
  enabled: boolean;
  /** Why it is disabled, if applicable. */
  reason?: "entitlement" | "role" | "feature-flag" | "maintenance";
}

export interface WorkspaceConnectorSummary {
  provider: string;
  status: "connected" | "error" | "revoked" | "not-connected";
  /** Whether this connection is eligible for One Auth reuse. Not reported by every source. */
  reuseEligible?: boolean;
  lastSyncAt?: string | null;
}

export interface WorkspaceDiscoveryProjection {
  /** Schema version — consumers must reject unknown major versions. */
  schemaVersion: "1.0";
  tenantId: string;
  workspaceId: string;
  /** The resolved canonical user id from Clerk + Gateway. */
  userId: string;
  role: WorkspaceRole;
  profile: string;
  entitlement: EntitlementLevel;
  /**
   * Health of the sources behind this projection, as the Gateway resolved
   * it. Absent when the Gateway did not report it. `degraded`/`partial`
   * mean some sources could not be resolved — never that the workspace is
   * empty.
   */
  state?: "ready" | "partial" | "degraded" | "pending";
  /** Sources that could not be resolved, keyed by source. Present only when state is not "ready". */
  errors?: Record<string, string>;
  /** Ordered navigation items the Workbench should render. */
  navigation: WorkspaceNavigationItem[];
  capabilities: WorkspaceCapability[];
  /** Per-provider connections the Gateway resolved. Confirmed-empty when present and empty. */
  connectors: WorkspaceConnectorSummary[];
  /**
   * Connector counts the Gateway resolved. `errors.connectors` alongside
   * these counts means the sources were unavailable — distinct from a
   * confirmed-empty `connectors` list.
   */
  connectorCounts?: {
    available: number;
    connected: number;
    degraded: number;
    syncRunning: number;
  };
  /** ISO-8601 — consumer must not cache past this time. */
  freshUntil: string;
  /** Projection sequence number for event-stream continuity. */
  sequence: number;
  traceId: string;
}

export interface WorkspaceNavigationItem {
  id: string;
  label: string;
  href: string;
  /** lucide-react icon name — surfaces resolve the component. */
  icon: string;
  /** Profiles that may see this item. Empty = all profiles. */
  profiles: string[];
  enabled: boolean;
  badge?: number | null;
}

// ---------------------------------------------------------------------------
// Runtime utilities (no Node.js built-ins — safe in browser and edge)
// ---------------------------------------------------------------------------

function randomToken(): string {
  const safeCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (safeCrypto?.randomUUID) return safeCrypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRuntimeId(prefix: string): string {
  return `${prefix}-${randomToken()}`;
}

export function createTraceId(): string {
  return createRuntimeId("trace");
}

export function createIdempotencyKey(
  commandType: string,
  projectionId: string,
  userId: string
): string {
  return `${commandType}:${projectionId}:${userId}:${randomToken()}`;
}
