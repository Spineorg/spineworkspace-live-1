import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlatformApp } from './boot'
import * as oneAuth from './services/one-auth'
import { resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { syntheticExecutionAuthority } from './test-support/current-authority'

const originalEnv = {
  GOVERNED_EXECUTION_PREVIEW: process.env.GOVERNED_EXECUTION_PREVIEW,
  GOVERNED_EXECUTION_PERSISTENCE: process.env.GOVERNED_EXECUTION_PERSISTENCE,
  ORGANIZATION_MEMORY_PREVIEW: process.env.ORGANIZATION_MEMORY_PREVIEW,
  ORGANIZATION_MEMORY_PERSISTENCE: process.env.ORGANIZATION_MEMORY_PERSISTENCE,
  ONE_AUTH_JWKS_URL: process.env.ONE_AUTH_JWKS_URL,
  ONE_AUTH_ISSUER: process.env.ONE_AUTH_ISSUER,
  ONE_AUTH_AUDIENCE: process.env.ONE_AUTH_AUDIENCE,
  REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT,
  SPINE_GATEWAY_URL: process.env.SPINE_GATEWAY_URL,
  NODE_ENV: process.env.NODE_ENV,
}

function restoreEnv() {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

beforeEach(() => {
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.SPINE_GATEWAY_URL
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
  delete process.env.NODE_ENV
})

afterEach(() => {
  vi.restoreAllMocks()
  restoreEnv()
})

describe('Atlas #marketplace public catalogue API', () => {
  it('serves the 1,083-listing development catalogue with exact category counts and 0 installable', async () => {
    const app = createPlatformApp()
    const res = await app.request('/api/marketplace-catalog?profile=development')
    expect(res.status).toBe(200)
    const body = await res.json() as {
      state: string
      profile: string
      counts: { discoverable: number; installableByCurrentEvidence: number; byKind: Record<string, number> }
      categories: { id: string; label: string; count: number }[]
      authority: { discoveryOnly: boolean; installationGranted: boolean; executionGranted: boolean }
      filteredTotal: number
      page: number
      pageSize: number
      totalPages: number
      items: { id: string; installable: boolean; statusLabel: string }[]
    }
    expect(body.state).toBe('declared')
    expect(body.profile).toBe('development')
    expect(body.counts.discoverable).toBe(1083)
    expect(body.counts.installableByCurrentEvidence).toBe(0)
    // Exact 15 Atlas v9 category tabs
    expect(body.categories).toHaveLength(15)
    expect(body.categories.map(c => [c.id, c.count])).toEqual([
      ['all', 1083],
      ['mcp', 18],
      ['capability', 29],
      ['connector', 380],
      ['plugin', 18],
      ['skill', 66],
      ['workflow', 51],
      ['agent', 6],
      ['package', 25],
      ['service', 5],
      ['provider', 20],
      ['model', 465],
      ['claude', 381],
      ['domain', 13],
      ['setup', 10],
    ])
    expect(body.authority).toMatchObject({ discoveryOnly: true, installationGranted: false, executionGranted: false })
    expect(body.filteredTotal).toBe(1083)
    expect(body.items).toHaveLength(24)
    expect(body.items.every(item => item.installable === false)).toBe(true)
  })

  it('filters by kind, availability, search query, and exports JSON', async () => {
    const app = createPlatformApp()
    const searchRes = await app.request('/api/marketplace-catalog?profile=customer_zero&kind=connector&q=hubspot')
    expect(searchRes.status).toBe(200)
    const searchBody = await searchRes.json() as {
      counts: { discoverable: number }
      filteredTotal: number
      items: { id: string; name: string }[]
    }
    expect(searchBody.counts.discoverable).toBe(1082)
    expect(searchBody.filteredTotal).toBe(2)
    expect(searchBody.items.map(item => item.id)).toEqual(['hubspot', 'hubspot-marketing'])

    // Verify both Spine Network MCP and HubSpot item details show Installation unavailable
    for (const id of ['spine-network-mcp', 'hubspot']) {
      const detailRes = await app.request(`/api/marketplace-catalog/${id}?profile=development`)
      expect(detailRes.status).toBe(200)
      const detail = await detailRes.json() as {
        profiles: string[]
        item: { id: string; installable: boolean; statusLabel: string; sourceRecordUrl: string }
        related: { id: string }[]
      }
      expect(detail.item.id).toBe(id)
      expect(detail.item.installable).toBe(false)
      expect(detail.item.statusLabel).toBe('Catalogue only · Installation unavailable')
      expect(detail.profiles).toEqual(['development', 'customer_zero', 'external'])
      expect(detail.item.sourceRecordUrl).toContain('Spineorg/spine-marketplace')
      expect(detail.related.length).toBeGreaterThan(0)
    }

    // Companion collections: Claude plugins (381), Domain packs (13), Distribution (10)
    const claudeRes = await app.request('/api/marketplace-catalog?kind=claude')
    expect(claudeRes.status).toBe(200)
    expect((await claudeRes.json() as { filteredTotal: number }).filteredTotal).toBe(381)

    const domainRes = await app.request('/api/marketplace-catalog?kind=domain')
    expect(domainRes.status).toBe(200)
    expect((await domainRes.json() as { filteredTotal: number }).filteredTotal).toBe(13)

    const setupRes = await app.request('/api/marketplace-catalog?kind=setup')
    expect(setupRes.status).toBe(200)
    expect((await setupRes.json() as { filteredTotal: number }).filteredTotal).toBe(10)

    const missing = await app.request('/api/marketplace-catalog/does-not-exist-xyz')
    expect(missing.status).toBe(404)

    const exported = await app.request('/api/marketplace-catalog/export?profile=external')
    expect(exported.status).toBe(200)
    expect(exported.headers.get('content-disposition')).toContain('spine-marketplace-catalog-external.json')
    const exportedJson = await exported.json() as {
      profile: string
      checksum: string
      authority: { installationGranted: boolean; executionGranted: boolean }
      counts: { discoverable: number; installableByCurrentEvidence: number }
      packages: unknown[]
      companions: { counts: { claude: number; domain: number; setup: number } }
    }
    expect(exportedJson.profile).toBe('external')
    expect(exportedJson.counts.discoverable).toBe(1082)
    expect(exportedJson.counts.installableByCurrentEvidence).toBe(0)
    expect(exportedJson.packages).toHaveLength(1082)
    expect(exportedJson.authority).toMatchObject({ installationGranted: false, executionGranted: false })
    expect(exportedJson.checksum).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(exportedJson.companions.counts).toEqual({ claude: 381, domain: 13, setup: 10 })
  })
})

describe('Atlas #workbench/0-#workbench/6 BFF contract', () => {
  it('fails closed on /api/session and /api/workbench when One Auth is unconfigured', async () => {
    delete process.env.GOVERNED_EXECUTION_PREVIEW
    delete process.env.ORGANIZATION_MEMORY_PREVIEW
    const app = createPlatformApp()

    const sessionRes = await app.request('/api/session')
    expect(sessionRes.status).toBe(503)
    expect(await sessionRes.json()).toMatchObject({ state: 'configuration_required', authenticated: false })

    const bootstrapRes = await app.request('/api/workbench?op=bootstrap')
    expect(bootstrapRes.status).toBe(503)
    expect(await bootstrapRes.json()).toMatchObject({ state: 'configuration_required' })
  })

  it('executes the end-to-end Atlas Workbench loop: session -> bootstrap -> canvas -> connections -> ask -> propose -> reject -> approve -> execution', async () => {
    process.env.GOVERNED_EXECUTION_PREVIEW = '1'
    process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
    process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
    process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'

    const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
    const principalId = 'founder-dev'
    const authSpy = vi.spyOn(oneAuth, 'resolveOneAuthPrincipal').mockResolvedValue({
      principal: { ...scope, subjectId: principalId, subjectType: 'user', profile: 'development', profileVerified: true, authenticated: true },
      identity: { ...scope, principalId, credentialExpiresAt: Math.floor(Date.now() / 1000) + 300, issuer: 'https://issuer.example', claims: {} },
    })

    const app = createPlatformApp({
      executionAuthority: syntheticExecutionAuthority([
        scope,
        { tenantId: 'tenant-foreign', workspaceId: 'workspace-foreign' },
      ], { principalId, role: 'owner' }),
    })

    // #workbench/0: session & bootstrap
    const sessionRes = await app.request('/api/session')
    expect(sessionRes.status).toBe(200)
    const sessionBody = await sessionRes.json() as { authenticated: boolean; tenantId: string; permittedDomains: string[] }
    expect(sessionBody.authenticated).toBe(true)
    expect(sessionBody.tenantId).toBe('tenant-development')
    expect(sessionBody.permittedDomains.length).toBeGreaterThan(0)

    const bootRes = await app.request('/api/workbench?op=bootstrap')
    expect(bootRes.status).toBe(200)
    const bootBody = await bootRes.json() as { op: string; counts: { bindings: number; discoverableCatalog: number } }
    expect(bootBody.op).toBe('bootstrap')
    expect(bootBody.counts.bindings).toBeGreaterThanOrEqual(1)
    expect(bootBody.counts.discoverableCatalog).toBe(1083)

    // #workbench/1: canvas
    const canvasRes = await app.request('/api/workbench?op=canvas')
    expect(canvasRes.status).toBe(200)
    expect(await canvasRes.json()).toMatchObject({ op: 'canvas', state: 'observed' })

    // #workbench/5: connections (must never leak credentialRef)
    const connRes = await app.request('/api/workbench?op=connections')
    expect(connRes.status).toBe(200)
    const connText = await connRes.text()
    expect(connText).not.toContain('credentialRef')
    expect(connText).not.toContain('vault://')
    const connBody = JSON.parse(connText) as { op: string; browserDirectAccess: boolean; integrations: { id: string }[] }
    expect(connBody.op).toBe('connections')
    expect(connBody.browserDirectAccess).toBe(false)
    expect(connBody.integrations[0]?.id).toBe('conn_salesforce_revenue')

    // #workbench/2: Twin ask (read-only)
    const askRes = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'ask', prompt: 'Explain overdue receivables for Acme' }),
    })
    expect(askRes.status).toBe(200)
    expect(await askRes.json()).toMatchObject({ op: 'ask', readOnly: true, canonicalWrite: false })

    // #workbench/2 -> #workbench/3: propose then REJECT stops execution
    const propose1 = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'propose',
        bindingId: 'conn_salesforce_revenue',
        operation: 'connector.binding.suspend',
        intent: 'Pause stale sync pending finance verification',
        payload: { bindingId: 'conn_salesforce_revenue', reason: 'Pause stale sync' },
        expectedState: { state: 'suspended' },
      }),
    })
    expect(propose1.status).toBe(201)
    const plan1 = (await propose1.json() as { plan: { planHash: string; state: string } }).plan
    expect(plan1.state).toBe('proposal')

    const rejectRes = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'decide',
        planHash: plan1.planHash,
        decision: 'reject',
        auditReason: 'Hold until finance reviews invoice',
        reviewedPlanHash: plan1.planHash,
      }),
    })
    expect(rejectRes.status).toBe(200)

    // Re-deciding an already rejected package must return 409 conflict
    const secondDecide = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'decide',
        planHash: plan1.planHash,
        decision: 'approve',
        auditReason: 'Attempt replay on rejected plan',
        reviewedPlanHash: plan1.planHash,
      }),
    })
    expect(secondDecide.status).toBe(409)

    // #workbench/2 -> #workbench/3 -> #workbench/4: propose -> approve -> execution state
    const propose2 = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'propose',
        bindingId: 'conn_salesforce_revenue',
        operation: 'connector.binding.suspend',
        intent: 'Suspend stale Salesforce connector after approval',
        payload: { bindingId: 'conn_salesforce_revenue', reason: 'Confirmed sync pause' },
        expectedState: { state: 'suspended' },
      }),
    })
    expect(propose2.status).toBe(201)
    const plan2 = (await propose2.json() as { plan: { planHash: string } }).plan

    const approveRes = await app.request('/api/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'decide',
        planHash: plan2.planHash,
        decision: 'approve',
        auditReason: 'Approved by founder after verification',
        reviewedPlanHash: plan2.planHash,
      }),
    })
    expect(approveRes.status).toBe(200)

    const execRes = await app.request(`/api/workbench?op=execution&id=${encodeURIComponent(plan2.planHash)}`)
    expect(execRes.status).toBe(200)
    const execBody = await execRes.json() as { op: string; plan: { state: string }; receipt: { stage: string } | null }
    expect(execBody.op).toBe('execution')
    expect(['approved', 'executing', 'reconciled']).toContain(execBody.plan.state)
    expect(execBody.receipt).not.toBeNull()

    // Cross-tenant isolation: foreign tenant cannot read tenant-development's execution plan
    authSpy.mockResolvedValue({
      principal: { tenantId: 'tenant-foreign', workspaceId: 'workspace-foreign', subjectId: principalId, subjectType: 'user', profile: 'development', profileVerified: true, authenticated: true },
      identity: { tenantId: 'tenant-foreign', workspaceId: 'workspace-foreign', principalId, credentialExpiresAt: Math.floor(Date.now() / 1000) + 300, issuer: 'https://issuer.example', claims: {} },
    })
    const foreignExec = await app.request(`/api/workbench?op=execution&id=${encodeURIComponent(plan2.planHash)}`)
    expect(foreignExec.status).toBe(404)
  })
})
