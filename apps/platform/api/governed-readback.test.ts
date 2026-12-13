import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { matchGovernedReadback, validateGovernedProviderEnvelope, validateGovernedReadbackPlan, type GovernedReadbackPlan } from './services/governed-readback'

const suspend: GovernedReadbackPlan = { operation: 'connector.binding.suspend', bindingId: 'binding-one', payload: { accountId: 'account-one' }, expectedState: { state: 'suspended' } }
const activate: GovernedReadbackPlan = { operation: 'connector.binding.activate', bindingId: 'binding-one', payload: { listingId: 'listing-one' }, expectedState: { state: 'enabled' } }
const worker: GovernedReadbackPlan = { operation: 'cloudflare.worker.subdomain.set', bindingId: 'worker-binding', payload: { scriptName: 'worker-one' }, expectedState: { enabled: false } }
const pages = (operation: 'cloudflare.pages.deployment.retry' | 'cloudflare.pages.deployment.rollback'): GovernedReadbackPlan => ({ operation, bindingId: 'pages-binding', payload: { projectName: 'pages-one', deploymentId: 'deployment-old' }, expectedState: { projectName: 'pages-one', sourceDeploymentId: 'deployment-old', action: operation.endsWith('retry') ? 'retry' : 'rollback' } })
const manifest = { transport: 'mcp', capabilities: ['prepare_action', 'approve_action'] }
const digest = `sha256:${createHash('sha256').update(JSON.stringify(manifest)).digest('hex')}`
const listing = { id: 'listing-one', providerId: 'provider-one', version: '1.0.0', state: 'published', checksum: digest, manifest }
const publish: GovernedReadbackPlan = { operation: 'marketplace.connection.publish', bindingId: 'binding-one', payload: listing, expectedState: { state: 'published', checksum: digest } }

describe('governed readback contracts', () => {
  it('validates acknowledgement envelope markers before any readback side effect', () => {
    expect(validateGovernedProviderEnvelope({ state: 'executed_unverified', dispatched: true, planHash: 'frozen-plan' })).toEqual({ valid: true })
    expect(validateGovernedProviderEnvelope({ state: 'executed_unverified', dispatched: true, partial: true }).valid).toBe(false)
    expect(validateGovernedProviderEnvelope({ data: { state: 'executed_unverified', dispatched: true, complete: false } }).valid).toBe(false)
    expect(validateGovernedProviderEnvelope({ evidence: 'development_sample' }).valid).toBe(false)
    expect(validateGovernedProviderEnvelope({ evidence: 'development_sample' }, { allowDevelopmentSample: true }).valid).toBe(true)
  })
  it.each([suspend, activate, publish, worker, pages('cloudflare.pages.deployment.retry'), pages('cloudflare.pages.deployment.rollback')])('validates the defined $operation assertions', plan => {
    expect(validateGovernedReadbackPlan(plan)).toEqual({ valid: true })
  })

  it('fails closed for account health until its provider contract exists', () => {
    expect(validateGovernedReadbackPlan({ ...suspend, operation: 'account.health.update', expectedState: { healthScore: 72 } })).toEqual({ valid: false, reason: 'readback_operation_unsupported' })
  })

  it.each([{}, { state: 'active' }, { state: undefined }, { state: 'suspended', healthScore: 72 }])('rejects incomplete or unsupported suspension assertions %j', expectedState => {
    expect(validateGovernedReadbackPlan({ ...suspend, expectedState }).valid).toBe(false)
  })

  it.each([
    { id: 'account-one', state: 'suspended' },
    { entity: { id: 'account-one', state: 'suspended' } },
    { record: { id: 'account-one', state: 'suspended' } },
    { data: { id: 'account-one', state: 'suspended' } },
    { data: { entity: { id: 'account-one', state: 'suspended' } } },
    { data: { record: { id: 'account-one', state: 'suspended' } } },
  ])('matches the explicit entity target in a supported envelope %j', actual => {
    expect(matchGovernedReadback(suspend, actual).matched).toBe(true)
  })

  it.each([null, [], {}, { state: 'suspended' }, { id: 'other-account', state: 'suspended' }, { id: 'account-one', state: 'enabled' }, { entity: [] }, { data: null }, { entity: { id: 'account-one', state: 'suspended' }, record: {} }, Object.create({ id: 'account-one', state: 'suspended' })])('rejects partial, malformed or mismatched readback %j', actual => {
    expect(matchGovernedReadback(suspend, actual).matched).toBe(false)
  })

  it.each([
    { error: 'provider_failed', entity: { id: 'account-one', state: 'suspended' } },
    { success: false, entity: { id: 'account-one', state: 'suspended' } },
    { isError: true, data: { id: 'account-one', state: 'suspended' } },
    { data: { errors: ['denied'], id: 'account-one', state: 'suspended' } },
  ])('rejects provider error wrappers despite matching fields %j', actual => {
    expect(matchGovernedReadback(suspend, actual).reason).toBe('readback_provider_error')
  })

  it('requires an explicit development option for sample evidence and never overrides errors', () => {
    const actual = { state: 'sample', evidence: 'sample_data_not_live_observation', data: { id: 'account-one', state: 'suspended' } }
    expect(matchGovernedReadback(suspend, actual).reason).toBe('readback_sample_not_allowed')
    expect(matchGovernedReadback(suspend, actual, undefined, { allowDevelopmentSample: true }).matched).toBe(true)
    expect(matchGovernedReadback(suspend, { ...actual, isError: true }, undefined, { allowDevelopmentSample: true }).matched).toBe(false)
  })

  it.each([{ partial: true }, { partial: 'false' }, { complete: false }, { complete: 'true' }, { completeness: 'partial' }, { completeness: 'incomplete' }, { ok: false }, { state: 'denied' }, { status: 'rejected' }, { status: 'pending' }, { state: 'not_observed' }, { state: 'approval_pending_human_verification' }])('rejects explicit incomplete or denied envelopes even with exact fields %j', marker => {
    const entity = { id: 'account-one', state: 'suspended' }
    expect(matchGovernedReadback(suspend, { ...marker, entity }).matched).toBe(false)
    expect(matchGovernedReadback(suspend, { data: { ...marker, entity } }).matched).toBe(false)
    expect(matchGovernedReadback(suspend, entity, { data: { ...marker, entity } }).matched).toBe(false)
  })

  it('binds activation to the connector rather than an arbitrary account', () => {
    expect(matchGovernedReadback(activate, { id: 'binding-one', state: 'enabled' }).matched).toBe(true)
    expect(matchGovernedReadback(activate, { id: 'account-one', state: 'enabled' }).matched).toBe(false)
    expect(validateGovernedReadbackPlan({ ...activate, payload: { ...activate.payload, accountId: 'account-one' } }).valid).toBe(false)
  })

  it('binds every required publication field and manifest to the frozen payload', () => {
    expect(matchGovernedReadback(publish, listing).matched).toBe(true)
    for (const key of ['id', 'providerId', 'version', 'state', 'checksum', 'manifest']) {
      const partial = { ...listing } as Record<string, unknown>
      delete partial[key]
      expect(matchGovernedReadback(publish, partial).matched, key).toBe(false)
    }
    expect(matchGovernedReadback(publish, { ...listing, version: 'other' }).matched).toBe(false)
    expect(matchGovernedReadback(publish, { ...listing, manifest: { transport: 'mcp', capabilities: [] } }).matched).toBe(false)
    expect(validateGovernedReadbackPlan({ ...publish, expectedState: { state: 'published' } }).valid).toBe(false)
    expect(validateGovernedReadbackPlan({ ...publish, payload: { ...listing, manifest: { transport: 'other' } } }).valid).toBe(false)
  })

  it('requires a boolean Worker setting even for false', () => {
    expect(matchGovernedReadback(worker, { enabled: false }).matched).toBe(true)
    for (const actual of [{}, { enabled: 'false' }, { enabled: true }, []]) expect(matchGovernedReadback(worker, actual).matched).toBe(false)
    expect(matchGovernedReadback({ ...worker, expectedState: {} }, {}).matched).toBe(false)
  })

  it.each(['cloudflare.pages.deployment.retry', 'cloudflare.pages.deployment.rollback'] as const)('requires explicit coherent deployment IDs for %s without assuming completion', operation => {
    const plan = pages(operation)
    expect(matchGovernedReadback(plan, { id: 'deployment-new', latest_stage: { name: 'queued' } }, { id: 'deployment-new' }).matched).toBe(true)
    expect(matchGovernedReadback(plan, { deployment_id: 'deployment-new' }, { deployment_id: 'deployment-new' }).matched).toBe(true)
    for (const [actual, receipt] of [[{}, {}], [{ id: 'deployment-new' }, {}], [{}, { id: 'deployment-new' }], [{ id: 'other' }, { id: 'deployment-new' }], [{ id: 'deployment-new', deployment_id: 'other' }, { id: 'deployment-new' }], [{ id: 'deployment-new' }, { id: '' }]]) {
      expect(matchGovernedReadback(plan, actual, receipt).matched).toBe(false)
    }
    expect(validateGovernedReadbackPlan({ ...plan, expectedState: { ...plan.expectedState, sourceDeploymentId: 'other' } }).valid).toBe(false)
    expect(validateGovernedReadbackPlan({ ...plan, expectedState: { ...plan.expectedState, action: 'other' } }).valid).toBe(false)
  })
})
