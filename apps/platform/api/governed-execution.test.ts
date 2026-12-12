import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { approveGovernedAction, authorizeTenantBinding, getExecutionReceipt, listExecutionReceipts, prepareGovernedAction, rejectGovernedAction, verifyGovernedReadback } from './services/governed-execution'
import { createGovernedExecutionStore, resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { createCapabilityTransport } from './services/capability-transport'
import { getOrganizationMemoryProjection } from './services/organization-memory'

const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
let server: Server

beforeEach(async () => {
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
  process.env.GOVERNED_EXECUTION_PREVIEW = '1'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  delete process.env.SPINE_GATEWAY_URL
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
})

afterEach(async () => {
  vi.restoreAllMocks()
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  delete process.env.GOVERNED_EXECUTION_PERSISTENCE
  delete process.env.ORGANIZATION_MEMORY_PREVIEW
  delete process.env.ORGANIZATION_MEMORY_PERSISTENCE
  if (server) {
    server.close()
    await once(server, 'close')
  }
})

describe('governed connector execution', () => {
  it('freezes a proposal, approves through MCP, independently reads back, and refreshes Workbench', async () => {
    const prepared = await prepareGovernedAction({
      ...scope,
      bindingId: 'conn_salesforce_revenue',
      operation: 'connector.binding.suspend',
      payload: { intent: 'Suspend the stale production binding', accountId: 'bor_account_0184' },
      expectedState: { state: 'suspended' },
      createdBy: 'test-approver',
      intent: 'Suspend the stale production binding',
    })
    expect(prepared.state).toBe('approval_required')
    expect(prepared.dispatched).toBe(false)
    expect(prepared.plan.state).toBe('proposal')

    const result = await approveGovernedAction(scope, prepared.plan.planHash, 'Reviewed the binding and rollback plan', 'test-approver')
    expect(result.state).toBe('reconciled')
    expect(result.receipt.stage).toBe('reconciled')
    expect(result.receipt.independentReadback).toBeTruthy()
    expect(result.audit.readback).toBe('matched_sample')
    expect(result.projection?.revision).toBe(5)
    expect(result.projection?.workbench.views.find(view => view.title === 'Integration health')?.metric).toBe('3 living connectors')
    const receipts = await listExecutionReceipts(scope.tenantId, scope.workspaceId)
    expect(receipts).toHaveLength(1)
  })

  it('does not dispatch or append another memory revision for an idempotent approval replay', async () => {
    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: 'test-approver', intent: 'Suspend binding' })
    const first = await approveGovernedAction(scope, prepared.plan.planHash, 'Approved once', 'test-approver')
    const second = await approveGovernedAction(scope, prepared.plan.planHash, 'Approved once', 'test-approver')
    expect(second.receipt.id).toBe(first.receipt.id)
    expect(second.projection?.revision).toBe(5)
    expect((await listExecutionReceipts(scope.tenantId, scope.workspaceId)).length).toBe(1)
  })

  it.each(['revoked', 'suspended'])('does not approve or dispatch when the binding becomes %s after proposal', async lifecycleStage => {
    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: 'test-approver', intent: 'Suspend binding' })
    const store = createGovernedExecutionStore()
    const binding = await store.getBinding(scope.tenantId, scope.workspaceId, prepared.plan.bindingId)
    if (!binding) throw new Error('Fixture binding missing')
    await store.putBinding({ ...binding, lifecycleStage })
    const dispatch = vi.spyOn(createCapabilityTransport(), 'approve')

    await expect(approveGovernedAction(scope, prepared.plan.planHash, 'Reviewed before authorization changed', 'test-approver')).rejects.toThrow('binding_not_authorized')

    expect(dispatch).not.toHaveBeenCalled()
    expect((await store.getPlan(prepared.plan.planHash))?.state).toBe('proposal')
    expect(await store.getReceipt(prepared.plan.planHash)).toBeNull()
    expect((await store.listSync(scope.tenantId, scope.workspaceId)).map(event => event.state)).toEqual(['proposal_created'])
  })

  it('records rejection without an execution receipt and refuses another tenant', async () => {
    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: 'test-approver', intent: 'Suspend binding' })
    const result = await rejectGovernedAction(scope, prepared.plan.planHash, 'Rejected after impact review', 'test-approver')
    expect(result.state).toBe('rejected')
    expect(result.dispatched).toBe(false)
    expect((await listExecutionReceipts(scope.tenantId, scope.workspaceId)).length).toBe(0)
    await expect(prepareGovernedAction({ ...scope, tenantId: 'tenant-other', bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Cross tenant attempt' }, expectedState: { state: 'suspended' }, createdBy: 'attacker', intent: 'Cross tenant attempt' })).rejects.toThrow('binding_not_found')
  })

  it('denies every planHash operation outside the authenticated tenant and workspace', async () => {
    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Tenant isolation check', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: 'test-approver', intent: 'Tenant isolation check' })
    const other = { tenantId: 'tenant-other', workspaceId: 'workspace-other' }

    await expect(approveGovernedAction(other, prepared.plan.planHash, 'Cross tenant approval', 'attacker')).rejects.toThrow('plan_not_found')
    await expect(rejectGovernedAction(other, prepared.plan.planHash, 'Cross tenant rejection', 'attacker')).rejects.toThrow('plan_not_found')
    await expect(verifyGovernedReadback(other, prepared.plan.planHash, 'attacker')).rejects.toThrow('plan_not_found')
    await expect(getExecutionReceipt(other, prepared.plan.planHash)).rejects.toThrow('plan_not_found')

    await approveGovernedAction(scope, prepared.plan.planHash, 'Approved by the owning workspace', 'test-approver')
    expect((await getExecutionReceipt(scope, prepared.plan.planHash)).stage).toBe('reconciled')
    await expect(getExecutionReceipt(other, prepared.plan.planHash)).rejects.toThrow('plan_not_found')
    await expect(verifyGovernedReadback(other, prepared.plan.planHash, 'attacker')).rejects.toThrow('plan_not_found')
    expect(await listExecutionReceipts(other.tenantId, other.workspaceId)).toHaveLength(0)
  })

  it('persists a fresh development binding without claiming provider OAuth', async () => {
    const binding = await authorizeTenantBinding({ ...scope, providerId: 'zendesk', subjectType: 'organization', subjectId: scope.tenantId, oauthCustody: 'Spine Broker' })
    expect(binding.lifecycleStage).toBe('authorized_sample')
    expect(binding.readbackState).toBe('not_observed')
    expect(binding.transport).toBe('mcp')
  })
})

describe('independent readback mismatch', () => {
  it('does not reconcile an empty expectation against an empty readback', async () => {
    const before = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)
    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: {}, createdBy: 'test-approver', intent: 'Suspend binding' })
    vi.spyOn(createCapabilityTransport(), 'read').mockResolvedValue({})

    const result = await approveGovernedAction(scope, prepared.plan.planHash, 'Reviewed with no expected-state assertions', 'test-approver')

    expect(result.state).toBe('readback_failed')
    expect(result.receipt.stage).toBe('readback_failed')
    expect(result.receipt.canonicalVersion).toBeNull()
    expect(result.projection).toBeUndefined()
    expect(result.audit.readback).toBe('mismatch')
    expect((await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)).revision).toBe(before.revision)
  })

  it('fails reconciliation and leaves canonical memory unchanged', async () => {
    server = createServer((request, response) => {
      if (request.url === '/api/v1/spine-network/tools/prepare_action') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ planHash: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' }))
        return
      }
      if (request.url === '/api/v1/spine-network/tools/approve_action') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ state: 'executed_unverified', dispatched: true }))
        return
      }
      if (request.url === '/api/v1/spine-network/tools/get_entity_detail') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ entity: { state: 'enabled' } }))
        return
      }
      response.writeHead(404).end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Mismatch fixture did not bind')
    process.env.GOVERNED_EXECUTION_PREVIEW = '0'
    process.env.SPINE_GATEWAY_URL = `http://127.0.0.1:${address.port}`

    const prepared = await prepareGovernedAction({ ...scope, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: 'test-approver', intent: 'Suspend binding' })
    const result = await approveGovernedAction(scope, prepared.plan.planHash, 'Reviewed and approved', 'test-approver')
    expect(result.state).toBe('readback_failed')
    expect(result.receipt.stage).toBe('readback_failed')
    expect(result.projection).toBeUndefined()
    expect(result.audit.readback).toBe('mismatch')
  })
})

describe('governed execution REST boundary', () => {
  it('supports bindings, proposal, approval, receipt, and independent readback', async () => {
    process.env.NODE_ENV = 'test'
    const { default: app } = await import('./boot')
    const bindings = await app.request('/api/governed-execution/bindings')
    expect(bindings.status).toBe(200)
    expect((await bindings.json() as { bindings: unknown[] }).bindings.length).toBe(1)

    const prepared = await app.request('/api/governed-execution/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, intent: 'Suspend binding' }),
    })
    expect(prepared.status).toBe(201)
    const proposal = await prepared.json() as { plan: { planHash: string } }
    const approved = await app.request(`/api/governed-execution/approvals/${proposal.plan.planHash}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ auditReason: 'Reviewed and approved' }),
    })
    expect(approved.status).toBe(200)
    expect((await approved.json() as { state: string }).state).toBe('reconciled')
    const readback = await app.request(`/api/governed-execution/receipts/${proposal.plan.planHash}/readback`, { method: 'POST', body: '{}' })
    expect(readback.status).toBe(200)
    expect((await readback.json() as { state: string }).state).toBe('reconciled')
  })
})
