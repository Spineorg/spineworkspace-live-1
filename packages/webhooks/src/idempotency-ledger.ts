/**
 * Delivery ledger — the idempotency store.
 *
 * The claim is a single atomic statement, not a read-then-write. Two concurrent
 * deliveries of the same event therefore cannot both win: exactly one inserts
 * the row and the other observes it already present.
 *
 * A claim is a lease, not a tombstone. If the downstream handoff fails the claim
 * is released so the provider's retry can re-claim it. A successful delivery is
 * never released, which is what makes a duplicate a no-op.
 */

import type { DeliveryClaim, DeliveryRecord, IngressSourceKind } from "./contracts";

export interface DeliveryLedger {
  claim(record: DeliveryRecord): Promise<DeliveryClaim>;
  complete(
    deliveryKey: string,
    patch: Partial<
      Pick<
        DeliveryRecord,
        "status" | "outcome" | "outcome_detail" | "handoff_digest" | "attempt" | "updated_at"
      >
    >
  ): Promise<void>;
  /**
   * Atomically move a `failed` delivery back to `claimed`. Exactly one caller
   * wins, so two concurrent retries cannot both re-drive the same delivery.
   * The attempt count survives, which is what lets retries be exhausted.
   */
  reclaim(deliveryKey: string, updatedAt: string): Promise<boolean>;
  release(deliveryKey: string): Promise<void>;
  get(deliveryKey: string): Promise<DeliveryRecord | null>;
  list(filter: DeliveryFilter): Promise<DeliveryRecord[]>;
}

export interface DeliveryFilter {
  tenant_id?: string;
  /**
   * Only deliveries no tenant was attributed to: rejected requests and
   * deliveries quarantined before a verified mapping named a tenant. Takes
   * precedence over `tenant_id`.
   */
  unattributed?: boolean;
  provider?: string;
  source_kind?: IngressSourceKind;
  since?: string;
  limit?: number;
}

export function createMemoryDeliveryLedger(): DeliveryLedger {
  const rows = new Map<string, DeliveryRecord>();

  return {
    async claim(record) {
      const existing = rows.get(record.delivery_key);
      if (existing) return { claimed: false, existing: { ...existing } };
      rows.set(record.delivery_key, { ...record });
      return { claimed: true };
    },
    async complete(deliveryKey, patch) {
      const existing = rows.get(deliveryKey);
      if (!existing) return;
      rows.set(deliveryKey, { ...existing, ...patch });
    },
    async reclaim(deliveryKey, updatedAt) {
      const existing = rows.get(deliveryKey);
      if (!existing || existing.status !== "failed") return false;
      rows.set(deliveryKey, { ...existing, status: "claimed", updated_at: updatedAt });
      return true;
    },
    async release(deliveryKey) {
      rows.delete(deliveryKey);
    },
    async get(deliveryKey) {
      const row = rows.get(deliveryKey);
      return row ? { ...row } : null;
    },
    async list(filter) {
      const limit = filter.limit ?? 100;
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
        .filter((row) => (filter.since ? row.received_at >= filter.since : true))
        .sort((a, b) => a.received_at.localeCompare(b.received_at))
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
  };
}

// ─── D1 adapter ─────────────────────────────────────────────────────────────

interface D1Result {
  meta?: { changes?: number };
}

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<D1Result>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

export interface D1Like {
  prepare(query: string): D1Statement;
}

interface DeliveryRow {
  delivery_key: string;
  tenant_id: string | null;
  provider: string;
  source_kind: string;
  delivery_id: string | null;
  payload_digest: string;
  trace_id: string;
  received_at: string;
  status: string;
  attempt: number;
  outcome: string | null;
  outcome_detail: string | null;
  handoff_digest: string | null;
  envelope: string | null;
  updated_at: string;
}

function toRecord(row: DeliveryRow): DeliveryRecord {
  return {
    delivery_key: row.delivery_key,
    tenant_id: row.tenant_id ?? undefined,
    provider: row.provider,
    source_kind: row.source_kind as IngressSourceKind,
    delivery_id: row.delivery_id ?? undefined,
    payload_digest: row.payload_digest,
    trace_id: row.trace_id,
    received_at: row.received_at,
    status: row.status as DeliveryRecord["status"],
    attempt: row.attempt,
    outcome: (row.outcome as DeliveryRecord["outcome"]) ?? undefined,
    outcome_detail: row.outcome_detail ?? undefined,
    handoff_digest: row.handoff_digest ?? undefined,
    envelope: row.envelope ? (JSON.parse(row.envelope) as DeliveryRecord["envelope"]) : undefined,
    updated_at: row.updated_at,
  };
}

export function createD1DeliveryLedger(db: D1Like): DeliveryLedger {
  const ledger: DeliveryLedger = {
    async claim(record) {
      const result = await db
        .prepare(
          `INSERT OR IGNORE INTO ingress_deliveries
             (delivery_key, tenant_id, provider, source_kind, delivery_id, payload_digest,
              trace_id, received_at, status, attempt, outcome, outcome_detail,
              handoff_digest, envelope, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          record.delivery_key,
          record.tenant_id ?? null,
          record.provider,
          record.source_kind,
          record.delivery_id ?? null,
          record.payload_digest,
          record.trace_id,
          record.received_at,
          record.status,
          record.attempt,
          record.outcome ?? null,
          record.outcome_detail ?? null,
          record.handoff_digest ?? null,
          record.envelope ? JSON.stringify(record.envelope) : null,
          record.updated_at
        )
        .run();

      if ((result.meta?.changes ?? 0) === 1) return { claimed: true };
      const existing = await ledger.get(record.delivery_key);
      return { claimed: false, existing: existing ?? undefined };
    },

    async complete(deliveryKey, patch) {
      const columns: string[] = [];
      const values: unknown[] = [];
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        columns.push(`${key} = ?`);
        values.push(value);
      }
      if (columns.length === 0) return;
      await db
        .prepare(`UPDATE ingress_deliveries SET ${columns.join(", ")} WHERE delivery_key = ?`)
        .bind(...values, deliveryKey)
        .run();
    },

    async reclaim(deliveryKey, updatedAt) {
      const result = await db
        .prepare(
          `UPDATE ingress_deliveries SET status = 'claimed', updated_at = ?
           WHERE delivery_key = ? AND status = 'failed'`
        )
        .bind(updatedAt, deliveryKey)
        .run();
      return (result.meta?.changes ?? 0) === 1;
    },

    async release(deliveryKey) {
      await db
        .prepare(`DELETE FROM ingress_deliveries WHERE delivery_key = ?`)
        .bind(deliveryKey)
        .run();
    },

    async get(deliveryKey) {
      const row = await db
        .prepare(`SELECT * FROM ingress_deliveries WHERE delivery_key = ? LIMIT 1`)
        .bind(deliveryKey)
        .first<DeliveryRow>();
      return row ? toRecord(row) : null;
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
      if (filter.since) {
        clauses.push("received_at >= ?");
        values.push(filter.since);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const result = await db
        .prepare(
          `SELECT * FROM ingress_deliveries ${where} ORDER BY received_at ASC LIMIT ?`
        )
        .bind(...values, filter.limit ?? 100)
        .all<DeliveryRow>();
      return (result.results ?? []).map(toRecord);
    },
  };

  return ledger;
}
