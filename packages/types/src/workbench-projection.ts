/**
 * Workbench propagation contract.
 *
 * Spine Fabric is the hub: canonical business state and relationships.
 * Projections are spokes. Gateway is the access and routing boundary.
 * Governance is its own authority for policy and consequences.
 *
 * Events propagate verified change. Commands govern consequential work.
 * A projection notice names the views the Projection Engine affected.
 * It never carries entity rows, and a provider sync cannot author it.
 */

export const WORKBENCH_ARCHITECTURE_PHRASE =
  "Spine is the hub, projections are the spokes, events propagate verified change, and commands govern consequential work." as const;

export const WORKBENCH_HUB = "spine-fabric" as const;
export const GATEWAY_AUTHORITY = "access-boundary" as const;
export const GOVERNANCE_AUTHORITY = "policy-and-consequences" as const;

/** Read path. The workbench is the last step and never reads Spine tables. */
export const WORKBENCH_READ_PATH = [
  "sources",
  "loader-normalizer",
  "pipeline",
  "spine-fabric",
  "canonical-outbox",
  "projection-engine",
  "materialized-projection-store",
  "projection-service",
  "workbench",
] as const;

/** Consequential work stays a command until readback is reconciled. */
export const WORKBENCH_COMMAND_PATH = [
  "workbench",
  "spine-context",
  "capability",
  "governance",
  "approval",
  "hermes",
  "source",
  "readback",
  "reconciliation",
  "pipeline",
  "spine",
  "event",
  "projection-refresh",
] as const;

/** Request/response. These are not loose queue messages. */
export const DIRECT_REQUEST_INTERACTIONS = [
  "reads needed immediately",
  "capability resolution",
  "policy checks",
  "approvals",
  "command preparation",
] as const;

/** What an event may propagate. Not every interaction is an event. */
export const EVENT_DRIVEN_INTERACTIONS = [
  "ingestion",
  "projection invalidation/rebuild",
  "signals",
  "continuity updates",
  "audit/evidence",
  "reconciliation",
  "live UI refresh",
] as const;

/**
 * Semantic events around a verified command lifecycle.
 * These describe what happened. They do not replace the command,
 * and they are not a full event-sourced log.
 */
export const WORKBENCH_LIFECYCLE_EVENTS = [
  "action.proposed",
  "action.approved",
  "execution.dispatched",
  "provider.acknowledged",
  "execution.reconciling",
  "execution.reconciled",
  "spine.promoted",
  "projection.updated",
] as const;

export type WorkbenchLifecycleEventName = (typeof WORKBENCH_LIFECYCLE_EVENTS)[number];

/**
 * The only notice that may ask a view to re-read.
 * `affectedProjectionIds` is chosen by the Projection Engine.
 */
export interface ProjectionUpdatedNotice {
  eventType: "projection.updated";
  tenantId: string;
  affectedProjectionIds: readonly string[];
  occurredAt: string;
}

export function projectionUpdatedNotice(input: {
  tenantId: string;
  affectedProjectionIds: readonly string[];
  occurredAt: string;
}): ProjectionUpdatedNotice | null {
  const tenantId = input.tenantId.trim();
  const affectedProjectionIds = [
    ...new Set(input.affectedProjectionIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ];
  const occurredMs = Date.parse(input.occurredAt);
  if (!tenantId || affectedProjectionIds.length === 0 || !Number.isFinite(occurredMs)) return null;
  return {
    eventType: "projection.updated",
    tenantId,
    affectedProjectionIds,
    occurredAt: new Date(occurredMs).toISOString(),
  };
}

export function workbenchProjectionInitFrame(tenantId: string, connectedAt: string): string {
  return `event: init\ndata: ${JSON.stringify({
    status: "connected",
    tenant_id: tenantId,
    timestamp: connectedAt,
    stream_protocol: "SSE/v1",
    authority: GATEWAY_AUTHORITY,
    hub: WORKBENCH_HUB,
    delivery: "event",
  })}\n\n`;
}

/** Forward a notice the Projection Engine already authored. No entity rows. */
export function workbenchProjectionSseFrame(notice: ProjectionUpdatedNotice): string {
  return `event: sync\ndata: ${JSON.stringify({
    eventType: notice.eventType,
    affectedProjectionIds: notice.affectedProjectionIds,
    occurredAt: notice.occurredAt,
    tenant_id: notice.tenantId,
    operation: "invalidate",
  })}\n\n`;
}

/**
 * A view re-reads only when the engine named that projection.
 * Provider sync, pings, and the initial access frame do not.
 */
export function workbenchProjectionEventRequiresReread(
  projectionId: string,
  type: string,
  data?: { eventType?: string; affectedProjectionIds?: readonly string[]; initial?: boolean }
): boolean {
  if (!projectionId || data?.initial === true) return false;
  if (type !== "sync" && type !== "invalidation") return false;
  if (data?.eventType !== "projection.updated") return false;
  return data.affectedProjectionIds?.includes(projectionId) === true;
}
