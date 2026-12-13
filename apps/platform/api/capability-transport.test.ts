import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCapabilityTransport, type CapabilityPrepareContext } from './services/capability-transport'

const context: CapabilityPrepareContext = {
  tenantId: 'tenant-fixture', workspaceId: 'workspace-fixture', bindingId: 'binding-fixture',
  operation: 'connector.binding.suspend', payload: { accountId: 'entity-fixture' },
}
const input = { capabilityId: 'connector.binding.suspend', intent: 'Suspend the fixture binding', expectedState: { state: 'suspended' }, context }
const planHash = `sha256:${'a'.repeat(64)}`

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('GOVERNED_EXECUTION_PREVIEW', '0')
  vi.stubEnv('REPLIT_DEPLOYMENT', '')
  vi.stubEnv('SPINE_GATEWAY_URL', 'http://127.0.0.1:1')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

function response(payload: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('capability prepare transport', () => {
  it('forwards the authenticated bearer and immutable context through the existing tool input', async () => {
    const fetchMock = response({ planHash, correlationId: 'correlation-fixture' })
    const transport = createCapabilityTransport(new Request('http://fixture.invalid/proposals', { headers: { authorization: 'Bearer synthetic-fixture-bearer' } }))
    expect(await transport.prepare(input)).toEqual({ planHash, correlationId: 'correlation-fixture' })
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:1/api/v1/spine-network/tools/prepare_action')
    expect(options.headers).toMatchObject({ authorization: 'Bearer synthetic-fixture-bearer' })
    expect(JSON.parse(String(options.body))).toEqual({ arguments: {
      capability_id: input.capabilityId, intent: input.intent,
      input: { expectedState: input.expectedState, context },
    } })
  })

  it('accepts the existing execution_plan_ref response without inventing execution evidence', async () => {
    response({ state: 'approval_required', execution_plan_ref: planHash })
    expect(await createCapabilityTransport().prepare(input)).toEqual({ planHash })
  })

  it.each([{ planHash: 'opaque-provider-plan' }, { execution_plan_ref: 'opaque-provider-plan' }, { planHash: `sha256:${'A'.repeat(64)}` }])('rejects incompatible opaque or noncanonical plan references before approval %#', async payload => {
    const fetchMock = response(payload)
    await expect(createCapabilityTransport().prepare(input)).rejects.toThrow('provider_plan_hash_invalid')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [calledUrl] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(calledUrl).toContain('/prepare_action')
  })

  it.each([
    null, [], 'not-a-plan', {},
    { planHash: '' }, { planHash: '   ' }, { planHash: 7 },
    { planHash, execution_plan_ref: 'different-plan' },
    { planHash, execution_plan_ref: null }, { planHash, correlationId: {} },
  ])('rejects a malformed prepare response %#', async payload => {
    response(payload)
    await expect(createCapabilityTransport().prepare(input)).rejects.toThrow(/provider_prepare_invalid|provider_plan_hash_missing/)
  })

  it.each([
    { error: 'denied' }, { errors: ['denied'] }, { isError: true },
    { ok: false }, { success: false }, { state: 'failed' },
    { state: 'authentication_required' }, { status: 'error' },
  ])('rejects an explicit error envelope even when it carries a plan identifier %#', async failure => {
    response({ planHash, ...failure })
    await expect(createCapabilityTransport().prepare(input)).rejects.toThrow('provider_prepare_rejected')
  })

  it('does not accept a plan identifier inherited from a non-plain response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => Object.create({ planHash }) })))
    await expect(createCapabilityTransport().prepare(input)).rejects.toThrow('provider_prepare_invalid')
  })

  it('includes tenant, binding and target context in the preview plan identity', async () => {
    vi.stubEnv('GOVERNED_EXECUTION_PREVIEW', '1')
    const transport = createCapabilityTransport()
    const base = await transport.prepare(input)
    const tenantChanged = await transport.prepare({ ...input, context: { ...context, tenantId: 'other-tenant' } })
    const bindingChanged = await transport.prepare({ ...input, context: { ...context, bindingId: 'other-binding' } })
    const targetChanged = await transport.prepare({ ...input, context: { ...context, payload: { accountId: 'other-entity' } } })
    expect(new Set([base.planHash, tenantChanged.planHash, bindingChanged.planHash, targetChanged.planHash]).size).toBe(4)
  })

  it('keeps preview expected state frozen after preparation', async () => {
    vi.stubEnv('GOVERNED_EXECUTION_PREVIEW', '1')
    const transport = createCapabilityTransport()
    const expectedState = { state: 'suspended' }
    const plan = await transport.prepare({ ...input, expectedState })
    expectedState.state = 'active'
    await transport.approve(plan.planHash, 'Synthetic fixture approval')
    // Preview changes are kept per binding; read the target through the plan's binding, as governed readback does.
    expect(await transport.read('entity-fixture', context.bindingId)).toMatchObject({ entity: { id: 'entity-fixture', state: 'suspended' }, evidence: 'development_sample' })
  })
})
