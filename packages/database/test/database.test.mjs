import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = new URL('../../..', import.meta.url).pathname
const migration = readFileSync(resolve(root, 'packages/database/migrations/0001_initial.sql'), 'utf8')
const seed = readFileSync(resolve(root, 'packages/database/migrations/0002_seed.sql'), 'utf8')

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


const livingMemory = readFileSync(resolve(root, 'packages/database/migrations/0003_living_memory.sql'), 'utf8')
const replitLivingMemory = readFileSync(resolve(root, 'packages/database/migrations/0003_living_memory_pg.sql'), 'utf8')

test('organization living memory is idempotent, append-only, and non-destructive', () => {
  for (const table of ['organization_profiles', 'organization_memory_events']) {
    assert(livingMemory.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
    assert(replitLivingMemory.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
  }
  assert(livingMemory.includes('INSERT IGNORE INTO organization_profiles'))
  assert(livingMemory.includes('INSERT IGNORE INTO organization_memory_events'))
  assert(replitLivingMemory.includes('ON CONFLICT (id) DO NOTHING'))
  for (const provider of ['salesforce', 'notion', 'hubspot']) {
    assert(livingMemory.includes(provider))
    assert(replitLivingMemory.includes(provider))
  }
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(livingMemory))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(replitLivingMemory))
})

test('Replit uses environment-specific PostgreSQL connections and guarded migrations', () => {
  const store = readFileSync(resolve(root, 'packages/database/src/organization-memory.ts'), 'utf8')
  const migrate = readFileSync(resolve(root, 'packages/database/src/replit-migrate.ts'), 'utf8')
  const seed = readFileSync(resolve(root, 'packages/database/src/replit-seed.ts'), 'utf8')
  assert(store.includes("process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false"))
  assert(store.includes('new ReplitOrganizationMemoryStore'))
  assert(migrate.includes("process.env.REPLIT_DEPLOYMENT === '1' ? 'production' : 'development'"))
  assert(migrate.includes('RUN_DB_MIGRATE'))
  assert(seed.includes('onConflictDoNothing'))
})


const governedExecution = readFileSync(resolve(root, 'packages/database/migrations/0004_governed_execution.sql'), 'utf8')
const replitGovernedExecution = readFileSync(resolve(root, 'packages/database/migrations/0004_governed_execution_pg.sql'), 'utf8')

test('governed execution schema is tenant-scoped, idempotent, and non-destructive', () => {
  for (const table of ['tenant_connector_bindings', 'governed_action_plans', 'sync_journal_events']) {
    assert(governedExecution.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
    assert(replitGovernedExecution.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
  }
  assert(governedExecution.includes('INSERT IGNORE INTO tenant_connector_bindings'))
  assert(replitGovernedExecution.includes('ON CONFLICT (id) DO NOTHING'))
  assert(governedExecution.includes('conn_salesforce_revenue'))
  assert(replitGovernedExecution.includes('conn_salesforce_revenue'))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(governedExecution))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(replitGovernedExecution))
})
