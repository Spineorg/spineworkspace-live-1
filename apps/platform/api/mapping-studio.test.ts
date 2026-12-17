import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { mappingCatalog, mappingPreview } from './services/mapping-studio'
import { suggestMappings } from '@spineworkspace/mapping-studio'
import { createMappingStudioRoutes, mappingStudioRoutes } from './routes/mapping-studio'
import { appRouter } from './router'
import * as oneAuth from './services/one-auth'
import { syntheticExecutionAuthority } from './test-support/current-authority'

beforeEach(() => {
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
  delete process.env.REPLIT_DEPLOYMENT
  process.env.NODE_ENV = 'test'
})

afterEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  vi.restoreAllMocks()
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

  it('keeps field previews available without giving the development sample KPI authority', async () => {
    process.env.GOVERNED_EXECUTION_PREVIEW = '1'
    const app = new Hono().route('/api/v1/mapping-studio', mappingStudioRoutes)
    const catalog = await app.request('/api/v1/mapping-studio/catalog')
    expect(catalog.status).toBe(200)
    expect(await catalog.json()).toMatchObject({
      canMapKpis: false,
      scope: { tenantId: 'tenant-development', workspaceId: 'workspace-development' },
    })
    const preview = await app.request('/api/v1/mapping-studio/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mappings: [suggestMappings()] }),
    })
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({
      kpiResult: { value: null, evidence: 'kpi_preview_not_requested' },
      canonicalWrite: 'not_performed',
    })
    expect((await app.request('/api/v1/mapping-studio/preview', kpiRequest())).status).toBe(503)
  })
})

const kpiInput = () => ({
  mappings: [suggestMappings()], kpiId: 'nrr',
  kpiValues: { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 },
})
const kpiRequest = () => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(kpiInput()),
})

function fixture(role: string) {
  const scope = { tenantId: 'fixture-tenant', workspaceId: 'fixture-workspace' }
  const principalId = 'fixture-reviewer'
  vi.spyOn(oneAuth, 'resolveOneAuthPrincipal').mockResolvedValue({
    principal: { ...scope, subjectType: 'user', subjectId: principalId, authenticated: true, profileVerified: true, profile: 'development' },
    identity: { ...scope, principalId, credentialExpiresAt: Math.floor(Date.now() / 1000) + 60, issuer: 'https://fixture.example', claims: { role: 'admin' } },
  })
  const { membership } = syntheticExecutionAuthority([scope], { principalId, role })
  return {
    rest: new Hono().route('/api/v1/mapping-studio', createMappingStudioRoutes(membership)),
    trpc: appRouter.createCaller({ req: new Request('https://fixture.example/api/trpc'), resHeaders: new Headers(), membership }).platform.mappingStudio,
  }
}

describe('KPI mapping requires current admin membership', () => {
  it.each(['member', 'owner', 'manager'])('denies %s in REST and tRPC even when the token claims admin', async role => {
    const { rest, trpc } = fixture(role)
    expect(await trpc.catalog()).toMatchObject({ canMapKpis: false })
    await expect(trpc.preview(kpiInput())).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'kpi_mapping_admin_required' })
    expect((await rest.request('/api/v1/mapping-studio/preview', kpiRequest())).status).toBe(403)
    expect(await trpc.preview({ mappings: [suggestMappings()] })).toMatchObject({
      kpiResult: { value: null, evidence: 'kpi_preview_not_requested' },
    })
  })

  it('allows the current interactive admin to preview a KPI through either API', async () => {
    const { rest, trpc } = fixture('admin')
    expect(await trpc.catalog()).toMatchObject({ canMapKpis: true })
    expect(await trpc.preview(kpiInput())).toMatchObject({ kpiResult: { value: 107 } })
    const response = await rest.request('/api/v1/mapping-studio/preview', kpiRequest())
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ canonicalWrite: 'not_performed', kpiResult: { value: 107 } })
  })
})
