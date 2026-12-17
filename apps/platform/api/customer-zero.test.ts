import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { assignCustomerZeroObjective, customerZeroDataset, getCustomerZeroActivationProjection, resetCustomerZeroPreview, runCustomerZeroOperation } from './services/customer-zero'
import { customerZeroProfile, customerZeroTenantId } from '../../../contracts/customer-zero-blueprint'
import { CUSTOMER_ZERO_TENANT_ID } from '../../../packages/types/src/customer-zero'

beforeEach(() => {
  resetCustomerZeroPreview()
  process.env.CUSTOMER_ZERO_PREVIEW = '1'
  process.env.NODE_ENV = 'test'
  delete process.env.REPLIT_DEPLOYMENT
})

const browserOrigin = 'http://localhost:3001'
const originalEnvironment = { ...process.env }
const restoredKeys = ['WORKBENCH_ORIGINS', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE']

afterEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.CUSTOMER_ZERO_PREVIEW
  delete process.env.REPLIT_DEPLOYMENT
  for (const key of restoredKeys) {
    if (originalEnvironment[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnvironment[key]
  }
})

describe('Customer Zero universal schema and synthetic ecosystem', () => {
  it('scopes the blueprint to the canonical Customer Zero tenant id', () => {
    expect(customerZeroTenantId).toBe(CUSTOMER_ZERO_TENANT_ID)
    expect(customerZeroProfile.tenantId).toBe(CUSTOMER_ZERO_TENANT_ID)
  })

  it('validates exact seed targets and the cross-provider Acme Account 360', () => {
    expect(customerZeroDataset.valid).toBe(true)
    expect(customerZeroDataset.issues).toEqual([])
    expect(customerZeroDataset.counts).toEqual({
      accounts: 25, contacts: 100, opportunities: 40, projects: 15, tasks: 150,
      supportTickets: 50, invoices: 30, communications: 200, documents: 100,
      objectives: 25, kpis: 50, businessSignals: 30,
    })
    expect(customerZeroDataset.acme.accountId).toBe('acc-acme')
    const acmeProviders = new Set(customerZeroDataset.acme.records.map(record => record.source.providerId))
    for (const provider of ['hubspot', 'linear', 'gmail', 'google-calendar', 'notion', 'razorpay', 'zendesk', 'github']) expect(acmeProviders.has(provider)).toBe(true)
  })

  it('hands over all 18 domains with 108 fixture checks and 18 unobserved live-proof checks', () => {
    const projection = getCustomerZeroActivationProjection()
    expect(projection.profile.organization).toBe('Spine InnovTech Private Limited')
    expect(projection.profile.tenantId).toBe(CUSTOMER_ZERO_TENANT_ID)
    expect(projection.baseSchema.families).toHaveLength(19)
    expect(projection.baseSchema.entityCount).toBeGreaterThan(85)
    expect(projection.baseSchema.coverage.entitiesWithFixtures).toBeGreaterThan(35)
    expect(projection.baseSchema.coverage.schemaOnlyEntities.length).toBeGreaterThan(0)
    for (const family of projection.baseSchema.families) {
      for (const entity of family.entities) {
        expect(new Set(entity.requiredFields).size).toBe(entity.requiredFields.length)
        expect(new Set(entity.relationships).size).toBe(entity.relationships.length)
      }
    }
    expect(projection.domains).toHaveLength(18)
    expect(projection.operations.workflows).toHaveLength(14)
    expect(projection.operations.syncs).toHaveLength(10)
    expect(projection.operations.automations).toHaveLength(14)
    expect(projection.skills).toHaveLength(18)
    expect(projection.handover.demoChecksComplete).toBe(108)
    expect(projection.handover.totalAcceptanceChecks).toBe(126)
    expect(projection.handover.demoReady).toBe(true)
    expect(projection.handover.productionReady).toBe(false)
    expect(projection.domains.every(domain => domain.checks.proof === 'not_observed')).toBe(true)
    expect(projection.workbench.domains).toHaveLength(18)
    expect(projection.workbench.views.every(view => view.sample.every(row => row[2].includes('synthetic fixture')))).toBe(true)
    expect(projection.fabric.storagePlanes).toHaveLength(6)
    expect(projection.fabric.artifacts.byKind.image).toBeGreaterThan(0)
    expect(projection.fabric.artifacts.byKind.media).toBeGreaterThan(0)
    expect(projection.fabric.trust.state).toBe('not_measured')
    expect(projection.fabric.drift.state).toBe('not_observed')
  })
})

describe('Customer Zero agentic operations', () => {
  it('completes a read-only sync only as fixture verification', async () => {
    const result = await runCustomerZeroOperation('sync', 'account-sync')
    expect(result.run.state).toBe('fixture_completed')
    expect(result.run.evidence).toBe('synthetic_fixture')
    expect(result.run.providerDispatched).toBe(false)
    expect(result.run.externalWrites).toBe(0)
    expect(result.run.readback).toBe('fixture_only')
    expect(result.projection.runs).toHaveLength(1)
  })

  it('freezes a proposal workflow for approval without dispatch or readback', async () => {
    const result = await runCustomerZeroOperation('workflow', 'customer-onboarding')
    expect(result.run.state).toBe('awaiting_human_approval')
    expect(result.run.planHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(result.run.providerDispatched).toBe(false)
    expect(result.run.readback).toBe('not_observed')
    expect(result.run.steps.at(-1)?.state).toBe('approval_required')
  })

  it('assigns the organization objective to the single Twin coordinator without an implicit governed operation', () => {
    const result = assignCustomerZeroObjective('Set up Spine InnovTech as Customer Zero, activate all domains, and hand over verified evidence to the Founder.')
    expect(result.run.agentId).toBe('twin-coordinator')
    expect(result.run.state).toBe('awaiting_human_approval')
    expect(result.run.steps).toHaveLength(6)
    expect(result.run.steps.at(-1)?.state).toBe('approval_required')
    expect(result.run.providerDispatched).toBe(false)
  })

  it('produces different scoped plan hashes for different operations', async () => {
    const account = await runCustomerZeroOperation('sync', 'account-sync')
    const project = await runCustomerZeroOperation('sync', 'project-sync')
    expect(account.run.planHash).not.toBe(project.run.planHash)
    expect(account.run.providerDispatched).toBe(false)
    expect(project.run.providerDispatched).toBe(false)
  })

  it('rejects an unknown operation', async () => {
    await expect(runCustomerZeroOperation('sync', 'not-a-sync')).rejects.toThrow('agentic_operation_not_found')
  })
})

describe('Customer Zero REST boundary', () => {
  it('serves activation, executes governed fixture runs, and exports the acceptance register', async () => {
    const { default: app } = await import('./boot')
    const activation = await app.request('/api/customer-zero/activation', { headers: { origin: browserOrigin } })
    expect(activation.status).toBe(200)
    expect((await activation.json() as { handover: { authorizedDomains: number } }).handover.authorizedDomains).toBe(18)

    const run = await app.request('/api/customer-zero/runs', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3001' }, body: JSON.stringify({ kind: 'sync', operationId: 'financial-sync' }) })
    expect(run.status).toBe(201)
    const runPayload = await run.json() as { state: string; providerDispatched: boolean }
    expect(runPayload.state).toBe('fixture_completed')
    expect(runPayload.providerDispatched).toBe(false)

    const otherAccount = await app.request('/api/customer-zero/records?accountId=acc-002', { headers: { origin: browserOrigin } })
    expect(otherAccount.status).toBe(200)
    expect((await otherAccount.json() as { total: number }).total).toBeGreaterThan(0)
    const missingScope = await app.request('/api/customer-zero/records', { headers: { origin: browserOrigin } })
    expect(missingScope.status).toBe(400)

    const csv = await app.request('/api/customer-zero/handover.csv', { headers: { origin: browserOrigin } })
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-type')).toContain('text/csv')
    expect((await csv.text()).trim().split('\n')).toHaveLength(19)

    const unknown = await app.request('/api/customer-zero/runs', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3001' }, body: JSON.stringify({ kind: 'sync', operationId: 'not-a-sync' }) })
    expect(unknown.status).toBe(404)
  })

  it('denies access when the fixture preview is disabled', async () => {
    delete process.env.CUSTOMER_ZERO_PREVIEW
    const { default: app } = await import('./boot')
    const response = await app.request('/api/customer-zero/activation')
    expect(response.status).toBe(503)
    expect((await response.json() as { reason: string }).reason).toBe('customer_zero_preview_not_enabled')
  })

  it('denies production fixture mutations before authentication or origin processing', async () => {
    process.env.NODE_ENV = 'production'
    const { default: app } = await import('./boot')
    const response = await app.request('/api/customer-zero/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'sync', operationId: 'financial-sync' }),
    })
    expect(response.status).toBe(503)
    expect((await response.json() as { reason: string }).reason).toBe('customer_zero_preview_not_enabled')
  })

  it('requires a known browser origin for fixture mutations and an explicit account scope for records', async () => {
    const { default: app } = await import('./boot')
    const mutation = await app.request('/api/customer-zero/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'sync', operationId: 'financial-sync' }) })
    expect(mutation.status).toBe(403)
    expect((await mutation.json() as { reason: string }).reason).toBe('origin_required')
    const records = await app.request('/api/customer-zero/records', { headers: { origin: browserOrigin } })
    expect(records.status).toBe(400)
    expect((await records.json() as { reason: string }).reason).toBe('account_id_required')
  })

  it('does not expose the fixture preview in production or Replit deployment mode', async () => {
    const { default: app } = await import('./boot')
    process.env.NODE_ENV = 'production'
    const production = await app.request('/api/customer-zero/activation')
    expect(production.status).toBe(503)
    expect((await production.json() as { reason: string }).reason).toBe('customer_zero_preview_not_enabled')
    process.env.NODE_ENV = 'test'
    process.env.REPLIT_DEPLOYMENT = '1'
    const response = await app.request('/api/customer-zero/activation')
    expect(response.status).toBe(503)
    expect((await response.json() as { reason: string }).reason).toBe('customer_zero_preview_not_enabled')
  })
})

describe('Customer Zero preview origin boundary', () => {
  const readPaths = ['/api/customer-zero/activation', '/api/customer-zero/fabric', '/api/customer-zero/records?accountId=acc-002', '/api/customer-zero/handover.csv']
  const runBody = JSON.stringify({ kind: 'sync', operationId: 'financial-sync' })
  let identityServer: Server
  let issuer: string
  let keyPair: Awaited<ReturnType<typeof generateKeyPair>>

  beforeAll(async () => {
    keyPair = await generateKeyPair('RS256')
    const publicJwk = await exportJWK(keyPair.publicKey)
    identityServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [publicJwk] }))
    })
    await new Promise<void>(resolve => identityServer.listen(0, '127.0.0.1', resolve))
    const address = identityServer.address()
    if (!address || typeof address === 'string') throw new Error('synthetic_identity_listener_missing')
    issuer = `http://127.0.0.1:${address.port}`
  })

  afterAll(async () => {
    identityServer.closeAllConnections()
    await new Promise<void>(resolve => identityServer.close(() => resolve()))
  })

  function configureOneAuth() {
    process.env.ONE_AUTH_JWKS_URL = `${issuer}/jwks`
    process.env.ONE_AUTH_ISSUER = issuer
    process.env.ONE_AUTH_AUDIENCE = 'synthetic-customer-zero-preview'
  }

  function bearer(scope: { tenantId: string; workspaceId: string }) {
    return new SignJWT({ runtime_profile: 'customer_zero', profile_verified: true, tenant_id: scope.tenantId, workspace_id: scope.workspaceId, binding_subject_type: 'user' })
      .setProtectedHeader({ alg: 'RS256' }).setSubject('fixture-founder')
      .setIssuer(issuer).setAudience('synthetic-customer-zero-preview').setExpirationTime('5m').sign(keyPair.privateKey)
  }

  async function expectOriginRequired(response: Response) {
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ state: 'origin_required', reason: 'origin_required', evidence: 'not_observed' })
  }

  it('refuses every preview GET and HEAD that carries no Origin header', async () => {
    const { default: app } = await import('./boot')
    for (const path of readPaths) await expectOriginRequired(await app.request(path))
    const head = await app.request('/api/customer-zero/activation', { method: 'HEAD' })
    expect(head.status).toBe(403)
  })

  it('refuses origin-less reads that Fetch Metadata marks as cross-site, same-site or user-initiated', async () => {
    const { default: app } = await import('./boot')
    for (const site of ['cross-site', 'same-site', 'none']) {
      await expectOriginRequired(await app.request('/api/customer-zero/activation', { headers: { 'sec-fetch-site': site } }))
    }
  })

  it('serves a preview GET from a configured browser origin and refuses an unregistered one', async () => {
    process.env.WORKBENCH_ORIGINS = 'https://isolated-preview.example.invalid'
    const { default: app } = await import('./boot')
    const allowed = await app.request('/api/customer-zero/activation', { headers: { origin: 'https://isolated-preview.example.invalid' } })
    expect(allowed.status).toBe(200)
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://isolated-preview.example.invalid')
    expect((await allowed.json() as { handover: { authorizedDomains: number } }).handover.authorizedDomains).toBe(18)
    const unregistered = await app.request('/api/customer-zero/activation', { headers: { origin: 'https://unregistered.example.invalid' } })
    expect(unregistered.status).toBe(403)
    expect(await unregistered.json()).toEqual({ error: 'origin_forbidden' })
  })

  it('serves same-origin browser reads, including the embedded surface and CSV download that send no Origin', async () => {
    const { default: app } = await import('./boot')
    const sameOrigin = await app.request('/api/customer-zero/activation', { headers: { origin: 'http://localhost' } })
    expect(sameOrigin.status).toBe(200)
    for (const path of readPaths) {
      const response = await app.request(path, { headers: { 'sec-fetch-site': 'same-origin' } })
      expect(response.status).toBe(200)
    }
  })

  it('still refuses a POST without an Origin header, whatever else the request carries', async () => {
    configureOneAuth()
    const { default: app } = await import('./boot')
    const token = await bearer({ tenantId: 'iw-customer-zero', workspaceId: 'workspace-customer-zero' })
    for (const headers of [
      { 'content-type': 'application/json' },
      { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ]) {
      await expectOriginRequired(await app.request('/api/customer-zero/runs', { method: 'POST', headers, body: runBody }))
    }
    await expectOriginRequired(await app.request('/api/customer-zero/objective', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ objective: 'Activate every Customer Zero domain for review.' }) }))
  })

  it('serves an origin-less read to a verified One Auth principal in the exact Customer Zero tenant and workspace', async () => {
    configureOneAuth()
    const { default: app } = await import('./boot')
    const token = await bearer({ tenantId: 'iw-customer-zero', workspaceId: 'workspace-customer-zero' })
    const response = await app.request('/api/customer-zero/activation', { headers: { authorization: `Bearer ${token}` } })
    expect(response.status).toBe(200)
    expect((await response.json() as { handover: { authorizedDomains: number } }).handover.authorizedDomains).toBe(18)
  })

  it('refuses an origin-less read for any principal outside the exact Customer Zero tenant and workspace', async () => {
    configureOneAuth()
    const { default: app } = await import('./boot')
    const scopes = [
      { tenantId: 'tenant-acme', workspaceId: 'workspace-customer-zero' },
      // The legacy alias and the fixture-plane id are not the exact identity tenant.
      { tenantId: 'tenant-iw-101', workspaceId: 'workspace-customer-zero' },
      { tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero' },
      { tenantId: 'iw-customer-zero', workspaceId: 'workspace-acme' },
    ]
    for (const scope of scopes) {
      await expectOriginRequired(await app.request('/api/customer-zero/activation', { headers: { authorization: `Bearer ${await bearer(scope)}` } }))
    }
    await expectOriginRequired(await app.request('/api/customer-zero/activation', { headers: { authorization: 'Bearer not-a-signed-token' } }))
  })

  it('refuses an origin-less bearer read while One Auth is not configured', async () => {
    delete process.env.ONE_AUTH_JWKS_URL
    delete process.env.ONE_AUTH_ISSUER
    delete process.env.ONE_AUTH_AUDIENCE
    const { default: app } = await import('./boot')
    await expectOriginRequired(await app.request('/api/customer-zero/activation', { headers: { authorization: 'Bearer anything' } }))
  })
})
