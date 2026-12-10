import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const migration = readFileSync(resolve('packages/database/migrations/0001_initial.sql'), 'utf8')
const seed = readFileSync(resolve('packages/database/migrations/0002_seed.sql'), 'utf8')

test('development database includes every runtime table without destructive operations', () => {
  for (const table of ['tenants', 'workspaces', 'principals', 'connection_records', 'runtime_bindings', 'evidence_proofs', 'onboarding_plans', 'execution_receipts', 'audit_events', 'model_routes', 'agent_runs']) assert(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(migration))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(seed))
})

test('seed is idempotent and covers all runtime profiles and model routes', () => {
  assert(seed.includes('INSERT IGNORE INTO tenants'))
  assert(seed.includes('tenant-development'))
  assert(seed.includes('tenant-customer-zero'))
  assert(seed.includes('tenant-external'))
  for (const profile of ['development', 'customer_zero', 'external']) {
    assert(seed.includes(`route-${profile}-work`))
    assert(seed.includes(`route-${profile}-evaluation`))
  }
})
