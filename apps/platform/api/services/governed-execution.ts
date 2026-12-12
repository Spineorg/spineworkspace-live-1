import { eligibleSource, isLocalPreview } from './workbench-source'
import { randomUUID } from 'node:crypto'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore } from '../../../../packages/database/src/organization-memory'
import { createMarketplaceRegistryStore } from '../../../../packages/database/src/marketplace-registry'
import { getOrganizationMemoryProjection } from './organization-memory'
import { createCapabilityTransport, providerRecord } from './capability-transport'
import type { GovernedOperation, GovernedActionPlan, GovernedExecutionReceipt, GovernedExecutionResult } from '../../../../contracts/governed-execution'

function matchesExpected(actual: Record<string, unknown>, expected: Record<string, unknown>) {
  return Object.entries(expected).every(([key, value]) => JSON.stringify(actual[key]) === JSON.stringify(value))
}

function executionEvidence(): GovernedExecutionReceipt['evidence'] {
  return isLocalPreview() ? 'development_sample' : 'observed'
}

export async function listTenantBindings(tenantId: string, workspaceId: string) {
  return createGovernedExecutionStore().listBindings(tenantId, workspaceId)
}

export async function listGovernedPlans(tenantId: string, workspaceId: string) {
  return createGovernedExecutionStore().listPlans(tenantId, workspaceId)
}

export async function listExecutionReceipts(tenantId: string, workspaceId: string) {
  return createGovernedExecutionStore().listReceipts(tenantId, workspaceId)
}

export async function prepareGovernedAction(input: {
  tenantId: string
  workspaceId: string
  bindingId: string
  operation: GovernedOperation
  payload: Record<string, unknown>
  expectedState: Record<string, unknown>
  createdBy: string
  intent: string
}, request?: Request) {
  const store = createGovernedExecutionStore()
  const binding = await store.getBinding(input.tenantId, input.workspaceId, input.bindingId)
  if (!binding) throw new Error('binding_not_found')
  if (!['authorized', 'authorized_sample', 'enabled', 'verified'].includes(binding.lifecycleStage)) throw new Error('binding_not_authorized')
  if (binding.transport !== 'mcp') throw new Error('capability_transport_unsupported')

  if ((input.operation === 'connector.binding.suspend' || input.operation === 'account.health.update') &&
      (!eligibleSource(binding, { ...input, actor: input.createdBy }) || binding.capabilityId !== input.operation)) throw new Error('binding_not_authorized')
  const transport = createCapabilityTransport(request)
  const prepared = await transport.prepare({ capabilityId: binding.capabilityId, bindingId: binding.id, intent: input.intent, expectedState: input.expectedState })
  const timestamp = new Date().toISOString()
  const plan: GovernedActionPlan = {
    planHash: prepared.planHash,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    bindingId: input.bindingId,
    capabilityId: binding.capabilityId,
    operation: input.operation,
    payload: input.payload,
    expectedState: input.expectedState,
    state: 'proposal',
    correlationId: prepared.correlationId ?? `corr_${randomUUID()}`,
    createdBy: input.createdBy,
    approvedBy: null,
    auditReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  await store.putPlan(plan)
  await store.appendSync({ originEventId: plan.planHash, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'proposal_created', planHash: plan.planHash })
  return { state: 'approval_required', plan, dispatched: false, execution: { state: 'not_permitted' }, readback: 'not_observed' }
}

type ExecutionScope = { tenantId: string; workspaceId: string }

async function getScopedPlan(
  store: ReturnType<typeof createGovernedExecutionStore>,
  scope: ExecutionScope,
  planHash: string,
) {
  const plan = await store.getPlan(planHash)
  if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) {
    throw new Error('plan_not_found')
  }
  return plan
}

export async function getExecutionReceipt(scope: ExecutionScope, planHash: string) {
  const store = createGovernedExecutionStore()
  await getScopedPlan(store, scope, planHash)
  const receipt = await store.getReceipt(planHash)
  if (!receipt) throw new Error('execution_receipt_not_found')
  return receipt
}

export async function approveGovernedAction(scope: ExecutionScope, planHash: string, auditReason: string, approvedBy: string, request?: Request): Promise<GovernedExecutionResult> {
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  const existingReceipt = await store.getReceipt(planHash)
  if (existingReceipt?.stage === 'reconciled') {
    return { state: 'reconciled', planHash, receipt: existingReceipt, projection: await getOrganizationMemoryProjection(plan.tenantId, plan.workspaceId), audit: { planHash, correlationId: plan.correlationId, approver: approvedBy, readback: executionEvidence() === 'development_sample' ? 'matched_sample' : 'matched' } }
  }
  if (plan.state !== 'proposal' && plan.state !== 'approved') throw new Error('plan_not_approvable')
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')

  if ((plan.operation === 'connector.binding.suspend' || plan.operation === 'account.health.update') &&
      (!eligibleSource(binding, { ...scope, actor: approvedBy }) || binding.capabilityId !== plan.operation)) throw new Error('binding_not_authorized')
  await store.markApproved(planHash, approvedBy, auditReason.trim())
  const transport = createCapabilityTransport(request)
  const timestamp = new Date().toISOString()
  const providerReceipt = await transport.approve(planHash, auditReason.trim())
  const executingReceipt: GovernedExecutionReceipt = {
    id: `exe_${randomUUID()}`,
    planHash,
    provider: binding.providerId,
    idempotencyKey: planHash,
    stage: 'executing',
    evidence: executionEvidence(),
    providerReceipt,
    independentReadback: null,
    canonicalVersion: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  await store.putReceipt(executingReceipt)
  if (plan.operation === 'marketplace.connection.publish') {
    const registry = createMarketplaceRegistryStore()
    await registry.publishListing({
      id: String(plan.payload.id),
      providerId: String(plan.payload.providerId),
      version: String(plan.payload.version),
      manifest: plan.payload.manifest as Record<string, unknown>,
      checksum: String(plan.expectedState.checksum),
      state: 'published',
      evidence: executionEvidence(),
      publishedAt: timestamp,
    })
  }
  return verifyGovernedReadback(scope, planHash, approvedBy, request)
}

export async function verifyGovernedReadback(scope: ExecutionScope, planHash: string, actor: string, request?: Request): Promise<GovernedExecutionResult> {
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  const receipt = await store.getReceipt(planHash)
  if (!receipt) throw new Error('execution_receipt_not_found')
  if (receipt.stage === 'reconciled') {
    return { state: 'reconciled', planHash, receipt, projection: await getOrganizationMemoryProjection(plan.tenantId, plan.workspaceId), audit: { planHash, correlationId: plan.correlationId, approver: actor, readback: executionEvidence() === 'development_sample' ? 'matched_sample' : 'matched' } }
  }
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')
  const transport = createCapabilityTransport(request)
  const readTarget = plan.operation === 'connector.binding.suspend' ? binding.id : String(plan.payload.accountId ?? binding.id)
  const readback = plan.operation === 'marketplace.connection.publish'
    ? await createMarketplaceRegistryStore().getListing(String(plan.payload.id))
    : await transport.read(readTarget, binding.id)
  const actual = providerRecord(readback)
  const targetMatches = plan.operation !== 'connector.binding.suspend' || (actual.id ?? actual.entity_id) === binding.id
  const matched = targetMatches && matchesExpected(actual, plan.expectedState)
  const timestamp = new Date().toISOString()

  const finalReceipt: GovernedExecutionReceipt = {
    ...receipt,
    stage: matched ? 'reconciled' : 'readback_failed',
    independentReadback: readback,
    canonicalVersion: matched ? `spine.${plan.operation}.${planHash.slice(7, 15)}.r${plan.expectedState.revision ?? plan.createdAt.slice(0, 10)}` : null,
    updatedAt: timestamp,
  }
  await store.putReceipt(finalReceipt)
  await store.appendSync({ originEventId: `${planHash}:readback`, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'inbound', state: matched ? 'provider_readback_matched' : 'provider_readback_mismatch', planHash })
  if (plan.operation === 'connector.binding.activate' && matched) {
    await createMarketplaceRegistryStore().putInstallation({
      id: `${plan.tenantId}:${plan.workspaceId}:${plan.payload.listingId}`,
      tenantId: plan.tenantId,
      workspaceId: plan.workspaceId,
      listingId: String(plan.payload.listingId),
      bindingId: binding.id,
      state: 'active',
      planHash,
      activatedAt: timestamp,
    })
  }
  if (!matched) {
    return { state: 'readback_failed', planHash, receipt: finalReceipt, audit: { planHash, correlationId: plan.correlationId, approver: actor, readback: 'mismatch' } }
  }

  const memoryStore = createOrganizationMemoryStore()
  await memoryStore.appendEvent(plan.tenantId, plan.workspaceId, {
    eventType: 'connector.readback',
    providerId: binding.providerId,
    connectionId: binding.id,
    evidence: executionEvidence(),
    correlationId: plan.correlationId,
    planHash,
    payload: {
      name: `${binding.providerId} · ${plan.operation}`,
      scope: 'Workspace',
      state: executionEvidence() === 'development_sample' ? 'readback_sample' : 'reconciled',
      readback: executionEvidence() === 'development_sample' ? 'matched_sample' : 'matched',
      dispatched: true,
    },
  })
  await store.appendSync({ originEventId: `${planHash}:projection`, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'projection_refreshed', planHash })
  return {
    state: 'reconciled',
    planHash,
    receipt: finalReceipt,
    projection: await getOrganizationMemoryProjection(plan.tenantId, plan.workspaceId),
    audit: { planHash, correlationId: plan.correlationId, approver: actor, readback: executionEvidence() === 'development_sample' ? 'matched_sample' : 'matched' },
  }
}


export async function rejectGovernedAction(scope: ExecutionScope, planHash: string, auditReason: string, actor: string) {
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  if (plan.state !== 'proposal') throw new Error('plan_not_approvable')
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')
  await store.markRejected(planHash, actor, auditReason.trim())
  await store.appendSync({ originEventId: `${planHash}:rejected`, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'proposal_rejected', planHash })
  return { state: 'rejected', planHash, dispatched: false, execution: { state: 'not_permitted' }, readback: 'not_observed' }
}


export async function authorizeTenantBinding(input: {
  tenantId: string
  workspaceId: string
  providerId: 'salesforce' | 'hubspot' | 'slack' | 'notion' | 'google-drive' | 'zendesk'
  subjectType: 'user' | 'organization'
  subjectId: string
  oauthCustody: string
}) {
  if (process.env.GOVERNED_EXECUTION_PREVIEW !== '1' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('provider_oauth_required')
  const store = createGovernedExecutionStore()
  const id = `conn_${input.providerId}_${input.tenantId}`
  const existing = await store.getBinding(input.tenantId, input.workspaceId, id)
  if (existing) return existing
  return store.putBinding({
    id,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    providerId: input.providerId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    transport: 'mcp',
    capabilityId: 'connector.binding.suspend',
    lifecycleStage: 'authorized_sample',
    oauthCustody: input.oauthCustody,
    credentialRef: `vault://${input.tenantId}/${input.providerId}`,
    readbackState: 'not_observed',
  })
}


export async function resolvePersistedBinding(principal: { tenantId: string; workspaceId: string; subjectType: 'user' | 'organization'; subjectId: string }, listingId: string) {
  const store = createGovernedExecutionStore()
  const bindingId = listingId === 'salesforce' ? 'conn_salesforce_revenue' : `conn_${listingId}_${principal.tenantId}`
  const persisted = await store.getBinding(principal.tenantId, principal.workspaceId, bindingId)
  if (!persisted) return { binding: undefined, approval: undefined }
  const approvedPlans = (await store.listPlans(principal.tenantId, principal.workspaceId))
    .filter(plan => plan.bindingId === bindingId && plan.approvedBy && ['approved', 'reconciled'].includes(plan.state))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  const latestApproved = approvedPlans[0]
  const readbackMatched = ['matched', 'matched_sample'].includes(persisted.readbackState)
  const evidenceExpiry = latestApproved ? new Date(latestApproved.updatedAt).getTime() + 30 * 60 * 1000 : Date.now() + 30 * 60 * 1000
  return {
    binding: {
      tenantId: persisted.tenantId,
      workspaceId: persisted.workspaceId,
      subjectType: persisted.subjectType,
      subjectId: persisted.subjectId,
      status: ['authorized', 'authorized_sample', 'enabled', 'verified', 'bound'].includes(persisted.lifecycleStage) ? 'bound' : 'declared',
      verified: readbackMatched,
      planHash: latestApproved?.planHash,
      evidence: readbackMatched
        ? { level: 5, predicates: ['contract-verified', 'tenant-isolation', 'readback-verified', 'credential-scope', 'governance-enforced'], evaluatedAt: latestApproved?.updatedAt ?? new Date().toISOString(), expiresAt: new Date(evidenceExpiry).toISOString() }
        : { level: 1, predicates: [] },
    },
    approval: latestApproved ? { approved: true, planHash: latestApproved.planHash, expiresAt: new Date(evidenceExpiry).toISOString() } : undefined,
  }
}
