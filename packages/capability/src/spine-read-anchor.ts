import type { D1Like } from "./d1-stores";

/**
 * Entity types a Spine-native read capability's materialized surface covers.
 * This is the producer-side contract for the `spine_read_cache` anchor
 * (migration d1/021): when a materializing plane lands entity rows for one of
 * these types, the read surfaces listed here have been materially served by
 * that pass.
 *
 * Conservative by construction — an entity type only maps to a capability
 * whose read surface it actually backs. Connector vocabulary that does not
 * appear here never stamps an anchor.
 */
export const SPINE_READ_ENTITY_COVERAGE: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    account: ["crm.account.read"],
    deal: ["crm.opportunity.read"],
    opportunity: ["crm.opportunity.read"],
    ticket: ["support.ticket.read"],
    task: ["crm.task.read"],
    email: ["email.thread.read"],
  });

export interface SpineReadAnchorStamp {
  readonly tenantId: string;
  /** Tenant-plane materializations stamp the empty scope; never fabricate one. */
  readonly workspaceId?: string;
  /** Entity types materialized by this pass. */
  readonly entityTypes: readonly string[];
  /**
   * True only when the pass covered the full surface for the stamped entity
   * types — cursor exhausted, zero ingest rejections, edge write succeeded.
   */
  readonly complete: boolean;
  readonly producer: string;
  readonly materializedAt?: string;
}

export interface SpineReadAnchorResult {
  /** Capability ids stamped this pass. */
  readonly stamped: readonly string[];
}

/**
 * Stamps `spine_read_cache` anchors after a materialization pass lands.
 *
 * Semantics:
 * - `materialized_at` records the last successful materialization (partial or
 *   full) — the freshness evidence the cache resolver bounds staleness on.
 * - `complete` is monotonic coverage evidence: only a full pass grants it; a
 *   later partial pass refreshes freshness but cannot revoke a full pass's
 *   coverage claim (the projection upserts without deleting, so coverage once
 *   landed persists). Revocation flows through connection lifecycle at the
 *   resolution boundary, not through this anchor.
 * - Nothing is stamped when no covered entity type was materialized.
 *
 * The caller stamps only after the entity write itself succeeded — a failed
 * materialization must never produce freshness evidence.
 */
export async function stampSpineReadAnchors(
  db: D1Like,
  stamp: SpineReadAnchorStamp
): Promise<SpineReadAnchorResult> {
  const capabilityIds = new Set<string>();
  for (const entityType of stamp.entityTypes) {
    for (const capabilityId of SPINE_READ_ENTITY_COVERAGE[entityType.toLowerCase()] ?? []) {
      capabilityIds.add(capabilityId);
    }
  }
  if (capabilityIds.size === 0) return { stamped: [] };

  const materializedAt = stamp.materializedAt ?? new Date().toISOString();
  const complete = stamp.complete ? 1 : 0;
  const workspaceId = stamp.workspaceId ?? "";
  const stamped: string[] = [];

  for (const capabilityId of capabilityIds) {
    await db
      .prepare(
        `INSERT INTO spine_read_cache
           (tenant_id, workspace_id, capability_id, materialized_at, complete, producer, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (tenant_id, workspace_id, capability_id)
         DO UPDATE SET
           materialized_at = excluded.materialized_at,
           complete = MAX(spine_read_cache.complete, excluded.complete),
           producer = excluded.producer,
           updated_at = excluded.updated_at`
      )
      .bind(stamp.tenantId, workspaceId, capabilityId, materializedAt, complete, stamp.producer)
      .run();
    stamped.push(capabilityId);
  }

  return { stamped };
}
