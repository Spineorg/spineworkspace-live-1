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

test('Customer Zero synthetic memory events stay out of shared persistent migrations', () => {
  for (const fixture of ['workspace-customer-zero', 'Spine InnovTech Private Limited', 'evt-cz-organization', 'conn_linear_cz_delivery']) {
    assert(!livingMemory.includes(fixture))
    assert(!replitLivingMemory.includes(fixture))
  }
})

test('Replit uses environment-specific PostgreSQL connections and guarded migrations', () => {
  const store = readFileSync(resolve(root, 'packages/database/src/organization-memory.ts'), 'utf8')
  const migrate = readFileSync(resolve(root, 'packages/database/src/replit-migrate.ts'), 'utf8')
  const seed = readFileSync(resolve(root, 'packages/database/src/replit-seed.ts'), 'utf8')
  for (const filename of ['billing.ts', 'governed-execution.ts', 'marketplace-registry.ts', 'organization-memory.ts', 'replit-migrate.ts', 'replit-seed.ts']) {
    const source = readFileSync(resolve(root, `packages/database/src/${filename}`), 'utf8')
    assert(source.includes('rejectUnauthorized: true'), `${filename} must verify production PostgreSQL certificates`)
    assert(!source.includes('rejectUnauthorized: false'), `${filename} must never disable certificate verification`)
  }
  for (const [filename, reason] of [['governed-execution.ts', 'governed_execution_persistent_store_required'], ['marketplace-registry.ts', 'marketplace_registry_persistent_store_required']]) {
    const source = readFileSync(resolve(root, `packages/database/src/${filename}`), 'utf8')
    assert(source.includes(reason), `${filename} must reject memory persistence in production`)
  }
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

const fabricMigration = readFileSync(resolve(root, 'packages/database/migrations/0007_fabric.sql'), 'utf8')
const replitFabricMigration = readFileSync(resolve(root, 'packages/database/migrations/replit/0002_fabric_spine_plane.sql'), 'utf8')

test('fabric schema is tenant-scoped with composite primary keys, idempotent, and non-destructive', () => {
  for (const table of ['fabric_records', 'fabric_artifacts', 'fabric_relationships', 'fabric_revisions', 'fabric_projection_indexes']) {
    assert(fabricMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`))
    assert(replitFabricMigration.includes(`CREATE TABLE "${table}"`))
  }
  assert(fabricMigration.includes(`PRIMARY KEY (tenant_id, workspace_id`))
  assert(replitFabricMigration.includes(`PRIMARY KEY`))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(fabricMigration))
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(replitFabricMigration))
})


test('fabric persistent adapter is read-only, scoped, and verifies production TLS', () => {
  const adapter = readFileSync(resolve(root, 'packages/database/src/fabric.ts'), 'utf8')
  assert(adapter.includes('fabric_persistent_store_required'))
  assert(adapter.includes('rejectUnauthorized: true'))
  assert(!adapter.includes('rejectUnauthorized: false'))
  for (const method of ['readScope', 'getRecord', 'getArtifact']) assert(adapter.includes(method))
  assert(!/async (?:write|put|insert|update|delete|promote)[A-Z_(]/i.test(adapter))
  assert(adapter.includes('tenant_id ='))
  assert(adapter.includes('workspace_id ='))
  assert(adapter.includes('publicArtifactUri'))
})

const membershipMigration = readFileSync(resolve(root, 'packages/database/migrations/replit/0005_workspace_memberships.sql'), 'utf8')

test('current workspace membership is a constrained, non-destructive PostgreSQL migration', () => {
  const journal = JSON.parse(readFileSync(resolve(root, 'packages/database/migrations/replit/meta/_journal.json'), 'utf8'))
  assert(journal.entries.some(entry => entry.tag === '0005_workspace_memberships'))
  assert(membershipMigration.includes('CREATE TABLE "workspace_memberships"'))
  for (const column of ['tenant_id', 'workspace_id', 'principal_id', 'role', 'business_role', 'status', 'policy_version']) assert(membershipMigration.includes(`"${column}"`), `${column} is missing`)
  assert.match(membershipMigration, /"business_role" varchar\(96\),/)
  assert.match(membershipMigration, /CREATE UNIQUE INDEX "workspace_membership_scope_principal_unique" ON "workspace_memberships" USING btree \("tenant_id","workspace_id","principal_id"\)/)
  assert.match(membershipMigration, /CHECK \(role in \('owner', 'admin', 'manager', 'approver', 'member'\)\)/)
  assert.match(membershipMigration, /CHECK \(status in \('active', 'invited', 'suspended', 'revoked'\)\)/)
  assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM|INSERT INTO/i.test(membershipMigration), 'membership migration must not seed or destroy memberships')
  const store = readFileSync(resolve(root, 'packages/database/src/workspace-membership.ts'), 'utf8')
  assert(store.includes('rejectUnauthorized: true'))
  assert(!/\b(INSERT|UPDATE|DELETE)\b/.test(store), 'the membership store is read-only')
})

test('workspace provisioning inserts only a first owner and never rewrites memberships', () => {
  const writer = readFileSync(resolve(root, 'packages/database/src/workspace-provisioning.ts'), 'utf8')
  assert.equal(writer.match(/\bINSERT INTO workspace_memberships\b/g)?.length, 1)
  assert.match(writer, /WHERE NOT EXISTS \(SELECT 1 FROM workspace_memberships WHERE tenant_id = \$8 AND workspace_id = \$9\)\s+ON CONFLICT DO NOTHING/)
  assert.match(writer, /'owner', \$6, 'active', \$7/)
  assert(!/\b(UPDATE|DELETE)\b/.test(writer), 'provisioning never updates, reactivates or removes a membership')
  assert(writer.includes('rejectUnauthorized: true'))
  const memory = readFileSync(resolve(root, 'packages/database/src/organization-memory.ts'), 'utf8')
  assert.match(memory, /UPDATE organization_profiles SET [^;]+WHERE tenant_id = \$1 AND workspace_id = \$2 RETURNING id/)
  assert.match(memory, /INSERT INTO organization_profiles [^;]+ON CONFLICT DO NOTHING RETURNING id/)
})
