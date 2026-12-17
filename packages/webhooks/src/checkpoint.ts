/**
 * Ingress checkpoints — the replay anchor.
 *
 * A checkpoint records how far a source has been consumed. Replay reads the
 * checkpoint, re-drives the deliveries recorded after it, and reproduces the
 * same handoff for each one. The checkpoint is what makes "replay from
 * checkpoint" a bounded, auditable operation rather than a re-send of everything.
 */

import type { IngressCheckpoint, IngressCheckpointStatus, IngressSourceKind } from "./contracts";
import type { D1Like } from "./idempotency-ledger";

export interface CheckpointStore {
  open(input: {
    id: string;
    tenant_id: string;
    provider: string;
    source_kind: IngressSourceKind;
    cursor?: string;
    job_id?: string;
    started_at: string;
  }): Promise<IngressCheckpoint>;
  advance(
    id: string,
    patch: {
      cursor?: string;
      high_watermark?: string;
      records_ingested?: number;
      records_quarantined?: number;
      status?: IngressCheckpointStatus;
      completed_at?: string;
      updated_at: string;
    }
  ): Promise<void>;
  get(id: string): Promise<IngressCheckpoint | null>;
  latest(input: {
    tenant_id: string;
    provider: string;
    source_kind: IngressSourceKind;
  }): Promise<IngressCheckpoint | null>;
}

export function createMemoryCheckpointStore(): CheckpointStore {
  const rows = new Map<string, IngressCheckpoint>();

  return {
    async open(input) {
      const checkpoint: IngressCheckpoint = {
        id: input.id,
        tenant_id: input.tenant_id,
        provider: input.provider,
        source_kind: input.source_kind,
        cursor: input.cursor,
        records_ingested: 0,
        records_quarantined: 0,
        status: "in_progress",
        job_id: input.job_id,
        started_at: input.started_at,
        created_at: input.started_at,
        updated_at: input.started_at,
      };
      rows.set(checkpoint.id, checkpoint);
      return { ...checkpoint };
    },
    async advance(id, patch) {
      const existing = rows.get(id);
      if (!existing) return;
      rows.set(id, { ...existing, ...patch });
    },
    async get(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async latest(input) {
      const matches = Array.from(rows.values())
        .filter(
          (row) =>
            row.tenant_id === input.tenant_id &&
            row.provider === input.provider &&
            row.source_kind === input.source_kind
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return matches[0] ? { ...matches[0] } : null;
    },
  };
}

interface CheckpointRow {
  id: string;
  tenant_id: string;
  provider: string;
  source_kind: string;
  cursor: string | null;
  high_watermark: string | null;
  records_ingested: number;
  records_quarantined: number;
  status: string;
  job_id: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

function toCheckpoint(row: CheckpointRow): IngressCheckpoint {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    provider: row.provider,
    source_kind: row.source_kind as IngressSourceKind,
    cursor: row.cursor ?? undefined,
    high_watermark: row.high_watermark ?? undefined,
    records_ingested: row.records_ingested,
    records_quarantined: row.records_quarantined,
    status: row.status as IngressCheckpointStatus,
    job_id: row.job_id ?? undefined,
    started_at: row.started_at ?? undefined,
    completed_at: row.completed_at ?? undefined,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function createD1CheckpointStore(db: D1Like): CheckpointStore {
  return {
    async open(input) {
      await db
        .prepare(
          `INSERT OR REPLACE INTO ingress_checkpoints
             (id, tenant_id, provider, source_kind, cursor, high_watermark,
              records_ingested, records_quarantined, status, job_id,
              started_at, completed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 0, 'in_progress', ?, ?, NULL, ?, ?)`
        )
        .bind(
          input.id,
          input.tenant_id,
          input.provider,
          input.source_kind,
          input.cursor ?? null,
          input.job_id ?? null,
          input.started_at,
          input.started_at,
          input.started_at
        )
        .run();
      return {
        id: input.id,
        tenant_id: input.tenant_id,
        provider: input.provider,
        source_kind: input.source_kind,
        cursor: input.cursor,
        records_ingested: 0,
        records_quarantined: 0,
        status: "in_progress",
        job_id: input.job_id,
        started_at: input.started_at,
        created_at: input.started_at,
        updated_at: input.started_at,
      };
    },

    async advance(id, patch) {
      const columns: string[] = [];
      const values: unknown[] = [];
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        columns.push(`${key} = ?`);
        values.push(value);
      }
      if (columns.length === 0) return;
      await db
        .prepare(`UPDATE ingress_checkpoints SET ${columns.join(", ")} WHERE id = ?`)
        .bind(...values, id)
        .run();
    },

    async get(id) {
      const row = await db
        .prepare(`SELECT * FROM ingress_checkpoints WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<CheckpointRow>();
      return row ? toCheckpoint(row) : null;
    },

    async latest(input) {
      const row = await db
        .prepare(
          `SELECT * FROM ingress_checkpoints
           WHERE tenant_id = ? AND provider = ? AND source_kind = ?
           ORDER BY created_at DESC LIMIT 1`
        )
        .bind(input.tenant_id, input.provider, input.source_kind)
        .first<CheckpointRow>();
      return row ? toCheckpoint(row) : null;
    },
  };
}
