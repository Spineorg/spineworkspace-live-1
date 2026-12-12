import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { validateReplitConfig } from '../tools/replit-config.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')

test('Replit configuration rejects HTML responses before deployment preflight', () => {
  const config = read('.replit')
  assert.deepEqual(validateReplitConfig(config), { externalPorts: 1 })
  for (const html of ['<!doctype html><html><body>Bad gateway</body></html>', '<html><head></head><body>Login</body></html>']) {
    assert.throws(() => validateReplitConfig(html), /expected TOML but received HTML/)
  }
})

test('Replit configuration has one public port and governed migrations', () => {
  const config = read('.replit')
  assert.equal((config.match(/externalPort\s*=/g) || []).length, 1)
  assert(config.includes('localPort = 3000\nexternalPort = 80'))
  assert(config.includes('localPort = 3001'))
  assert(config.includes('localPort = 3002'))
  assert(config.includes('replitManagedMigrations = false'))
  assert(config.includes('postBuild = "node tools/replit-deploy-check.mjs"'))
  assert(!read('.replitignore').includes('.env.example'))
})

test('Replit documentation and project Skill cover the living-memory workflow', () => {
  for (const path of ['replit.md', '.agents/skills/spine-workspace/SKILL.md', 'replit.nix']) assert(existsSync(join(root, path)))
  const guide = read('replit.md')
  for (const setting of ['VITE_CLERK_PUBLISHABLE_KEY', 'DATABASE_URL', 'ONE_AUTH_JWKS_URL', 'ORGANIZATION_MEMORY_PREVIEW', 'WORKBENCH_ORIGINS']) assert(guide.includes(setting))
  assert(guide.includes('Development and production databases'))
  const skill = read('.agents/skills/spine-workspace/SKILL.md')
  assert(skill.includes('connector.proposed'))
  assert(skill.includes('Workbench displays the new connector'))
})

test('Replit deployment check validates the prepared bundle without publishing', () => {
  const result = spawnSync(process.execPath, ['tools/replit-deploy-check.mjs'], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const evidence = JSON.parse(result.stdout)
  assert.equal(evidence.state, 'configuration_validated')
  assert.equal(evidence.externalPorts, 1)
  assert.equal(evidence.deploymentComplete, false)
  assert.equal(evidence.reconciled, false)
})

test('living-memory schema and Workbench client use one projection contract', () => {
  for (const filename of ['0003_living_memory.sql', '0003_living_memory_pg.sql', '0004_governed_execution.sql', '0004_governed_execution_pg.sql']) {
    const migration = read(`packages/database/migrations/${filename}`)
    if (filename.startsWith('0003')) {
      assert(migration.includes('organization_profiles'))
      assert(migration.includes('organization_memory_events'))
    } else {
      assert(migration.includes('tenant_connector_bindings'))
      assert(migration.includes('governed_action_plans'))
      assert(migration.includes('sync_journal_events'))
    }
    assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(migration))
  }
  const client = read('apps/platform/src/workbench/memory.ts')
  assert(client.includes('/api/organization-memory/projection'))
  assert(client.includes('/api/organization-memory/connectors'))
  const auth = read('apps/platform/src/workbench/auth.tsx')
  assert(auth.includes("template: 'spine-runtime'"))
  const service = read('apps/platform/api/services/organization-memory.ts')
  assert(service.includes("eventType: 'connector.proposed'"))
  const execution = read('apps/platform/api/services/governed-execution.ts')
  assert(execution.includes("stage: matched ? 'reconciled' : 'readback_failed'"))
  const routes = read('apps/platform/api/routes/organization-memory.ts')
  assert(routes.includes("process.env.REPLIT_DEPLOYMENT !== '1'"))
})


test('host ingestion and Twin Loop Flow reuse governed memory without duplicate cycles', () => {
  const ingestion = read('apps/platform/api/services/ingestion.ts')
  assert(ingestion.includes('normalizeHostRecord'))
  assert(ingestion.includes('originEventId'))
  assert(ingestion.includes("state: 'deduplicated'"))
  assert(ingestion.includes("state: 'host_record_ingested'"))
  const twin = read('apps/platform/src/workbench/TwinActions.tsx')
  for (const control of ['Store in Spine', 'Ask your Twin', 'Assign your Twin', "Approve Twin's Action"]) assert(twin.includes(control))
  const execution = read('apps/platform/api/services/governed-execution.ts')
  assert(execution.includes("stage: matched ? 'reconciled' : 'readback_failed'"))
})


test('compile-time projections stay deterministic and runtime tool calling uses persisted bindings', () => {
  const compiler = read('apps/platform/scripts/compile-bindings.mjs')
  assert(!compiler.includes('/mnt/agents/output/websites/'))
  assert(compiler.includes('SPINE_MARKETPLACE_REVISION'))
  const compiled = spawnSync(process.execPath, ['apps/platform/scripts/compile-bindings.mjs'], { cwd: root, encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  const index = JSON.parse(read('apps/platform/contracts/marketplace-bindings/index.json'))
  assert.equal(index.source.revision, 'f280b53e8f77b9182da70d585d5a7b2fe9825506')
  const resolver = read('apps/platform/api/services/governed-execution.ts')
  assert(resolver.includes('resolvePersistedBinding'))
  assert(resolver.includes("state: 'eligible_for_governed_dispatch'") === false)
  assert(resolver.includes("execution: { eligible: executionEligible }") === false)
})
