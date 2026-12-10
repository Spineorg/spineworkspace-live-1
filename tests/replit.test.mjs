import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')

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
  for (const filename of ['0003_living_memory.sql', '0003_living_memory_pg.sql']) {
    const migration = read(`packages/database/migrations/${filename}`)
    assert(migration.includes('organization_profiles'))
    assert(migration.includes('organization_memory_events'))
    assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(migration))
  }
  const client = read('apps/workbench/src/memory.ts')
  assert(client.includes('/api/organization-memory/projection'))
  assert(client.includes('/api/organization-memory/connectors'))
  const auth = read('apps/workbench/src/auth.tsx')
  assert(auth.includes("template: 'spine-runtime'"))
  const service = read('apps/platform/api/services/organization-memory.ts')
  assert(service.includes("eventType: 'connector.proposed'"))
  const routes = read('apps/platform/api/routes/organization-memory.ts')
  assert(routes.includes("process.env.REPLIT_DEPLOYMENT !== '1'"))
})
