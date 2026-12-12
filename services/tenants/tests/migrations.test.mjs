import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

test('tenant migration sources exist and remain non-destructive', () => {
  const migration = join(root, 'migrations/0006_connectors.sql')
  assert(existsSync(migration), '0006_connectors.sql is missing')
  const sql = readFileSync(migration, 'utf8')
  assert(sql.length > 0, 'migration must not be empty')
  assert(!/drop\s+table/i.test(sql), 'migration must not drop tables')
  assert(!/truncate\s+table/i.test(sql), 'migration must not truncate tables')
})
