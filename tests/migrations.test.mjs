import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const migrations = join(root, 'packages/database/migrations')

const frozenMySQL = new Set([
  '0001_initial.sql',
  '0002_seed.sql',
  '0003_living_memory.sql',
  '0004_governed_execution.sql',
  '0005_marketplace_onboarding.sql',
  '0006_billing.sql',
  '0007_fabric.sql',
  '0008_governed_execution_receipts.sql',
  '0009_knowledge.sql',
])

test('MySQL migrations stay frozen while PostgreSQL is the canonical target', () => {
  const files = readdirSync(migrations).filter(name => name.endsWith('.sql'))
  for (const file of files) {
    if (file.endsWith('_pg.sql')) continue
    assert(frozenMySQL.has(file), `new MySQL migration ${file} is not permitted; add a Postgres migration instead`)
  }
  for (const file of frozenMySQL) {
    assert(existsSync(join(migrations, file)), `${file} is listed as frozen history but is missing`)
  }
  const policy = readFileSync(join(migrations, 'README.md'), 'utf8')
  assert(policy.includes('frozen historical references'))
  assert(policy.includes('Neon PostgreSQL'))
})

test('the PostgreSQL migration path is declared', () => {
  assert(existsSync(join(migrations, 'replit', 'meta', '_journal.json')))
  const postgresMigrations = readdirSync(migrations).filter(name => name.endsWith('_pg.sql'))
  assert(postgresMigrations.length >= 3, 'expected the PostgreSQL sibling migrations to remain tracked')
  assert(readFileSync(join(root, 'packages/database/src/replit-migrate.ts'), 'utf8').includes('replit/meta/_journal.json'))
})
