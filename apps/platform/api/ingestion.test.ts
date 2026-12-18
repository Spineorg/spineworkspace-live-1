import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  vi.restoreAllMocks()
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
    await expect(assignTwinObjective({ ...other, actor: 'attacker' }, { objective: 'Cross tenant objective', bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend' })).rejects.toThrow('binding_not_found')
  })
})

describe('personal context ownership', () => {
  it('shows stored personal context only to the member who stored it', async () => {
    const { getOrganizationMemoryProjection } = await import('./services/organization-memory')
    await storeUserContext({ ...scope, title: 'Private renewal notes', body: 'Only the author should see these notes.', actor: 'member-a' })
    const own = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: 'member-a' })
    const colleague = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: 'member-b' })
    expect(own.recentEvents.some(event => event.payload.name === 'Private renewal notes' && event.payload.ownerPrincipalId === 'member-a')).toBe(true)
    expect(colleague.recentEvents.some(event => event.payload.name === 'Private renewal notes')).toBe(false)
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

    const assigned = await assignTwinObjective({ ...scope, actor: 'preview-user' }, { objective: 'Suspend the stale production binding', bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend' })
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

describe('tenant source picker', () => {
  it('lists only usable bindings, strips custody data and checks the selection again on sync', async () => {
    const { createGovernedExecutionStore } = await import('../../../packages/database/src/governed-execution')
    const store = createGovernedExecutionStore()
    const seed = (await store.listBindings(scope.tenantId, scope.workspaceId))[0]
    await store.putBinding({ ...seed, id: 'private', subjectType: 'user', subjectId: 'other-person' })
    await store.putBinding({ ...seed, id: 'revoked', lifecycleStage: 'revoked' })
    await store.putBinding({ ...seed, id: 'foreign', workspaceId: 'other-space' })
    await store.putBinding({ ...seed, id: 'wrong-org', subjectId: 'different-org' })
    await store.putBinding({ ...seed, id: 'mine', subjectType: 'user', subjectId: 'preview-user' })
    const { default: app } = await import('./boot')
    const response = await app.request('/api/ingestion/sources?tenantId=other')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const result = await response.json() as { sources: Array<{ id: string }> }
    expect(result.sources.map(item => item.id).sort()).toEqual([seed.id, 'mine'].sort())
    expect(JSON.stringify(result)).not.toMatch(/credentialRef|vault:|subjectId|oauthCustody|other-person/)
    for (const id of ['private','revoked','foreign','wrong-org']) {
      const res = await app.request('/api/ingestion/sync', { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify({ bindingId: id, accountId: 'account-one' }) })
      expect([403,404]).toContain(res.status)
    }
    const original = await ingestHostRecord(scope, { bindingId: seed.id, accountId: 'account-one' })
    const second = await ingestHostRecord({ ...scope, actor: 'preview-user' }, { bindingId: 'mine', accountId: 'account-one' })
    expect(second.state).toBe('ingested')
    expect(second.projection.revision).toBeGreaterThan(original.projection.revision)
    expect(second.normalized.provenance.connectionId).toBe('mine')
    expect(second.journal.outboundWriteTriggered).toBe(false)
  })

  it('requires a selected capability and binding, and refuses to turn arbitrary prose into an action', async () => {
    const { default: app } = await import('./boot')
    const objective = 'Review follow-up'
    const assign = (body: object) => app.request('/api/ingestion/assign', { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify(body) })
    expect((await assign({ objective })).status).toBe(400)
    expect((await assign({ objective, bindingId: 'conn_salesforce_revenue', operation: 'account.health.update' })).status).toBe(400)
    const result = await assign({ objective: 'Pause this connector during migration', bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend' })
    expect(result.status).toBe(201)
    expect(await result.json()).toMatchObject({ dispatched: false, plan: { bindingId: 'conn_salesforce_revenue', payload: { bindingId: 'conn_salesforce_revenue' }, expectedState: { state: 'suspended' } } })
  })
})

describe('source evidence and approval', () => {
  it('refuses mismatched records and accepts a new version of the same account', async () => {
    const { createCapabilityTransport } = await import('./services/capability-transport')
    const read = vi.spyOn(createCapabilityTransport(), 'read')
    const selection = { bindingId: 'conn_salesforce_revenue', accountId: 'chosen-account' }
    for (const entity of [{ id: 'other' }, { id: selection.accountId, providerId: 'other' }, { id: selection.accountId, connectionId: 'other' }]) {
      read.mockResolvedValueOnce({ entity })
      await expect(ingestHostRecord(scope, selection)).rejects.toThrow('host_record_not_matched')
    }
    read.mockResolvedValueOnce({ entity: { id: selection.accountId, name: 'A' } })
    const first = await ingestHostRecord(scope, selection)
    read.mockResolvedValueOnce({ entity: { name: 'A', id: selection.accountId } })
    expect((await ingestHostRecord(scope, selection)).state).toBe('deduplicated')
    read.mockResolvedValueOnce({ entity: { id: selection.accountId, name: 'B' } })
    const next = await ingestHostRecord(scope, selection)
    expect(next.state).toBe('ingested')
    expect(next.projection.revision).toBeGreaterThan(first.projection.revision)
  })

  it('stops an approval if the selected connection was revoked since review', async () => {
    const { createGovernedExecutionStore } = await import('../../../packages/database/src/governed-execution')
    const { approveGovernedAction } = await import('./services/governed-execution')
    const { createCapabilityTransport } = await import('./services/capability-transport')
    const dispatch = vi.spyOn(createCapabilityTransport(), 'approve')
    const store = createGovernedExecutionStore()
    const seed = (await store.listBindings(scope.tenantId, scope.workspaceId))[0]
    const actor = 'preview-user'
    const result = await assignTwinObjective({ ...scope, actor }, { objective: 'Pause this binding', bindingId: seed.id, operation: 'connector.binding.suspend' })
    await store.putBinding({ ...seed, lifecycleStage: 'revoked' })
    await expect(approveGovernedAction(scope, result.plan.planHash, 'Reviewed plan', actor)).rejects.toThrow('binding_not_authorized')
    expect(dispatch).not.toHaveBeenCalled()
    expect(await store.getReceipt(scope, result.plan.planHash)).toBeFalsy()
  })

  it('keeps simulated provider changes isolated to the selected connection', async () => {
    const { createCapabilityTransport } = await import('./services/capability-transport')
    const transport = createCapabilityTransport()
    const prepared = await transport.prepare({ capabilityId: 'connector.binding.suspend', intent: 'Pause A', expectedState: { state: 'suspended' }, context: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, bindingId: 'binding-a', operation: 'connector.binding.suspend', payload: {} } })
    await transport.approve(prepared.planHash, 'Reviewed plan')
    expect(await transport.read('same-account', 'binding-a')).toMatchObject({ entity: { state: 'suspended' } })
    expect(await transport.read('same-account', 'binding-b')).toMatchObject({ entity: { state: 'active' } })
  })
})
