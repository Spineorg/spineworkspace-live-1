/**
 * Projection invalidation, freshness and queued-execution eligibility.
 *
 * The Projection Engine owns the read models. This module owns the rule that
 * makes them trustworthy: every change that affects a projection invalidates
 * it, and a queued execution composed against a superseded projection is
 * re-evaluated before it may run.
 *
 * Storage is a port (`ProjectionStateStore`) so the same rules run against D1,
 * KV or a test fixture without the engine knowing which.
 */

import {
  deriveProjectionInvalidationKeys,
  evaluateProjectionFreshness,
  type ProjectionFreshness,
  type ProjectionInvalidationEvent,
  type ProjectionLineage,
} from "@spineworkspace/projection-contracts";

// ---------------------------------------------------------------------------
// State port
// ---------------------------------------------------------------------------

export interface ProjectionDescriptor {
  projectionId: string;
  tenantId: string;
  workspaceId: string | null;
  /** Canonical entity ids this projection embeds. Empty = tenant-wide. */
  entityIds: string[];
  /** Entity types this projection embeds. Empty = every type. */
  entityTypes: string[];
  /** TTL in ms. null = freshness driven only by invalidation. */
  ttlMs: number | null;
}

/**
 * The rebuildable snapshot a projection was last composed into. Mirrors the
 * canon `projection_snapshots` columns; a snapshot is cache, never truth.
 */
export interface ProjectionSnapshotMeta {
  projectionVersionId: string;
  /** Hash of the inputs the snapshot was composed from. */
  contextHash: string;
  /** Per-domain coverage; an unmet domain is reported `unmet`, never scored. */
  coverage: Record<string, "met" | "partial" | "unmet">;
  expiresAt: string | null;
}

export interface ProjectionStateRecord {
  descriptor: ProjectionDescriptor;
  /** Instant the projection's content was last composed from canonical truth. */
  composedAt: string | null;
  lineage: ProjectionLineage | null;
  /** Invalidations recorded since registration, newest last. */
  invalidations: ProjectionInvalidationEvent[];
  refreshedAt: string | null;
  snapshot?: ProjectionSnapshotMeta | null;
}

export interface ProjectionStateStore {
  get(projectionId: string): Promise<ProjectionStateRecord | null>;
  put(record: ProjectionStateRecord): Promise<void>;
  listByTenant(tenantId: string): Promise<ProjectionStateRecord[]>;
}

/** Bounded retention: freshness only needs the invalidations after `composedAt`. */
const MAX_RETAINED_INVALIDATIONS = 50;

// ---------------------------------------------------------------------------
// Scope matching
// ---------------------------------------------------------------------------

function eventEntityIds(event: ProjectionInvalidationEvent): string[] {
  const ids = new Set<string>();
  if (event.canonicalId) ids.add(event.canonicalId);
  if (event.entityId) ids.add(event.entityId);
  return [...ids];
}

/**
 * Whether an invalidation event supersedes a projection.
 *
 * A projection that declares no entity scope is tenant-wide and is affected by
 * every entity change in its tenant. A projection that declares scope is
 * affected only by changes inside it — plus every rule change (config, mapping,
 * permission), which alters how the projection was composed.
 */
export function projectionAffectedBy(
  descriptor: ProjectionDescriptor,
  event: ProjectionInvalidationEvent
): boolean {
  if (descriptor.tenantId !== event.tenantId) return false;

  if (
    event.workspaceId &&
    descriptor.workspaceId &&
    event.workspaceId !== descriptor.workspaceId
  ) {
    return false;
  }

  if (
    event.cause === "config" ||
    event.cause === "mapping" ||
    event.cause === "permission"
  ) {
    return true;
  }

  const ids = eventEntityIds(event);

  // Entity-scoped projection: only the entities it embeds matter. A sibling of
  // the same type is a different entity and does not supersede this projection.
  if (descriptor.entityIds.length > 0) {
    if (ids.length === 0) return true;
    return ids.some((id) => descriptor.entityIds.includes(id));
  }

  // Type-scoped projection: any change to an embedded type supersedes it.
  if (descriptor.entityTypes.length > 0) {
    if (!event.entityType) return true;
    return descriptor.entityTypes.includes(event.entityType);
  }

  // Tenant-wide projection.
  return true;
}

function freshUntilFor(descriptor: ProjectionDescriptor, composedAt: string | null): string | null {
  if (!composedAt || descriptor.ttlMs === null) return null;
  const composedMs = Date.parse(composedAt);
  if (!Number.isFinite(composedMs)) return null;
  return new Date(composedMs + descriptor.ttlMs).toISOString();
}

// ---------------------------------------------------------------------------
// Coordinator
// ---------------------------------------------------------------------------

export interface ProjectionInvalidationOutcome {
  eventId: string;
  keys: string[];
  affectedProjectionIds: string[];
  affectedCount: number;
  occurredAt: string;
}

export interface ProjectionFreshnessReport {
  projectionId: string;
  tenantId: string;
  freshness: ProjectionFreshness;
}

export interface MarkRefreshedInput {
  composedAt: string;
  lineage: ProjectionLineage | null;
  snapshot?: ProjectionSnapshotMeta | null;
}

export class ProjectionInvalidationCoordinator {
  constructor(private readonly store: ProjectionStateStore) {}

  /** Register a projection so invalidations can find it. Idempotent. */
  async register(descriptor: ProjectionDescriptor): Promise<ProjectionStateRecord> {
    const existing = await this.store.get(descriptor.projectionId);
    const record: ProjectionStateRecord = existing
      ? { ...existing, descriptor }
      : {
          descriptor,
          composedAt: null,
          lineage: null,
          invalidations: [],
          refreshedAt: null,
        };
    await this.store.put(record);
    return record;
  }

  /**
   * Record an invalidation and mark every affected projection stale.
   *
   * The event is retained on each affected projection, which is what lets a
   * later read answer "stale, as of T, superseded at U by cause C" instead of
   * only "stale".
   */
  async invalidate(
    event: ProjectionInvalidationEvent
  ): Promise<ProjectionInvalidationOutcome> {
    const keys = deriveProjectionInvalidationKeys(event);
    const records = await this.store.listByTenant(event.tenantId);
    const affected: string[] = [];

    for (const record of records) {
      if (!projectionAffectedBy(record.descriptor, event)) continue;
      const invalidations = [...record.invalidations, event].slice(
        -MAX_RETAINED_INVALIDATIONS
      );
      await this.store.put({ ...record, invalidations });
      affected.push(record.descriptor.projectionId);
    }

    return {
      eventId: event.eventId,
      keys,
      affectedProjectionIds: affected.sort(),
      affectedCount: affected.length,
      occurredAt: event.occurredAt,
    };
  }

  /** Freshness of one projection, with its as-of stamp and lineage. */
  async freshness(projectionId: string, now: Date = new Date()): Promise<ProjectionFreshness> {
    const record = await this.store.get(projectionId);
    if (!record) {
      return {
        state: "unknown",
        asOf: null,
        freshUntil: null,
        invalidatedAt: null,
        invalidatedBy: null,
        reason: "projection_not_registered",
        lineage: null,
      };
    }
    return evaluateProjectionFreshness({
      composedAt: record.composedAt,
      freshUntil: freshUntilFor(record.descriptor, record.composedAt),
      invalidations: record.invalidations,
      lineage: record.lineage,
      now,
    });
  }

  /**
   * Record that a projection was recomposed from canonical truth.
   *
   * Invalidations older than the new composition instant are dropped: they are
   * already reflected in the content, and keeping them would report a fresh
   * projection as stale forever.
   */
  async markRefreshed(
    projectionId: string,
    input: MarkRefreshedInput
  ): Promise<ProjectionStateRecord | null> {
    const record = await this.store.get(projectionId);
    if (!record) return null;

    const composedMs = Date.parse(input.composedAt);
    const invalidations = Number.isFinite(composedMs)
      ? record.invalidations.filter((event) => {
          const occurredMs = Date.parse(event.occurredAt);
          return Number.isFinite(occurredMs) && occurredMs > composedMs;
        })
      : record.invalidations;

    const next: ProjectionStateRecord = {
      ...record,
      composedAt: input.composedAt,
      lineage: input.lineage,
      invalidations,
      refreshedAt: input.composedAt,
    };
    await this.store.put(next);
    return next;
  }

  /** Every projection in a tenant that is not currently fresh. */
  async listStale(
    tenantId: string,
    now: Date = new Date()
  ): Promise<ProjectionFreshnessReport[]> {
    const records = await this.store.listByTenant(tenantId);
    const reports: ProjectionFreshnessReport[] = [];
    for (const record of records) {
      const freshness = evaluateProjectionFreshness({
        composedAt: record.composedAt,
        freshUntil: freshUntilFor(record.descriptor, record.composedAt),
        invalidations: record.invalidations,
        lineage: record.lineage,
        now,
      });
      if (freshness.state === "fresh") continue;
      reports.push({
        projectionId: record.descriptor.projectionId,
        tenantId,
        freshness,
      });
    }
    return reports.sort((left, right) =>
      left.projectionId.localeCompare(right.projectionId)
    );
  }
}

// ---------------------------------------------------------------------------
// Queued execution eligibility
// ---------------------------------------------------------------------------

export interface QueuedExecutionCandidate {
  executionId: string;
  tenantId: string;
  workspaceId: string | null;
  entityIds: string[];
  /** Projections the queued plan was composed against. */
  projectionIds: string[];
  planHash: string;
  queuedAt: string;
}

export type ExecutionEligibilityState = "eligible" | "blocked";

export type ExecutionEligibilityReason =
  | "PROJECTION_STALE"
  | "PROJECTION_UNKNOWN"
  | "NO_PROJECTION_BOUND";

export interface ExecutionEligibilityDecision {
  executionId: string;
  state: ExecutionEligibilityState;
  reasons: ExecutionEligibilityReason[];
  /** Projections that must be recomposed before the plan may run. */
  staleProjectionIds: string[];
  evaluatedAt: string;
}

/**
 * Re-evaluate queued execution eligibility against current projection state.
 *
 * A queued plan is a decision made against a specific projection. If that
 * projection has been superseded, the plan's premise is gone and it must not
 * run on the strength of its original approval. A plan bound to no projection
 * cannot be proven current, so it is blocked rather than assumed safe.
 */
export async function evaluateQueuedExecutionEligibility(
  coordinator: ProjectionInvalidationCoordinator,
  candidates: readonly QueuedExecutionCandidate[],
  now: Date = new Date()
): Promise<ExecutionEligibilityDecision[]> {
  const decisions: ExecutionEligibilityDecision[] = [];

  for (const candidate of candidates) {
    const reasons = new Set<ExecutionEligibilityReason>();
    const staleProjectionIds: string[] = [];

    if (candidate.projectionIds.length === 0) {
      reasons.add("NO_PROJECTION_BOUND");
    }

    for (const projectionId of candidate.projectionIds) {
      const freshness = await coordinator.freshness(projectionId, now);
      if (freshness.state === "fresh") continue;
      staleProjectionIds.push(projectionId);
      reasons.add(
        freshness.state === "unknown" ? "PROJECTION_UNKNOWN" : "PROJECTION_STALE"
      );
    }

    decisions.push({
      executionId: candidate.executionId,
      state: reasons.size === 0 ? "eligible" : "blocked",
      reasons: [...reasons].sort(),
      staleProjectionIds: staleProjectionIds.sort(),
      evaluatedAt: now.toISOString(),
    });
  }

  return decisions;
}
