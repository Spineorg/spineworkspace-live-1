import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { validateReplitConfig } from '../tools/replit-config.mjs'
import { checkBindings } from '../apps/platform/scripts/compile-bindings.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const bindingPath = join(root, 'apps/platform/contracts/marketplace-bindings')
const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`
const readSnapshot = (directory, filename) => JSON.parse(readFileSync(join(directory, filename), 'utf8'))
const writeSnapshot = (directory, filename, value) => writeFileSync(join(directory, filename), JSON.stringify(value, null, 2) + '\n')
function copiedSnapshot(t) {
  const directory = mkdtempSync(join(tmpdir(), 'spine-binding-check-'))
  cpSync(bindingPath, directory, { recursive: true })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}
function updateTestPin(directory, ...filenames) {
  const lock = readSnapshot(directory, 'snapshot-lock.json')
  for (const filename of filenames) lock.files[filename] = sha256(readFileSync(join(directory, filename)))
  writeSnapshot(directory, 'snapshot-lock.json', lock)
}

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
  for (const path of ['.replit', 'replit.md', '.agents/skills/spine-workspace/SKILL.md']) assert(existsSync(join(root, path)))
  const guide = read('replit.md')
  for (const setting of ['VITE_CLERK_PUBLISHABLE_KEY', 'DATABASE_URL', 'ONE_AUTH_JWKS_URL', 'ORGANIZATION_MEMORY_PREVIEW', 'WORKBENCH_ORIGINS']) assert(guide.includes(setting))
  assert.match(read('.replit'), /^modules = \[.*"nodejs-22"/m)
  assert(read('.replit').includes('corepack prepare pnpm@9.15.9'))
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
  assert(auth.includes("from '../providers/auth'"))
  assert(read('apps/platform/src/providers/auth.tsx').includes("template: 'spine-runtime'"))
  const service = read('apps/platform/api/services/organization-memory.ts')
  assert(service.includes("eventType: 'connector.proposed'"))
  // Execution ordering and replay are exercised through the actual routes in
  // apps/platform/api/governed-execution.integration.test.ts.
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
  for (const control of ['Store in Spine', 'Ask your Twin', 'Assign your Twin', 'Review frozen action', 'Approve frozen action', 'Recover readback']) assert(twin.includes(control))
  // Execution ordering and replay are exercised through the actual routes in
  // apps/platform/api/governed-execution.integration.test.ts.
})


test('pinned compile-time projections retain integrity and runtime tool calling uses persisted bindings', () => {
  const compiler = read('apps/platform/scripts/compile-bindings.mjs')
  assert(!compiler.includes('/mnt/agents/output/websites/'))
  assert(compiler.includes('SPINE_MARKETPLACE_REVISION'))
  const checked = spawnSync(process.execPath, ['apps/platform/scripts/compile-bindings.mjs', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr)
  const evidence = JSON.parse(checked.stdout)
  assert.equal(evidence.state, 'snapshot_verified')
  assert.equal(evidence.catalogRegenerated, false)
  assert.equal(evidence.providerReadback, 'not_observed')
  const index = JSON.parse(read('apps/platform/contracts/marketplace-bindings/index.json'))
  assert.equal(index.source.revision, 'f280b53e8f77b9182da70d585d5a7b2fe9825506')
  const resolver = read('apps/platform/api/services/governed-execution.ts')
  assert(resolver.includes('resolvePersistedBinding'))
  assert(resolver.includes("state: 'eligible_for_governed_dispatch'") === false)
  assert(resolver.includes("execution: { eligible: executionEligible }") === false)
})

test('snapshot check is read-only and independent of an external catalog path', t => {
  const directory = copiedSnapshot(t)
  const lock = readSnapshot(directory, 'snapshot-lock.json')
  const before = Object.fromEntries(Object.keys(lock.files).map(filename => [filename, readFileSync(join(directory, filename))]))
  const result = checkBindings({ directory })
  assert.equal(result.catalogRegenerated, false)
  for (const [filename, bytes] of Object.entries(before)) assert.deepEqual(readFileSync(join(directory, filename)), bytes)
  const checked = spawnSync(process.execPath, [join(root, 'apps/platform/scripts/compile-bindings.mjs'), '--check'], {
    cwd: directory, encoding: 'utf8', env: { ...process.env, SPINE_MARKETPLACE_ROOT: join(directory, 'missing-catalog'), SPINE_MARKETPLACE_REVISION: lock.catalogRevision },
  })
  assert.equal(checked.status, 0, checked.stderr)
  assert.equal(JSON.parse(checked.stdout).state, 'snapshot_verified')
})

test('independent snapshot pin rejects coordinated package and index checksum changes', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  const index = readSnapshot(directory, 'index.json')
  document.packages[0].name = 'altered listing'
  document.checksum = sha256(JSON.stringify(document.packages))
  index.profiles[0].checksum = document.checksum
  writeSnapshot(directory, 'development.json', document)
  writeSnapshot(directory, 'index.json', index)
  assert.throws(() => checkBindings({ directory }), /Pinned snapshot drift/)
})

test('snapshot check refuses a different requested catalog revision', t => {
  const directory = copiedSnapshot(t)
  assert.throws(() => checkBindings({ directory, expectedRevision: '0'.repeat(40) }), /Requested catalog revision differs/)
})

test('snapshot check rejects authorization grants even if the file pin is refreshed', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  document.authority.executionGranted = true
  writeSnapshot(directory, 'development.json', document)
  updateTestPin(directory, 'development.json')
  assert.throws(() => checkBindings({ directory }), /executionGranted must remain false/)
})

test('snapshot check rejects weaker runtime gates even if checksums and pins are refreshed', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  const index = readSnapshot(directory, 'index.json')
  document.packages[0].runtimeGate.requiredLevel = 0
  document.checksum = sha256(JSON.stringify(document.packages))
  index.profiles[0].checksum = document.checksum
  writeSnapshot(directory, 'development.json', document)
  writeSnapshot(directory, 'index.json', index)
  updateTestPin(directory, 'development.json', 'index.json')
  assert.throws(() => checkBindings({ directory }), /runtime gate drift/)
})

test('catalog regeneration requires an explicit source instead of a sibling checkout fallback', () => {
  const env = { ...process.env }
  delete env.SPINE_MARKETPLACE_ROOT
  delete env.SPINE_MARKETPLACE_REVISION
  const compiled = spawnSync(process.execPath, ['apps/platform/scripts/compile-bindings.mjs', '--compile'], { cwd: root, encoding: 'utf8', env })
  assert.notEqual(compiled.status, 0)
  assert.match(compiled.stderr, /Catalog regeneration requires an explicitly authorized SPINE_MARKETPLACE_ROOT/)
})
