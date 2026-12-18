/**
 * Quarantine — the "never drop it silently" sink.
 *
 * A payload we cannot parse, cannot attribute to a tenant, or cannot hand off is
 * retained verbatim with provenance so an operator can inspect and reprocess it.
 * Quarantine writes are best-effort: a failure to quarantine must not turn a
 * rejected record into an accepted one.
 */

import type { IngressQuarantineEntry, IngressSourceKind } from "./contracts";
import type { D1Like } from "./idempotency-ledger";

export interface QuarantineFilter {
  tenant_id?: string;
  /**
   * Only entries no tenant was attributed to, such as deliveries quarantined as
   * tenant_unverified or tenant_conflict. Takes precedence over `tenant_id`.
   */
  unattributed?: boolean;
  provider?: string;
  source_kind?: IngressSourceKind;
  reason_code?: string;
  limit?: number;
}

export interface QuarantineSink {
  record(entry: IngressQuarantineEntry): Promise<void>;
  list(filter: QuarantineFilter): Promise<IngressQuarantineEntry[]>;
  get(id: string): Promise<IngressQuarantineEntry | null>;
  resolve(
    id: string,
    resolution: NonNullable<IngressQuarantineEntry["resolution"]>,
    reviewedAt: string
  ): Promise<void>;
}

export function createMemoryQuarantine(): QuarantineSink {
  const rows = new Map<string, IngressQuarantineEntry>();

  return {
    async record(entry) {
      rows.set(entry.id, { ...entry });
    },
    async list(filter) {
      return Array.from(rows.values())
        .filter((row) =>
          filter.unattributed
            ? !row.tenant_id
            : filter.tenant_id
              ? row.tenant_id === filter.tenant_id
              : true
        )
        .filter((row) => (filter.provider ? row.provider === filter.provider : true))
        .filter((row) => (filter.source_kind ? row.source_kind === filter.source_kind : true))
        .filter((row) => (filter.reason_code ? row.reason_code === filter.reason_code : true))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, filter.limit ?? 100)
        .map((row) => ({ ...row }));
    },
    async get(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async resolve(id, resolution, reviewedAt) {
      const row = rows.get(id);
      if (!row) return;
      rows.set(id, { ...row, resolution, reviewed_at: reviewedAt });
    },
  };
}

interface QuarantineRow {
  id: string;
  delivery_key: string | null;
  tenant_id: string | null;
  provider: string;
  source_kind: string;
  reason_code: string;
  reason_detail: string | null;
  raw_body: string | null;
  headers: string | null;
  provenance: string;
  created_at: string;
  reviewed_at: string | null;
  resolution: string | null;
}

function toEntry(row: QuarantineRow): IngressQuarantineEntry {
  return {
    id: row.id,
    delivery_key: row.delivery_key ?? undefined,
    tenant_id: row.tenant_id ?? undefined,
    provider: row.provider,
    source_kind: row.source_kind as IngressSourceKind,
    reason_code: row.reason_code as IngressQuarantineEntry["reason_code"],
    reason_detail: row.reason_detail ?? undefined,
    raw_body: row.raw_body ?? undefined,
    headers: row.headers ? (JSON.parse(row.headers) as Record<string, string>) : {},
    provenance: JSON.parse(row.provenance) as IngressQuarantineEntry["provenance"],
    created_at: row.created_at,
    reviewed_at: row.reviewed_at ?? undefined,
    resolution: (row.resolution as IngressQuarantineEntry["resolution"]) ?? undefined,
  };
}

export function createD1Quarantine(db: D1Like): QuarantineSink {
  return {
    async record(entry) {
      await db
        .prepare(
          `INSERT OR REPLACE INTO ingress_quarantine
             (id, delivery_key, tenant_id, provider, source_kind, reason_code, reason_detail,
              raw_body, headers, provenance, created_at, reviewed_at, resolution)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          entry.id,
          entry.delivery_key ?? null,
          entry.tenant_id ?? null,
          entry.provider,
          entry.source_kind,
          entry.reason_code,
          entry.reason_detail ?? null,
          entry.raw_body ?? null,
          JSON.stringify(entry.headers ?? {}),
          JSON.stringify(entry.provenance),
          entry.created_at,
          entry.reviewed_at ?? null,
          entry.resolution ?? null
        )
        .run();
    },

    async list(filter) {
      const clauses: string[] = [];
      const values: unknown[] = [];
      if (filter.unattributed) {
        clauses.push("tenant_id IS NULL");
      } else if (filter.tenant_id) {
        clauses.push("tenant_id = ?");
        values.push(filter.tenant_id);
      }
      if (filter.provider) {
        clauses.push("provider = ?");
        values.push(filter.provider);
      }
      if (filter.source_kind) {
        clauses.push("source_kind = ?");
        values.push(filter.source_kind);
      }
      if (filter.reason_code) {
        clauses.push("reason_code = ?");
        values.push(filter.reason_code);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const result = await db
        .prepare(`SELECT * FROM ingress_quarantine ${where} ORDER BY created_at DESC LIMIT ?`)
        .bind(...values, filter.limit ?? 100)
        .all<QuarantineRow>();
      return (result.results ?? []).map(toEntry);
    },

    async get(id) {
      const row = await db
        .prepare(`SELECT * FROM ingress_quarantine WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<QuarantineRow>();
      return row ? toEntry(row) : null;
    },

    async resolve(id, resolution, reviewedAt) {
      await db
        .prepare(
          `UPDATE ingress_quarantine SET resolution = ?, reviewed_at = ? WHERE id = ?`
        )
        .bind(resolution, reviewedAt, id)
        .run();
    },
  };
}
