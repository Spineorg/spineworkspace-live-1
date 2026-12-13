import { DatabaseSync } from 'node:sqlite'

// Executes the actual MySQL adapter's Drizzle-generated SQL in an isolated durable
// SQLite file. MySQL upsert/default syntax and JSON/duplicate driver results are translated. This proves local claim and
// restart invariants, not MySQL migrations, engine behavior, or provider idempotency.
export function openGovernedSqlFixture(filename, { Store, governedReceipts = true, beforeQuery = async () => {} }) {
  const db = new DatabaseSync(filename)
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS governed_action_plans (
      plan_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      binding_id TEXT NOT NULL, capability_id TEXT NOT NULL, operation TEXT NOT NULL,
      payload TEXT NOT NULL, expected_state TEXT NOT NULL, state TEXT NOT NULL,
      correlation_id TEXT NOT NULL, created_by TEXT NOT NULL, approved_by TEXT, audit_reason TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tenant_connector_bindings (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, provider_id TEXT NOT NULL,
      subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, transport TEXT NOT NULL, capability_id TEXT NOT NULL,
      lifecycle_stage TEXT NOT NULL, oauth_custody TEXT NOT NULL, credential_ref TEXT NOT NULL, readback_state TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS sync_journal_events (
      id TEXT PRIMARY KEY, origin_event_id TEXT NOT NULL, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      provider_id TEXT NOT NULL, connection_id TEXT NOT NULL, direction TEXT NOT NULL, state TEXT NOT NULL,
      plan_hash TEXT, created_at TEXT NOT NULL,
      UNIQUE(tenant_id, workspace_id, provider_id, connection_id, origin_event_id));
    CREATE TABLE IF NOT EXISTS onboarding_plans (plan_hash TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS execution_receipts (
      id TEXT PRIMARY KEY, plan_hash TEXT NOT NULL REFERENCES onboarding_plans(plan_hash),
      provider TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, stage TEXT NOT NULL,
      provider_receipt TEXT, independent_readback TEXT, canonical_version TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`)
  // The legacy receipt table always keeps its onboarding FK. The optional new
  // table models the additive migration; false exposes the pre-migration gate.
  if (governedReceipts) db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS governed_plan_scope_hash_unique
      ON governed_action_plans(tenant_id, workspace_id, plan_hash);
    CREATE TABLE IF NOT EXISTS governed_execution_receipts (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      plan_hash TEXT NOT NULL, provider TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'executing', evidence TEXT NOT NULL DEFAULT 'development_sample', provider_receipt TEXT,
      independent_readback TEXT, canonical_version TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, workspace_id, plan_hash),
      UNIQUE(tenant_id, workspace_id, idempotency_key),
      FOREIGN KEY(tenant_id, workspace_id, plan_hash)
        REFERENCES governed_action_plans(tenant_id, workspace_id, plan_hash));`)
  const commands = []
  const driver = { async query(query, params) {
    await beforeQuery(query, params)
    commands.push({ sql: query.sql, params: [...params] })
    const sql = query.sql.replace(/ on duplicate key update /i, ' on conflict do update set ').replace(/\bdefault\b/gi, 'CURRENT_TIMESTAMP')
      // SQLite NOCASE approximates only the ASCII hash aliases used by fixtures;
      // native MySQL must verify the full utf8mb4 collation behavior.
      .replace(/convert\((`[^`]+`\.`[^`]+`) using utf8mb4\) collate utf8mb4_unicode_ci/gi, '$1 collate nocase')
    const stmt = db.prepare(sql)
    if (/^select /i.test(sql)) {
      const rows = stmt.all(...params).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, ['payload', 'expected_state', 'provider_receipt', 'independent_readback'].includes(key) && value !== null ? JSON.parse(value) : value])))
      return [query.rowsAsArray ? rows.map(row => Object.values(row)) : rows, []]
    }
    try {
      const result = stmt.run(...params)
      return [{ affectedRows: Number(result.changes), insertId: Number(result.lastInsertRowid) }, []]
    } catch (error) {
      if (!String(error.message).includes('UNIQUE constraint failed')) throw error
      throw Object.assign(new Error(`Duplicate entry: ${error.message}`, { cause: error }), { code: 'ER_DUP_ENTRY' })
    }
  } }
  return { db, commands, store: new Store(driver), close: () => db.close() }
}
