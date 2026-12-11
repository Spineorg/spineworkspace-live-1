import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const manifest = JSON.parse(readFileSync(join(root, 'infra/composio/runtime.json'), 'utf8'))
const dryRun = process.env.RUN_COMPOSIO_SYNC !== '1'
for (const [id, connector] of Object.entries(manifest.connectors)) {
  if (!connector.provisioningPlane || !connector.authScheme || !Array.isArray(connector.scopes)) throw new Error(`Invalid Composio connector: ${id}`)
}
console.log(JSON.stringify({ state: dryRun ? 'declared' : 'configuration_required', runtimeRole: manifest.runtimeRole, connectors: Object.keys(manifest.connectors).length, compute: false, installed: false, bound: false, authorized: false, executable: false }, null, 2))
