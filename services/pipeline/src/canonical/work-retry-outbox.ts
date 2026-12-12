/**
 * Immutable, revisioned Work intents. A new request gets a new durable D1
 * revision; retry keeps its original identity and payload. Neon compares this
 * revision atomically, so an older in-flight retry cannot undo newer work.
 * The sequence and canonical records must retain the same database lineage.
 */
export type WorkRetryRecordType = "work" | "decision" | "commitment" | "continuity_run";
export type WorkRetryOperation = "write" | "append_stage";
export interface WorkRetryIntent {
  id: string;
  tenant_id: string;
  record_type: WorkRetryRecordType;
  record_id: string;
  revision: number;
  operation: WorkRetryOperation;
}
const DRAIN_LIMIT = 50;
export const WORK_RETRY_MAX_ATTEMPTS = 8;

export function assertWorkRetryIntent(
  intent: WorkRetryIntent,
  recordType: WorkRetryRecordType,
  recordId: string,
  tenantId: string,
  operation: WorkRetryOperation = "write"
): void {
  if (
    !intent.id ||
    !tenantId ||
    intent.tenant_id !== tenantId ||
    intent.record_type !== recordType ||
    intent.record_id !== recordId ||
    intent.operation !== operation ||
    !Number.isSafeInteger(intent.revision) ||
    intent.revision <= 0
  ) {
    throw new Error("work_retry_ownership_conflict");
  }
}

export async function persistWorkRetryIntent(
  db: D1Database,
  recordType: WorkRetryRecordType,
  recordId: string,
  tenantId: string,
  payload: unknown,
  operation: WorkRetryOperation = "write"
): Promise<WorkRetryIntent> {
  if (!tenantId || !recordId) throw new Error("work_retry_ownership_conflict");
  const id = crypto.randomUUID();
  // D1 batch is transactional: an intent and its allocated revision commit
  // together. Reading by the immutable UUID avoids concurrent last-id races.
  await db.batch([
    db.prepare("INSERT INTO pipeline_work_write_revisions(intent_id) VALUES (?)").bind(id),
    db
      .prepare(
        `INSERT INTO pipeline_work_retry_events
      (id, tenant_id, record_type, record_id, payload, status, attempts, created_at, revision, operation)
      SELECT ?, ?, ?, ?, ?, 'pending', 0, ?, revision, ?
      FROM pipeline_work_write_revisions WHERE intent_id = ?`
      )
      .bind(
        id,
        tenantId,
        recordType,
        recordId,
        JSON.stringify(payload),
        new Date().toISOString(),
        operation,
        id
      ),
  ]);
  const intent = await db
    .prepare(
      `SELECT id, tenant_id, record_type, record_id, revision, operation
    FROM pipeline_work_retry_events WHERE id = ?`
    )
    .bind(id)
    .first<WorkRetryIntent>();
  if (!intent) throw new Error("work_retry_intent_not_persisted");
  assertWorkRetryIntent(intent, recordType, recordId, tenantId, operation);
  return intent;
}

export async function markWorkRetrySucceeded(db: D1Database, id: string): Promise<void> {
  await db
    .prepare(
      `UPDATE pipeline_work_retry_events
    SET status = 'succeeded', succeeded_at = ?, updated_at = ?
    WHERE id = ? AND status IN ('pending', 'exhausted')`
    )
    .bind(new Date().toISOString(), new Date().toISOString(), id)
    .run();
}

export async function markWorkRetrySuperseded(db: D1Database, id: string): Promise<void> {
  await db
    .prepare(
      `UPDATE pipeline_work_retry_events
    SET status = 'superseded', last_error = 'newer_canonical_revision', updated_at = ?
    WHERE id = ? AND status IN ('pending', 'exhausted')`
    )
    .bind(new Date().toISOString(), id)
    .run();
}

export async function bumpWorkRetryAttempt(
  db: D1Database,
  id: string,
  error: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE pipeline_work_retry_events
    SET attempts = attempts + 1, last_error = ?, updated_at = ?
    WHERE id = ? AND status = 'pending'`
    )
    .bind(error, new Date().toISOString(), id)
    .run();
}

export interface WorkRetryDrainResult {
  replayed: number;
  failed: number;
  exhausted: number;
  superseded: number;
  quarantined: number;
}

export async function drainWorkRetryOutbox(
  db: D1Database,
  replay: (
    recordType: WorkRetryRecordType,
    payload: unknown,
    intent: WorkRetryIntent
  ) => Promise<{ success: boolean; superseded?: boolean; error?: string }>,
  opts: { tenantId?: string; limit?: number } = {}
): Promise<WorkRetryDrainResult> {
  const limit = opts.limit ?? DRAIN_LIMIT;
  const result: WorkRetryDrainResult = {
    replayed: 0,
    failed: 0,
    exhausted: 0,
    superseded: 0,
    quarantined: 0,
  };
  // During rolling publication an old worker can still enqueue revision-zero
  // rows after migration109 ran. Preserve and quarantine these as well.
  const quarantine = await db
    .prepare(
      `UPDATE pipeline_work_retry_events
    SET status = 'requires_review', last_error = 'legacy_unfenced_intent', updated_at = ?
    WHERE status = 'pending' AND revision = 0 ${opts.tenantId ? "AND tenant_id = ?" : ""}`
    )
    .bind(new Date().toISOString(), ...(opts.tenantId ? [opts.tenantId] : []))
    .run();
  result.quarantined = (quarantine.meta?.changes as number) ?? 0;
  const rows = await db
    .prepare(
      `SELECT id, tenant_id, record_type, record_id, revision, operation, payload
    FROM pipeline_work_retry_events
    WHERE status = 'pending' AND revision > 0 AND attempts < ? ${opts.tenantId ? "AND tenant_id = ?" : ""}
    ORDER BY revision LIMIT ?`
    )
    .bind(WORK_RETRY_MAX_ATTEMPTS, ...(opts.tenantId ? [opts.tenantId, limit] : [limit]))
    .all<WorkRetryIntent & { payload: string }>();

  for (const row of rows.results || []) {
    try {
      const payload = JSON.parse(row.payload);
      const idKey = row.record_type === "continuity_run" ? "run_id" : `${row.record_type}_id`;
      if (
        !["work", "decision", "commitment", "continuity_run"].includes(row.record_type) ||
        !["write", "append_stage"].includes(row.operation) ||
        (row.operation === "append_stage" && row.record_type !== "continuity_run")
      ) {
        throw new Error("work_retry_invalid_operation");
      }
      assertWorkRetryIntent(
        row,
        row.record_type,
        payload?.[idKey],
        payload?.tenant_id,
        row.operation
      );
      const outcome = await replay(row.record_type, payload, row);
      if (outcome.superseded) {
        await markWorkRetrySuperseded(db, row.id);
        result.superseded++;
      } else if (outcome.success) {
        await markWorkRetrySucceeded(db, row.id);
        result.replayed++;
      } else {
        await bumpWorkRetryAttempt(db, row.id, outcome.error || "replay_failed");
        result.failed++;
      }
    } catch (err) {
      await bumpWorkRetryAttempt(db, row.id, err instanceof Error ? err.message : String(err));
      result.failed++;
    }
  }

  const exhausted = await db
    .prepare(
      `UPDATE pipeline_work_retry_events
    SET status = 'exhausted', updated_at = ?
    WHERE status = 'pending' AND attempts >= ? ${opts.tenantId ? "AND tenant_id = ?" : ""}`
    )
    .bind(
      new Date().toISOString(),
      WORK_RETRY_MAX_ATTEMPTS,
      ...(opts.tenantId ? [opts.tenantId] : [])
    )
    .run();
  result.exhausted = (exhausted.meta?.changes as number) ?? 0;
  return result;
}
