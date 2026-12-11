import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assignTwinObjective, getTwinContext, ingestHostRecord, storeUserContext } from './services/ingestion'
import { resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'

const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }

beforeEach(() => {
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
  process.env.GOVERNED_EXECUTION_PREVIEW = '1'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.SPINE_GATEWAY_URL
})

afterEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  delete process.env.GOVERNED_EXECUTION_PERSISTENCE
  delete process.env.ORGANIZATION_MEMORY_PREVIEW
  delete process.env.ORGANIZATION_MEMORY_PERSISTENCE
})

describe('host ingestion and normalization', () => {
  it('normalizes a host record and projects it into Workbench without an outbound write', async () => {
    const result = await ingestHostRecord(scope, { bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' })
    expect(result.state).toBe('ingested')
    expect(result.normalized.provenance.providerId).toBe('salesforce')
    expect(result.normalized.provenance.evidence).toBe('development_sample')
    expect(result.normalized.classification).toBe('Workspace confidential')
    expect(result.projection.revision).toBe(5)
    expect(result.journal.outboundWriteTriggered).toBe(false)
    expect(result.projection.recentEvents[0].eventType).toBe('connector.readback')
  })

  it('deduplicates repeated provider events and preserves revision history', async () => {
    const first = await ingestHostRecord(scope, { bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' })
    const second = await ingestHostRecord(scope, { bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' })
    expect(first.state).toBe('ingested')
    expect(second.state).toBe('deduplicated')
    expect(second.projection.revision).toBe(first.projection.revision)
    expect(second.journal.duplicatePrevented).toBe(true)
  })

  it('refuses development bindings and memory for every other tenant scope', async () => {
    const other = { tenantId: 'tenant-other', workspaceId: 'workspace-other' }
    await expect(ingestHostRecord(other, { bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' })).rejects.toThrow('binding_not_found')
    await expect(storeUserContext({ ...other, title: 'Cross tenant context', body: 'This must not enter development memory.', actor: 'attacker' })).rejects.toThrow('organization_profile_not_found')
    await expect(getTwinContext(other)).rejects.toThrow('organization_profile_not_found')
    await expect(assignTwinObjective(other, 'Cross tenant objective', 'attacker')).rejects.toThrow('binding_not_found')
  })
})

describe('Twin interaction contracts', () => {
  it('stores user context for governed review, orients, and assigns a governed objective', async () => {
    const stored = await storeUserContext({ ...scope, title: 'Executive sponsor review', body: 'Review renewal risk and prepare the sponsor review.', actor: 'preview-user' })
    expect(stored.revision).toBe(5)
    expect(stored.recentEvents[0].payload.state).toBe('pending_governed_review')
    expect(stored.recentEvents[0].payload.dispatched).toBe(false)

    const context = await getTwinContext(scope)
    expect(context.state).toBe('oriented')
    expect(context.context.organization).toBe('Example Technologies')
    expect(context.recommendation.nextAction).toBe('review_pending_proposals')

    const assigned = await assignTwinObjective(scope, 'Suspend the stale production binding', 'preview-user')
    expect(assigned.state).toBe('approval_required')
    expect(assigned.plan.state).toBe('proposal')
    expect(assigned.dispatched).toBe(false)
  })
})

describe('ingestion REST boundary', () => {
  it('syncs and deduplicates host records through the API', async () => {
    process.env.NODE_ENV = 'test'
    const { default: app } = await import('./boot')
    const first = await app.request('/api/ingestion/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' }) })
    expect(first.status).toBe(200)
    expect((await first.json() as { state: string }).state).toBe('ingested')
    const second = await app.request('/api/ingestion/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bindingId: 'conn_salesforce_revenue', accountId: 'bor_account_0184' }) })
    expect(second.status).toBe(200)
    expect((await second.json() as { state: string }).state).toBe('deduplicated')
  })
})
