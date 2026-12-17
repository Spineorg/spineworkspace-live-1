import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateReplitConfig } from './replit-config.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const required = ['.replit', 'replit.md', '.agents/skills/spine-workspace/SKILL.md', 'packages/database/migrations/0003_living_memory.sql', 'packages/database/migrations/0003_living_memory_pg.sql', 'packages/database/migrations/0004_governed_execution.sql', 'packages/database/migrations/0004_governed_execution_pg.sql', 'packages/database/migrations/replit/meta/_journal.json']
for (const path of required) {
  if (!existsSync(join(root, path))) throw new Error(`Missing Replit setup artifact: ${path}`)
}
const config = read('.replit')
const { externalPorts } = validateReplitConfig(config)
for (const key of ['VITE_PLATFORM_APP_URL', 'VITE_WORKSPACE_APP_URL']) {
  const value = process.env[key]?.trim()
  if (!value) throw new Error(`Missing production app destination: ${key}`)
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`Production app destination must be a valid HTTPS URL: ${key}`)
  }
  if (url.protocol !== 'https:') throw new Error(`Production app destination must be a valid HTTPS URL: ${key}`)
}
if (!existsSync(join(root, 'apps/platform/dist/public/index.html'))) throw new Error('Platform production bundle is missing')
console.log(JSON.stringify({ state: 'configuration_validated', externalPorts, productionMigration: 'approval_required', deploymentComplete: false, reconciled: false }, null, 2))
