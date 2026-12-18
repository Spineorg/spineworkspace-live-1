import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assignCustomerZeroObjective, customerZeroDataset, getCustomerZeroActivationProjection, resetCustomerZeroPreview, runCustomerZeroOperation } from './services/customer-zero'

beforeEach(() => {
  resetCustomerZeroPreview()
  process.env.CUSTOMER_ZERO_PREVIEW = '1'
  process.env.NODE_ENV = 'test'
  delete process.env.REPLIT_DEPLOYMENT
})

afterEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.CUSTOMER_ZERO_PREVIEW
  delete process.env.REPLIT_DEPLOYMENT
})

describe('Customer Zero universal schema and synthetic ecosystem', () => {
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
    expect(projection.profile.tenantId).toBe('tenant-customer-zero')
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
  const sameOriginRead = { headers: { 'sec-fetch-site': 'same-origin' } }

  it('serves activation, executes governed fixture runs, and exports the acceptance register', async () => {
    const { default: app } = await import('./boot')
    const activation = await app.request('/api/customer-zero/activation', sameOriginRead)
    expect(activation.status).toBe(200)
    expect((await activation.json() as { handover: { authorizedDomains: number } }).handover.authorizedDomains).toBe(18)

    const run = await app.request('/api/customer-zero/runs', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3001' }, body: JSON.stringify({ kind: 'sync', operationId: 'financial-sync' }) })
    expect(run.status).toBe(201)
    const runPayload = await run.json() as { state: string; providerDispatched: boolean }
    expect(runPayload.state).toBe('fixture_completed')
    expect(runPayload.providerDispatched).toBe(false)

    const otherAccount = await app.request('/api/customer-zero/records?accountId=acc-002', sameOriginRead)
    expect(otherAccount.status).toBe(200)
    expect((await otherAccount.json() as { total: number }).total).toBeGreaterThan(0)
    const missingScope = await app.request('/api/customer-zero/records', sameOriginRead)
    expect(missingScope.status).toBe(400)

    const csv = await app.request('/api/customer-zero/handover.csv', sameOriginRead)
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
    const records = await app.request('/api/customer-zero/records', { headers: { origin: 'http://localhost:3001' } })
    expect(records.status).toBe(400)
    expect((await records.json() as { reason: string }).reason).toBe('account_id_required')
  })

  it('requires browser context for fixture preview reads', async () => {
    const { default: app } = await import('./boot')
    const response = await app.request('/api/customer-zero/activation')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'origin_required' })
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
