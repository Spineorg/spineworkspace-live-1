import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { mappingCatalog, mappingPreview } from './services/mapping-studio'
import { suggestMappings } from '@spineworkspace/mapping-studio'
import { mappingStudioRoutes } from './routes/mapping-studio'

beforeEach(() => {
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
  delete process.env.REPLIT_DEPLOYMENT
  process.env.NODE_ENV = 'test'
})

afterEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW
})

describe('Mapping Studio service', () => {
  it('exposes the reusable schema, KPI catalog and deterministic suggestions', () => {
    const catalog = mappingCatalog()
    expect(catalog.entities).toHaveLength(12)
    expect(catalog.kpis).toHaveLength(39)
    expect(catalog.suggestions[0].mappings).toHaveLength(6)
    expect(catalog.aiAssistance).toBe('not_invoked_deterministic_preview')
    expect(catalog.canonicalWrite).toBe('not_performed')
  })

  it('previews typed mappings and NRR without canonical writes', () => {
    const result = mappingPreview({ mappings: [suggestMappings()], kpiId: 'nrr', kpiValues: { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 } })
    expect(result.mappingResults.filter(mapping => mapping.status === 'accepted')).toHaveLength(5)
    expect(result.canonicalOutput.health_score).toBeNull()
    expect(result.kpiResult).toMatchObject({ state: 'computed', value: 107, targetState: 'watch' })
  })
})

describe('Mapping Studio authenticated headless routes', () => {
  it('fails closed when One Auth is not configured', async () => {
    const app = new Hono().route('/api/v1/mapping-studio', mappingStudioRoutes)
    const response = await app.request('/api/v1/mapping-studio/catalog')
    expect(response.status).toBe(503)
    expect((await response.json() as { reason: string }).reason).toBe('one_auth_not_configured')
  })

  it('returns scoped preview evidence in the development preview mode', async () => {
    process.env.GOVERNED_EXECUTION_PREVIEW = '1'
    const app = new Hono().route('/api/v1/mapping-studio', mappingStudioRoutes)
    const catalog = await app.request('/api/v1/mapping-studio/catalog')
    expect(catalog.status).toBe(200)
    expect((await catalog.json() as { scope: unknown }).scope).toEqual({ tenantId: 'tenant-development', workspaceId: 'workspace-development' })
    const preview = await app.request('/api/v1/mapping-studio/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mappings: [suggestMappings()], kpiId: 'nrr', kpiValues: { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 } }),
    })
    expect(preview.status).toBe(200)
    const body = await preview.json() as { kpiResult: { value: number }; canonicalWrite: string }
    expect(body.kpiResult.value).toBe(107)
    expect(body.canonicalWrite).toBe('not_performed')
  })
})
