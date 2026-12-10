import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createService, startService } from '../../shared/service'

const app = createService({ name: 'marketplace', version: '2026-11-28.v1', owner: 'Marketplace Platform', contract: 'spine-profile-bindings.v1' })
app.get('/api/v1/bindings/:profile', async c => {
  const profile = c.req.param('profile')
  if (!['development', 'customer_zero', 'external'].includes(profile)) return c.json({ error: 'unknown_runtime_profile' }, 404)
  try {
    const source = resolve(process.cwd(), '../..', 'apps/platform/contracts/marketplace-bindings', `${profile}.json`)
    const document = JSON.parse(await readFile(source, 'utf8'))
    return c.json({ state: 'compiled', profile, sourceRevision: document.source.revision, authority: document.authority, counts: document.counts, packages: document.packages.slice(0, 50) })
  } catch {
    return c.json({ state: 'unavailable', reason: 'compiled_binding_not_found', profile }, 503)
  }
})
startService(app, 4103)
export default app
