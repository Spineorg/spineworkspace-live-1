import { afterEach, describe, expect, it } from 'vitest'
import { createPlatformApp } from './boot'

const original = { origins: process.env.WORKBENCH_ORIGINS, node: process.env.NODE_ENV }
afterEach(() => {
  if (original.origins === undefined) delete process.env.WORKBENCH_ORIGINS
  else process.env.WORKBENCH_ORIGINS = original.origins
  process.env.NODE_ENV = original.node
})

describe('separate frontend origin at the actual Platform entry point', () => {
  it('accepts only the configured frontend origin for bearer tRPC preflight and readiness', async () => {
    process.env.WORKBENCH_ORIGINS = 'https://isolated-preview.example.invalid'
    const app = createPlatformApp()
    const origin = process.env.WORKBENCH_ORIGINS
    const preflight = await app.request('/api/trpc/platform.environment.configuration', {
      method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,idempotency-key' },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization')
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Idempotency-Key')
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
    const readiness = await app.request('/api/health/ready', { headers: { origin } })
    expect(readiness.status).toBe(503)
    expect(readiness.headers.get('access-control-allow-origin')).toBe(origin)
    expect(await readiness.json()).toMatchObject({ ready: false, status: 'configuration_required' })
    const rpc = await app.request('/api/trpc/platform.environment.configuration', { headers: { origin } })
    expect(rpc.headers.get('access-control-allow-origin')).toBe(origin)
    expect(rpc.headers.get('vary')).toContain('Origin')
    expect(rpc.headers.get('access-control-allow-credentials')).toBeNull()
    const denied = await app.request('/api/trpc/platform.environment.configuration', { method: 'POST', headers: { origin: 'https://unregistered.example.invalid' } })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ error: 'origin_forbidden' })
  })

  it('requires a registered production frontend origin', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.WORKBENCH_ORIGINS
    const response = await createPlatformApp().request('/api/trpc/platform.environment.configuration', {
      method: 'OPTIONS', headers: { origin: 'https://isolated-preview.example.invalid' },
    })
    expect(response.status).toBe(403)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })
})
