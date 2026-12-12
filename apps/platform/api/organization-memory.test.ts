import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { addOrganizationConnector, getOrganizationMemoryProjection } from './services/organization-memory'
import { createOrganizationMemoryStore, resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'

const tenantId = 'tenant-development'
const workspaceId = 'workspace-development'

beforeEach(() => {
  resetOrganizationMemoryPreview()
  process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.DATABASE_URL
  delete process.env.DEV_DATABASE_URL
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
})

afterEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.ORGANIZATION_MEMORY_PREVIEW
  delete process.env.ORGANIZATION_MEMORY_PERSISTENCE
  delete process.env.REPLIT_DEPLOYMENT
})

describe('organization living memory projection', () => {
  it('projects the seeded organization, connectors, objectives, and role-authorized views', async () => {
    const projection = await getOrganizationMemoryProjection(tenantId, workspaceId)
    expect(projection.profile.organization).toBe('Example Technologies')
    expect(projection.profile.role).toBe('CTO / Integration Architect')
    expect(projection.revision).toBe(4)
    expect(projection.sourceSummary).toEqual({ total: 3, proposed: 1, readbackMatched: 2, pendingReadback: 1 })
    expect(projection.workbench.kpis).toHaveLength(3)
    expect(projection.workbench.domains).toContain('engineering')
    expect(projection.workbench.views.find(view => view.title === 'Integration health')?.metric).toBe('3 living connectors')
    expect(projection.workbench.views.find(view => view.title === 'Source coverage')?.metric).toBe('4 memory events')
    expect(projection.living).toBe(true)
  })

  it('keeps Customer Zero isolated from the development organization', async () => {
    const projection = await getOrganizationMemoryProjection('tenant-customer-zero', 'workspace-customer-zero')
    expect(projection.profile.organization).toBe('Spine InnovTech Private Limited')
    expect(projection.profile.role).toBe('Founder / Executive')
    expect(projection.revision).toBe(5)
    expect(projection.workbench.domains).toHaveLength(18)
    expect(projection.connectors.every(connector => connector.state === 'proposed' && connector.readback === 'not_observed')).toBe(true)
    const development = await getOrganizationMemoryProjection(tenantId, workspaceId)
    expect(development.profile.organization).toBe('Example Technologies')
    expect(development.revision).toBe(4)
  })

  it('appends connector proposals and immediately advances the Workbench projection without execution', async () => {
    const result = await addOrganizationConnector(tenantId, workspaceId, { providerId: 'zendesk', name: 'Zendesk · Support', scope: 'Workspace' })
    expect(result.approval.required).toBe(true)
    expect(result.approval.planHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(result.execution).toEqual({ state: 'not_permitted', dispatched: false })
    expect(result.readback).toBe('not_observed')
    expect(result.projection.revision).toBe(5)
    expect(result.projection.sourceSummary.proposed).toBe(2)
    expect(result.projection.sourceSummary.pendingReadback).toBe(2)
    expect(result.projection.workbench.views.find(view => view.title === 'Integration health')?.sample.some(row => row[0] === 'Zendesk · Support')).toBe(true)
    expect(result.projection.workbench.views.find(view => view.title === 'Daily control')?.metric).toBe('2 connector proposals')
  })

  it('preserves earlier memory events and increments revision on every new connector', async () => {
    const first = await addOrganizationConnector(tenantId, workspaceId, { providerId: 'slack', name: 'Slack · Operations', scope: 'Workspace' })
    const second = await addOrganizationConnector(tenantId, workspaceId, { providerId: 'google-drive', name: 'Google Drive · Evidence', scope: 'Organization' })
    expect(first.projection.revision).toBe(5)
    expect(second.projection.revision).toBe(6)
    expect(second.projection.recentEvents.map(event => event.eventType)).toContain('organization.seeded')
    expect(second.projection.connectors.map(connector => connector.providerId)).toEqual(['salesforce', 'notion', 'hubspot', 'slack', 'google-drive'])
    expect(second.projection.connectors.every(connector => connector.dispatched === false)).toBe(true)
  })
})

describe('organization memory REST boundary', () => {
  it('serves the projection and accepts connector proposals with readback', async () => {
    process.env.NODE_ENV = 'test'
    const { default: app } = await import('./boot')
    const initial = await app.request('/api/organization-memory/projection')
    expect(initial.status).toBe(200)
    expect((await initial.json() as { revision: number }).revision).toBe(4)

    const created = await app.request('/api/organization-memory/connectors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: 'zendesk', name: 'Zendesk · Support', scope: 'Workspace' }),
    })
    expect(created.status).toBe(201)
    const payload = await created.json() as { state: string; projection: { revision: number }; execution: { dispatched: boolean }; readback: string }
    expect(payload.state).toBe('approval_required')
    expect(payload.projection.revision).toBe(5)
    expect(payload.execution.dispatched).toBe(false)
    expect(payload.readback).toBe('not_observed')

    const refreshed = await app.request('/api/organization-memory/projection')
    expect((await refreshed.json() as { revision: number }).revision).toBe(5)
    const missing = await app.request('/api/organization-memory/not-a-route')
    expect(missing.status).toBe(404)
  })

  it('does not use the preview bypass in Replit deployment mode', async () => {
    process.env.NODE_ENV = 'test'
    process.env.REPLIT_DEPLOYMENT = '1'
    const { default: app } = await import('./boot')
    const response = await app.request('/api/organization-memory/projection')
    expect(response.status).toBe(503)
    expect((await response.json() as { state: string }).state).toBe('configuration_required')
  })

  it('does not use the preview bypass or memory persistence in production', async () => {
    process.env.NODE_ENV = 'production'
    expect(() => createOrganizationMemoryStore()).toThrow('organization_memory_persistent_store_required')
    const { default: app } = await import('./boot')
    const response = await app.request('/api/organization-memory/projection')
    expect(response.status).toBe(503)
    expect((await response.json() as { state: string }).state).toBe('configuration_required')
  })
})
