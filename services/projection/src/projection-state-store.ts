/**
 * D1 adapter for the Projection Engine's `ProjectionStateStore` port.
 *
 * The engine owns the freshness rules; this adapter owns the rows. A missing
 * `projection_state` table is reported as an unavailable store rather than an
 * empty one — an unreadable projection is not a fresh projection.
 */

import type {
  ProjectionDescriptor,
  ProjectionStateRecord,
  ProjectionStateStore,
} from "@spineworkspace/projection-engine";
import type { ProjectionInvalidationEvent, ProjectionLineage } from "@spineworkspace/projection-contracts";

interface ProjectionStateRow {
  projection_id: string;
  tenant_id: string;
  workspace_id: string | null;
  entity_ids_json: string;
  entity_types_json: string;
  ttl_ms: number | null;
  composed_at: string | null;
  refreshed_at: string | null;
  lineage_json: string | null;
  invalidations_json: string;
}

export class ProjectionStateStoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectionStateStoreUnavailableError";
  }
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toRecord(row: ProjectionStateRow): ProjectionStateRecord {
  const descriptor: ProjectionDescriptor = {
    projectionId: row.projection_id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    entityIds: parseJson<string[]>(row.entity_ids_json, []),
    entityTypes: parseJson<string[]>(row.entity_types_json, []),
    ttlMs: row.ttl_ms,
  };
  return {
    descriptor,
    composedAt: row.composed_at,
    lineage: parseJson<ProjectionLineage | null>(row.lineage_json, null),
    invalidations: parseJson<ProjectionInvalidationEvent[]>(row.invalidations_json, []),
    refreshedAt: row.refreshed_at,
  };
}

export class D1ProjectionStateStore implements ProjectionStateStore {
  constructor(private readonly db: D1Database) {}

  private async guard<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/no such table/i.test(message)) {
        throw new ProjectionStateStoreUnavailableError(
          "projection_state table is not present in this database; apply services/projection/migrations/0001_projection_state.sql"
        );
      }
      throw error;
    }
  }

  async get(projectionId: string): Promise<ProjectionStateRecord | null> {
    return this.guard(async () => {
      const row = await this.db
        .prepare(`SELECT * FROM projection_state WHERE projection_id = ?1`)
        .bind(projectionId)
        .first<ProjectionStateRow>();
      return row ? toRecord(row) : null;
    });
  }

  async put(record: ProjectionStateRecord): Promise<void> {
    await this.guard(async () => {
      await this.db
        .prepare(
          `INSERT INTO projection_state (
             projection_id, tenant_id, workspace_id,
             entity_ids_json, entity_types_json, ttl_ms,
             composed_at, refreshed_at, lineage_json, invalidations_json, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
           ON CONFLICT (projection_id) DO UPDATE SET
             tenant_id = excluded.tenant_id,
             workspace_id = excluded.workspace_id,
             entity_ids_json = excluded.entity_ids_json,
             entity_types_json = excluded.entity_types_json,
             ttl_ms = excluded.ttl_ms,
             composed_at = excluded.composed_at,
             refreshed_at = excluded.refreshed_at,
             lineage_json = excluded.lineage_json,
             invalidations_json = excluded.invalidations_json,
             updated_at = excluded.updated_at`
        )
        .bind(
          record.descriptor.projectionId,
          record.descriptor.tenantId,
          record.descriptor.workspaceId,
          JSON.stringify(record.descriptor.entityIds),
          JSON.stringify(record.descriptor.entityTypes),
          record.descriptor.ttlMs,
          record.composedAt,
          record.refreshedAt,
          record.lineage ? JSON.stringify(record.lineage) : null,
          JSON.stringify(record.invalidations),
          new Date().toISOString()
        )
        .run();
    });
  }

  async listByTenant(tenantId: string): Promise<ProjectionStateRecord[]> {
    return this.guard(async () => {
      const result = await this.db
        .prepare(`SELECT * FROM projection_state WHERE tenant_id = ?1`)
        .bind(tenantId)
        .all<ProjectionStateRow>();
      return (result.results ?? []).map(toRecord);
    });
  }
}
