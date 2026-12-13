import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Isolated transaction/SQL fixture. It translates MySQL locking/upsert syntax;
// a local FIFO models row-lock serialization. It is NOT MySQL engine evidence.
const locks = new Map()
async function acquire(path) {
  const previous = locks.get(path) || Promise.resolve()
  let release
  const current = new Promise(resolveLock => { release = resolveLock })
  locks.set(path, current)
  await previous
  return () => { release(); if (locks.get(path) === current) locks.delete(path) }
}
export function openKnowledgeSqlFixture(filename, { Store, scope, beforeQuery = async () => {}, beforeCommit = async () => {}, afterCommit = async () => {}, schema = true } = {}) {
  const path = resolve(filename)
  const db = new DatabaseSync(path)
  if (schema) {
    const migration = readFileSync(new URL('../../migrations/0009_knowledge.sql', import.meta.url), 'utf8')
    for (const original of migration.split(/;\s*(?:\r?\n|$)/).map(sql => sql.trim()).filter(Boolean)) {
      if (!/CREATE TABLE IF NOT EXISTS knowledge_(?:store_state|record_versions|event_receipts|source_checkpoints|retry_jobs)\b/.test(original)) continue
      db.exec(original.replace(/VARBINARY\(200\)/g, 'TEXT COLLATE BINARY').replace(/(?:BIGINT|TINYINT) UNSIGNED/g, 'INTEGER').replace(/\bJSON\b/g, 'TEXT').replace(/ENGINE=InnoDB/g, ''))
    }
  }
  const commands = []
  async function query(original, values = []) {
    await beforeQuery(original, values)
    commands.push({ sql: original, values: [...values] })
    const sql = original.replace(/CAST\(\? AS BINARY\)/g, '?').replace(/ FOR UPDATE\b/g, '')
      .replace(/ON DUPLICATE KEY UPDATE tenant_id = tenant_id/g, 'ON CONFLICT(tenant_id, workspace_id) DO UPDATE SET tenant_id = excluded.tenant_id')
    const statement = db.prepare(sql)
    if (/^SELECT\b/i.test(sql.trim())) {
      const rows = statement.all(...values).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, key.endsWith('_id') && typeof value === 'string' ? Buffer.from(value) : value])))
      return [rows, []]
    }
    const result = statement.run(...values)
    return [{ affectedRows: Number(result.changes) }, []]
  }
  const pool = { query, async getConnection() {
    let releaseLock, active = false
    return {
      query,
      async beginTransaction() { releaseLock = await acquire(path); try { db.exec('BEGIN IMMEDIATE'); active = true } catch (error) { releaseLock(); throw error } },
      async commit() { await beforeCommit(); db.exec('COMMIT'); active = false; releaseLock(); await afterCommit() },
      async rollback() { if (active) db.exec('ROLLBACK'); active = false; releaseLock?.() },
      destroy() { if (active) { db.exec('ROLLBACK'); active = false; releaseLock?.() } },
      release() { if (active) { db.exec('ROLLBACK'); active = false; releaseLock?.() } },
    }
  } }
  return { db, commands, pool, store: Store ? new Store(pool, scope) : undefined, close() { db.close() } }
}
