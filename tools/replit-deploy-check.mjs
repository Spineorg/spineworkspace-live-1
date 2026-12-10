import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const required = ['.replit', 'replit.nix', 'replit.md', '.agents/skills/spine-workspace/SKILL.md', 'packages/database/migrations/0003_living_memory.sql', 'packages/database/migrations/0003_living_memory_pg.sql', 'packages/database/migrations/0004_governed_execution.sql', 'packages/database/migrations/0004_governed_execution_pg.sql', 'packages/database/migrations/replit/meta/_journal.json']
for (const path of required) {
  if (!existsSync(join(root, path))) throw new Error(`Missing Replit setup artifact: ${path}`)
}
const config = read('.replit')
const externalPorts = (config.match(/externalPort\s*=/g) || []).length
if (externalPorts !== 1) throw new Error(`Autoscale requires exactly one externalPort; found ${externalPorts}`)
if (!config.includes('replitManagedMigrations = false')) throw new Error('Production migrations must remain explicitly governed')
if (!existsSync(join(root, 'apps/platform/dist/public/index.html'))) throw new Error('Platform production bundle is missing')
console.log(JSON.stringify({ state: 'configuration_validated', externalPorts, productionMigration: 'approval_required', deploymentComplete: false, reconciled: false }, null, 2))
