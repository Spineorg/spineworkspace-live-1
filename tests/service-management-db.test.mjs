import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyMigration, checkTables, controlPlaneTables, migrationPath, neonQuery, statements } from '../tools/service-management-db.mjs'

test('the control-plane migration splits into idempotent statements for every table', () => {
  const list = statements(readFileSync(migrationPath, 'utf8'))
  assert.equal(list.length, 7)
  for (const statement of list) assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /m)
  for (const table of controlPlaneTables) assert.ok(list.some(statement => statement.includes(`CREATE TABLE IF NOT EXISTS "${table}"`)), table)
})

test('the check reports each table as present or missing from to_regclass', async () => {
  const states = await checkTables(async () => controlPlaneTables.map((table, index) => ({ table_name: table, present: index === 0 ? 't' : 'f' })))
  assert.equal(states.tenant_connector_bindings, 'present')
  assert.equal(states.agent_runs, 'missing')
})

test('applying runs every statement in order', async () => {
  const seen = []
  const count = await applyMigration(async (text) => { seen.push(text); return [] })
  assert.equal(count, 7)
  assert.match(seen[0], /tenant_connector_bindings/)
  assert.match(seen[6], /agent_runs_scope_created_idx/)
})

test('Neon errors never echo the connection string', async () => {
  const url = 'postgresql://user:secret-password@ep-example.neon.tech/neondb'
  const query = neonQuery(url, async () => new Response(`bad request for ${url}`, { status: 400 }))
  await assert.rejects(query('select 1', []), (error) => !error.message.includes('secret-password'))
})
