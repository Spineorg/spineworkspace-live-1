import { createService, startService } from '../../shared/service'
import { TenantMcpPool } from '../../mcp-pool/src/tenant-mcp-pool'

export { TenantMcpPool }

const app = createService({ name: 'gateway', version: '2026-11-28.v1', owner: 'Platform Runtime', contract: 'spine-gateway.v1' })
app.get('/api/v1/connectors/catalog', async c => {
  const upstream = process.env.UPSTREAM_GATEWAY_URL?.trim()
  if (!upstream) return c.json({ state: 'configuration_required', reason: 'UPSTREAM_GATEWAY_URL is required' }, 503)
  let parsed: URL
  try { parsed = new URL(upstream) }
  catch { return c.json({ state: 'configuration_invalid', reason: 'UPSTREAM_GATEWAY_URL must be a valid URL' }, 503) }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:')) {
    return c.json({ state: 'configuration_invalid', reason: 'UPSTREAM_GATEWAY_URL must be an HTTPS URL without credentials, query, or fragment' }, 503)
  }
  try {
    const response = await fetch(upstream, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    const payload = await response.json()
    return c.json({ state: response.ok ? 'observed' : 'unavailable', status: response.status, source: upstream, payload }, response.ok ? 200 : 503)
  } catch {
    return c.json({ state: 'unavailable', reason: 'upstream_observation_failed', source: upstream }, 503)
  }
})
startService(app, 4101)
export default app
