import { describe, expect, it, vi } from 'vitest'
import { createGovernedClient, GovernedRequestError } from '../src/workbench/governed-client'
import type { GovernedActionPlan } from '../../../contracts/governed-execution'

const hash = `sha256:${'a'.repeat(64)}`
const plan: GovernedActionPlan = {
  planHash: hash, tenantId: 'tenant-client-fixture', workspaceId: 'workspace-client-fixture', bindingId: 'binding-org-fixture',
  operation: 'connector.binding.suspend', capabilityId: 'connector.binding.suspend', payload: { accountId: 'account-fixture', intent: 'Suspend the isolated fixture' },
  expectedState: { state: 'suspended' }, state: 'proposal', correlationId: 'correlation-fixture', createdBy: 'fixture-human',
  approvedBy: null, auditReason: null, createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z',
}
const execution = { state: 'reconciled', planHash: hash, receipt: { planHash: hash, stage: 'reconciled', providerReceipt: { acknowledged: true }, independentReadback: { state: 'suspended' }, canonicalVersion: 'fixture-r1' } }

function fixture(body: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(body, { status }))
  return { fetch, client: createGovernedClient({ baseUrl: 'https://isolated-api.invalid/', getSessionToken: async () => 'synthetic-signed-fixture-token', fetch }) }
}

describe('Workbench governed HTTP client (isolated response fixtures)', () => {
  it('requires a session token before sending a proposal or read', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGovernedClient({ getSessionToken: async () => null, fetch })
    await expect(client.bindings()).rejects.toMatchObject({ code: 'one_auth_required', status: 401 })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('sends explicit connection and record input through the configured API with no caller authority grants', async () => {
    const { client, fetch } = fixture({ state: 'approval_required', dispatched: false, plan })
    expect(await client.prepare({ bindingId: plan.bindingId, accountId: 'account-fixture', objective: 'Suspend the isolated fixture' })).toEqual(plan)
    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe('https://isolated-api.invalid/api/governed-execution/proposals')
    expect(request?.headers).toEqual({ accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer synthetic-signed-fixture-token' })
    expect(JSON.parse(String(request?.body))).toEqual({ bindingId: plan.bindingId, operation: 'connector.binding.suspend', payload: plan.payload, expectedState: plan.expectedState, intent: 'Suspend the isolated fixture' })
  })
  it('rejects a review for a different plan and refuses unsafe or incomplete review input', async () => {
    const mismatch = fixture({ plan: { ...plan, planHash: `sha256:${'b'.repeat(64)}` } })
    await expect(mismatch.client.review(hash)).rejects.toMatchObject({ code: 'reviewed_plan_mismatch' })
    for (const payload of [{ apiToken: 'do-not-render' }, { nested: { password: 'do-not-render' } }, { accountId: 'a'.repeat(8001) }]) {
      await expect(fixture({ plan: { ...plan, payload } }).client.review(hash)).rejects.toMatchObject({ code: 'plan_not_reviewable' })
    }
    await expect(fixture({ plan: { ...plan, expectedState: null } }).client.review(hash)).rejects.toMatchObject({ code: 'plan_not_reviewable' })
  })
  it('binds the human audit reason to the reviewed reference without supplying authority or decision receipts', async () => {
    const { client, fetch } = fixture(execution)
    await client.approve(plan, '  Reviewed exact scoped action  ')
    expect(fetch.mock.calls[0][0]).toBe(`https://isolated-api.invalid/api/governed-execution/approvals/${encodeURIComponent(hash)}`)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ auditReason: 'Reviewed exact scoped action', reviewedPlanHash: hash })
  })
  it('does not treat malformed or mismatched receipt responses as reconciliation', async () => {
    for (const response of [{ ...execution, planHash: 'different' }, { ...execution, receipt: { ...execution.receipt, planHash: 'different' } }, { ...execution, receipt: { ...execution.receipt, stage: 'executing' } }, { ...execution, receipt: { ...execution.receipt, independentReadback: null } }]) {
      await expect(fixture(response).client.approve(plan, 'Reviewed exact scoped action')).rejects.toMatchObject({ code: 'execution_response_invalid' })
    }
  })
  it('preserves denial status so the Workbench can remove previously displayed scope', async () => {
    const { client } = fixture({ reason: 'membership_inactive' }, 403)
    await expect(client.review(hash)).rejects.toEqual(new GovernedRequestError('membership_inactive', 403))
  })
  it('uses only the readback route for recovery', async () => {
    const { client, fetch } = fixture(execution)
    await client.readback(hash)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe(`https://isolated-api.invalid/api/governed-execution/receipts/${encodeURIComponent(hash)}/readback`)
    expect(fetch.mock.calls[0][1]?.body).toBe('{}')
  })
})
