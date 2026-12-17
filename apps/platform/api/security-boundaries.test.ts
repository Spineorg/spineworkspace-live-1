import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import type { HttpBindings } from '@hono/node-server'
import { createRateLimit } from './lib/rate-limit'
import { workbenchOrigins } from './lib/workbench-cors'
import { createOnboardingStore } from './services/onboarding-store'
import { scopeFor } from './routes/governed-execution'

const originalNodeEnv = process.env.NODE_ENV

beforeEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.WORKBENCH_ORIGINS
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
})

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  delete process.env.SERVICE_OBSERVED_AT
})

describe('Platform security boundaries', () => {
  it('never grants localhost CORS fallback in production or Replit deployment mode', () => {
    expect(workbenchOrigins({ NODE_ENV: 'production' })).toEqual([])
    expect(workbenchOrigins({ NODE_ENV: 'test', REPLIT_DEPLOYMENT: '1' })).toEqual([])
    expect(workbenchOrigins({ NODE_ENV: 'test' })).toContain('http://localhost:3001')
    expect(workbenchOrigins({ NODE_ENV: 'test' })).toContain('http://localhost:3002')
    expect(workbenchOrigins({ NODE_ENV: 'production', WORKBENCH_ORIGINS: 'https://workbench.example.test' })).toEqual(['https://workbench.example.test'])
  })

  it('bounds repeated requests and returns retry metadata', async () => {
    const app = new Hono<{ Bindings: HttpBindings }>()
    app.use('*', createRateLimit({ windowMs: 60_000, limit: 2 }))
    app.get('/resource', c => c.json({ state: 'observed' }))
    expect((await app.request('/resource')).status).toBe(200)
    expect((await app.request('/resource')).status).toBe(200)
    const limited = await app.request('/resource')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).not.toBeNull()
    expect(await limited.json()).toMatchObject({ state: 'rate_limited', reason: 'too_many_requests' })
  })

  it('fails closed when production onboarding persistence is not configured', () => {
    process.env.NODE_ENV = 'production'
    delete process.env.ONBOARDING_PERSISTENCE
    delete process.env.DATABASE_URL
    expect(() => createOnboardingStore()).toThrow('onboarding_persistent_store_required')
  })

  it('does not activate governed preview authentication in production', async () => {
    process.env.NODE_ENV = 'production'
    process.env.GOVERNED_EXECUTION_PREVIEW = '1'
    expect(await scopeFor(new Request('https://platform.example.test/api/governed-execution/plans'))).toEqual({ error: 'one_auth_not_configured' })
  })

  it('limits tRPC request bodies and keeps health timestamps private', async () => {
    process.env.SERVICE_OBSERVED_AT = '2026-12-11T00:00:00.000Z'
    const { default: app } = await import('./boot')
    const oversized = await app.request('/api/trpc/platform.onboarding.plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"value":"${'x'.repeat(1024 * 1024)}"}`,
    })
    expect(oversized.status).toBe(413)

    const health = await app.request('/health')
    expect(health.status).toBe(200)
    const healthBody = await health.json() as Record<string, unknown>
    expect(healthBody).toMatchObject({ service: 'platform', observed: true, evidence: 'observed' })
    expect(JSON.stringify(healthBody)).not.toContain('2026-12-11T00:00:00.000Z')
  })
})
