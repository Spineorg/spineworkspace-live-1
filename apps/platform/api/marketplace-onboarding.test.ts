import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { approveMarketplaceActivation, approveMarketplacePublication, getWorkspaceAccess, listPublishedListings, prepareMarketplaceActivation, prepareMarketplacePublication } from './services/marketplace-onboarding'
import { authorizeTenantBinding } from './services/governed-execution'
import { resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetMarketplacePreview } from '../../../packages/database/src/marketplace-registry'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import type { MarketplaceListing } from '../../../contracts/governed-execution'

const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development', actor: 'preview-user' }
const manifest = { transport: 'mcp', capabilities: ['prepare_action', 'approve_action', 'get_entity_detail'], readback: 'independent' }
const checksum = (value: Record<string, unknown>) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
const zendeskBinding = { ...scope, providerId: 'zendesk' as const, subjectType: 'organization' as const, subjectId: scope.tenantId, oauthCustody: 'Spine Broker' as const }

beforeEach(() => {
  resetGovernedExecutionPreview()
  resetMarketplacePreview()
  resetOrganizationMemoryPreview()
  process.env.GOVERNED_EXECUTION_PREVIEW = '1'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  process.env.MARKETPLACE_REGISTRY_PERSISTENCE = 'memory'
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
})

afterEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  delete process.env.GOVERNED_EXECUTION_PERSISTENCE
  delete process.env.ORGANIZATION_MEMORY_PREVIEW
  delete process.env.ORGANIZATION_MEMORY_PERSISTENCE
  delete process.env.MARKETPLACE_REGISTRY_PERSISTENCE
})

describe('marketplace publication and activation', () => {
  it('publishes an immutable manifest, verifies registry readback, and activates workspace access', async () => {
    const listing: MarketplaceListing = {
      id: 'zendesk@1.0.0', providerId: 'zendesk', version: '1.0.0', manifest,
      checksum: checksum(manifest), state: 'published', evidence: 'development_sample', publishedAt: new Date().toISOString(),
    }
    await authorizeTenantBinding(zendeskBinding)
    const publication = await prepareMarketplacePublication({ ...scope, listing })
    expect(publication.state).toBe('approval_required')
    const published = await approveMarketplacePublication(scope,publication.plan.planHash, 'Reviewed the manifest and release scope', scope.actor)
    expect(published.state).toBe('reconciled')
    expect((await listPublishedListings()).some(item => item.id === listing.id)).toBe(true)

    const activation = await prepareMarketplaceActivation({ ...scope, listingId: listing.id })
    expect(activation.state).toBe('approval_required')
    if (!('plan' in activation)) throw new Error('activation_plan_required')
    const activated = await approveMarketplaceActivation(scope,activation.plan.planHash, 'Approved tenant activation and binding', scope.actor)
    expect(activated.state).toBe('reconciled')
    const access = await getWorkspaceAccess(scope.tenantId, scope.workspaceId, listing.id)
    expect(access.state).toBe('active')
    expect(access.destination).toBe('workspace-handoff')
    expect(access.installation?.planHash).toBe(activation.plan.planHash)
    expect((await getWorkspaceAccess(scope.tenantId, scope.workspaceId, 'salesforce')).state).toBe('activation_required')
  })

  it('rejects a false checksum and never replaces an immutable publication', async () => {
    await authorizeTenantBinding(zendeskBinding)
    const listing: MarketplaceListing = { id: 'zendesk@1.0.0', providerId: 'zendesk', version: '1.0.0', manifest, checksum: checksum(manifest), state: 'published', evidence: 'development_sample', publishedAt: new Date().toISOString() }
    await expect(prepareMarketplacePublication({ ...scope, listing: { ...listing, checksum: `sha256:${'0'.repeat(64)}` } })).rejects.toThrow('checksum_mismatch')

    const publication = await prepareMarketplacePublication({ ...scope, listing })
    await approveMarketplacePublication(scope,publication.plan.planHash, 'Approved immutable manifest', scope.actor)
    const replacement = await prepareMarketplacePublication({ ...scope, listing: { ...listing, version: '1.0.1' } })
    await expect(approveMarketplacePublication(scope,replacement.plan.planHash, 'Attempted replacement', scope.actor)).rejects.toThrow('listing_version_exists')
    expect((await listPublishedListings()).find(item => item.id === listing.id)?.version).toBe('1.0.0')
  })

  it('requires activation before granting workspace access', async () => {
    const access = await getWorkspaceAccess(scope.tenantId, scope.workspaceId, 'salesforce')
    expect(access.state).toBe('activation_required')
    expect(access.destination).toBe('mcp-marketplace')
  })

  it('refuses to activate an unpublished listing or another tenant binding', async () => {
    await expect(prepareMarketplaceActivation({ ...scope, listingId: 'unknown' })).rejects.toThrow('listing_not_published')
    await expect(prepareMarketplaceActivation({ ...scope, tenantId: 'tenant-other', listingId: 'salesforce' })).rejects.toThrow('binding_not_found')
  })
})

describe('marketplace onboarding REST boundary', () => {
  it('supports publication, activation, and workspace access', async () => {
    process.env.NODE_ENV = 'test'
    const { default: app } = await import('./boot')
    const binding = await app.request('/api/governed-execution/bindings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: 'zendesk', subjectType: 'organization', subjectId: scope.tenantId, oauthCustody: 'Spine Broker' }),
    })
    expect(binding.status).toBe(201)
    const publication = await app.request('/api/marketplace-onboarding/publications', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'zendesk@1.0.0', providerId: 'zendesk', version: '1.0.0', manifest, checksum: checksum(manifest), state: 'published', evidence: 'development_sample', publishedAt: new Date().toISOString() }),
    })
    expect(publication.status).toBe(201)
    const plan = await publication.json() as { plan: { planHash: string } }
    const published = await app.request(`/api/marketplace-onboarding/publications/${plan.plan.planHash}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ auditReason: 'Reviewed and approved', reviewedPlanHash: plan.plan.planHash }) })
    expect(published.status).toBe(200)

    const activation = await app.request('/api/marketplace-onboarding/activations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ listingId: 'zendesk@1.0.0' }) })
    expect(activation.status).toBe(201)
    const activationPlan = await activation.json() as { plan: { planHash: string } }
    const activated = await app.request(`/api/marketplace-onboarding/activations/${activationPlan.plan.planHash}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ auditReason: 'Approved activation', reviewedPlanHash: activationPlan.plan.planHash }) })
    expect(activated.status).toBe(200)
    expect((await activated.json() as { state: string }).state).toBe('reconciled')
    const access = await app.request('/api/marketplace-onboarding/workspace-access?listingId=zendesk%401.0.0')
    expect(access.status).toBe(200)
    expect((await access.json() as { state: string }).state).toBe('active')
    const otherAccess = await app.request('/api/marketplace-onboarding/workspace-access?listingId=salesforce')
    expect((await otherAccess.json() as { state: string }).state).toBe('activation_required')
  })
})
