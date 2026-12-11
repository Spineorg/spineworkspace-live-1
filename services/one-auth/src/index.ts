import { createService, startService } from '../../shared/service'

const app = createService({ name: 'one-auth', version: '2026-11-28.v1', owner: 'Identity Platform', contract: 'one-auth-oauth.v1' })
app.get('/.well-known/oauth-authorization-server', async c => {
  const source = 'https://auth.spineworkspace.com/.well-known/oauth-authorization-server'
  try {
    const response = await fetch(source, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    const metadata = await response.json()
    return c.json({ state: response.ok ? 'observed' : 'unavailable', status: response.status, source, metadata, sessionVerified: false }, response.ok ? 200 : 503)
  } catch {
    return c.json({ state: 'unavailable', source, sessionVerified: false }, 503)
  }
})
app.get('/api/v1/session', c => c.json({ authenticated: false, reason: 'one_auth_required', destination: null }))
startService(app, 4102)
export default app
