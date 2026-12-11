/**
 * Promotion Outbox (G-39) — durable intent for `spine.written` events.
 *
 * The canonical write path used to emit `MEMORY_PROMOTE.send()` inline and
 * best-effort: a worker crash or queue rejection after the canonical commit
 * silently lost the promotion event (the write was durable but never became
 * a memory candidate, and nothing recorded the loss).
 *
 * Lifecycle:
 *   pending   — written in the SAME D1 batch as the entity mutation
 *               (all-or-nothing: no crash window can leave an entity
 *               without its promotion intent, or an intent without its
 *               entity). Canonical Neon write not yet confirmed. Never
 *               sent from this state.
 *   ready     — canonical write confirmed (or D1 is the only substrate).
 *               Sendable by the inline attempt or a later drain.
 *   sent      — delivered to the promotion queue.
 *   orphaned  — pending past the confirm window: the canonical write never
 *               confirmed, so the event is audited as lost rather than sent
 *               (promoting an entity that never landed canonically would be
 *               worse) — the loss is visible, not silent.
 *
 * Draining is opportunistic: every canonical write request flushes ready
 * rows for its tenant, and the Worker's `scheduled` handler drains all
 * tenants when a cron trigger is attached. No new infrastructure required.
 */

import type { SpineWriteEvent } from "../memory-promoter";

const ORPHAN_AFTER_MS = 120_000;
const DRAIN_LIMIT = 50;

/**
 * Build the promotion-intent insert as a prepared statement so the caller can
 * join it to the entity mutation in one `db.batch` — the atomic boundary
 * (G-39 seam closure). The statement is not executed here.
 */
export function buildOutboxEventStatement(
  db: D1Database,
  event: SpineWriteEvent,
  id: string = crypto.randomUUID()
): { id: string; statement: D1PreparedStatement } {
  const statement = db
    .prepare(
      `INSERT INTO pipeline_outbox_events
         (id, tenant_id, event_type, payload, status, attempts, created_at)
       VALUES (?, ?, 'spine.written', ?, 'pending', 0, ?)`
    )
    .bind(id, event.tenant_id, JSON.stringify(event), new Date().toISOString());
  return { id, statement };
}

/** Record the promotion intent standalone (non-batched callers/tests). */
export async function recordOutboxEvent(db: D1Database, event: SpineWriteEvent): Promise<string> {
  const { id, statement } = buildOutboxEventStatement(db, event);
  await statement.run();
  return id;
}

/**
 * Mark the intent sendable — the canonical write confirmed. Call after the
 * Neon write succeeds, or immediately when no Neon substrate is configured
 * (D1 is then the canonical boundary for the environment).
 */
export async function markOutboxReady(db: D1Database, id: string): Promise<void> {
  await db
    .prepare(
      `UPDATE pipeline_outbox_events SET status = 'ready', ready_at = ? WHERE id = ? AND status = 'pending'`
    )
    .bind(new Date().toISOString(), id)
    .run();
}

export interface OutboxDrainResult {
  sent: number;
  failed: number;
  orphaned: number;
}

/**
 * Send every `ready` row (optionally tenant-scoped) to the promotion queue,
 * then orphan `pending` rows whose canonical write never confirmed. A row
 * that fails to send stays `ready` with attempts+1 for the next drain.
 */
export async function drainPromotionOutbox(
  db: D1Database,
  queue: Queue,
  opts: { tenantId?: string; limit?: number } = {}
): Promise<OutboxDrainResult> {
  const limit = opts.limit ?? DRAIN_LIMIT;
  const result: OutboxDrainResult = { sent: 0, failed: 0, orphaned: 0 };

  const rows = await db
    .prepare(
      `SELECT id, payload FROM pipeline_outbox_events
       WHERE status = 'ready' ${opts.tenantId ? "AND tenant_id = ?" : ""}
       ORDER BY created_at LIMIT ?`
    )
    .bind(...(opts.tenantId ? [opts.tenantId, limit] : [limit]))
    .all<{ id: string; payload: string }>();

  for (const row of rows.results || []) {
    try {
      await queue.send(JSON.parse(row.payload) as SpineWriteEvent);
      await db
        .prepare(`UPDATE pipeline_outbox_events SET status = 'sent', sent_at = ? WHERE id = ?`)
        .bind(new Date().toISOString(), row.id)
        .run();
      result.sent++;
    } catch (err) {
      result.failed++;
      await db
        .prepare(
          `UPDATE pipeline_outbox_events SET attempts = attempts + 1, last_error = ? WHERE id = ?`
        )
        .bind(err instanceof Error ? err.message : String(err), row.id)
        .run()
        .catch(() => {});
    }
  }

  const orphan = await db
    .prepare(
      `UPDATE pipeline_outbox_events
       SET status = 'orphaned', last_error = 'canonical_write_unconfirmed'
       WHERE status = 'pending' AND created_at < ? ${opts.tenantId ? "AND tenant_id = ?" : ""}`
    )
    .bind(
      new Date(Date.now() - ORPHAN_AFTER_MS).toISOString(),
      ...(opts.tenantId ? [opts.tenantId] : [])
    )
    .run();
  result.orphaned = orphan.meta?.changes ?? 0;

  return result;
}

/** Drain both producers' stores independently, including binding aliases. */
export async function drainBoundPromotionOutboxes(
  env: { CACHE_DB?: D1Database; CANONICAL_SPINE_DB?: D1Database; MEMORY_PROMOTE?: Queue },
  opts: { tenantId?: string; limit?: number } = {}
): Promise<OutboxDrainResult & { database_failures: string[] }> {
  const result = { sent: 0, failed: 0, orphaned: 0, database_failures: [] as string[] };
  if (!env.MEMORY_PROMOTE) return result;
  const seen = new Set<D1Database>();
  for (const [name, db] of [
    ["cache", env.CACHE_DB],
    ["canonical", env.CANONICAL_SPINE_DB],
  ] as const) {
    if (!db || seen.has(db)) continue;
    seen.add(db);
    try {
      const drained = await drainPromotionOutbox(db, env.MEMORY_PROMOTE, opts);
      result.sent += drained.sent;
      result.failed += drained.failed;
      result.orphaned += drained.orphaned;
    } catch {
      result.database_failures.push(name);
      console.error(JSON.stringify({ event: "promotion_outbox_database_failed", database: name }));
    }
  }
  return result;
}
