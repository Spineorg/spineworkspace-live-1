import { randomUUID } from 'node:crypto'
import { requireExecutionAuthority, requireFrozenApproval, assertApprovalClaims, assertAuthorityUnchanged, assertOrganizationExecutionBinding, ExecutionAuthorityError, type ExecutionAuthorityOptions } from './execution-authority'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore } from '../../../../packages/database/src/organization-memory'
import { createMarketplaceRegistryStore } from '../../../../packages/database/src/marketplace-registry'
import { getOrganizationMemoryProjection } from './organization-memory'
import { createCapabilityTransport } from './capability-transport'
import { matchGovernedReadback, validateGovernedReadbackPlan, validateGovernedProviderEnvelope } from './governed-readback'
import { isGovernedExecutionPreview } from '../lib/governed-preview'
import type { GovernedOperation, GovernedActionPlan, GovernedExecutionReceipt, GovernedExecutionResult, TenantConnectorBinding } from '../../../../contracts/governed-execution'

function assertBindingAuthorized(binding: TenantConnectorBinding, operation?: GovernedOperation) {
  if (!['authorized', 'authorized_sample', 'enabled', 'verified'].includes(binding.lifecycleStage)) throw new Error('binding_not_authorized')
  if (!isGovernedExecutionPreview() && binding.lifecycleStage === 'authorized_sample') throw new Error('binding_not_authorized')
  // Preview fixtures predate per-operation bindings. A real dispatch must use the
  // exact capability authorized by the binding; a caller cannot substitute one.
  if (!isGovernedExecutionPreview() && operation && binding.capabilityId !== operation) throw new Error('binding_operation_mismatch')
}

function assertReadbackPlan(plan: Pick<GovernedActionPlan, 'operation' | 'bindingId' | 'payload' | 'expectedState'>) {
  const validation = validateGovernedReadbackPlan(plan)
  if (!validation.valid) throw new Error(`readback_plan_invalid:${validation.reason}`)
}

function hasDispatchAcknowledgement(receipt: GovernedExecutionReceipt) {
  const value = receipt.providerReceipt
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const ack = value as Record<string, unknown>
  if (!validateGovernedProviderEnvelope(ack, { allowDevelopmentSample: receipt.evidence === 'development_sample' && isGovernedExecutionPreview() }).valid) return false
  return Object.hasOwn(ack, 'state') && ack.state === 'executed_unverified'
    && Object.hasOwn(ack, 'dispatched') && ack.dispatched === true
    && Object.hasOwn(ack, 'planHash') && ack.planHash === receipt.planHash
    && !Object.hasOwn(ack, 'error') && !Object.hasOwn(ack, 'errors')
    && ack.success !== false && ack.isError !== true
    && (receipt.evidence === 'development_sample' || !['development_sample', 'sample', 'development_approval_only'].includes(String(ack.evidence)))
}

function executionEvidence(): GovernedExecutionReceipt['evidence'] {
  return isGovernedExecutionPreview() ? 'development_sample' : 'observed'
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
}, request?: Request, authorityOptions?: ExecutionAuthorityOptions) {
  const authority = await requireExecutionAuthority(request, authorityOptions, input, input.createdBy, 'work:write')
  const store = createGovernedExecutionStore()
  const binding = await store.getBinding(input.tenantId, input.workspaceId, input.bindingId)
  if (!binding) throw new Error('binding_not_found')
  assertBindingAuthorized(binding, input.operation)
  assertOrganizationExecutionBinding(binding, input, authority === null)
  assertReadbackPlan(input)
  if (binding.transport !== 'mcp') throw new Error('capability_transport_unsupported')

  const transport = createCapabilityTransport(request)
  const prepared = await transport.prepare({ capabilityId: binding.capabilityId, intent: input.intent, expectedState: input.expectedState, context: { tenantId: input.tenantId, workspaceId: input.workspaceId, bindingId: input.bindingId, operation: input.operation, payload: input.payload } })
  const previous = await store.getPlan(prepared.planHash)
  const timestamp = previous?.createdAt ?? new Date().toISOString()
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
    correlationId: prepared.correlationId ?? previous?.correlationId ?? `corr_${randomUUID()}`,
    createdBy: input.createdBy,
    approvedBy: null,
    auditReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  if (authority) {
    const current = await requireExecutionAuthority(request, authorityOptions, input, input.createdBy, 'work:write')
    if (current) assertAuthorityUnchanged(authority, current)
  }
  const storedPlan = await store.putPlan(plan)
  await store.appendSync({ originEventId: plan.planHash, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'proposal_created', planHash: plan.planHash })
  return { state: 'approval_required', plan: storedPlan, dispatched: false, execution: { state: 'not_permitted' }, readback: 'not_observed' }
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

export async function getGovernedPlan(scope: ExecutionScope, planHash: string) { return getScopedPlan(createGovernedExecutionStore(), scope, planHash) }

export async function getExecutionReceipt(scope: ExecutionScope, planHash: string) {
  const store = createGovernedExecutionStore()
  await getScopedPlan(store, scope, planHash)
  const receipt = await store.getReceipt(scope, planHash)
  if (!receipt) throw new Error('execution_receipt_not_found')
  return receipt
}

export async function approveGovernedAction(scope: ExecutionScope, planHash: string, auditReason: string, approvedBy: string, request?: Request, authorityOptions?: ExecutionAuthorityOptions, reviewedPlanHash?: string): Promise<GovernedExecutionResult> {
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  const authority = await requireExecutionAuthority(request, authorityOptions, scope, approvedBy, 'proposal:approve', true)
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  assertReadbackPlan(plan)
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')
  assertBindingAuthorized(binding, plan.operation)
  assertOrganizationExecutionBinding(binding, scope, authority === null)
  if (authority && reviewedPlanHash !== planHash) throw new ExecutionAuthorityError('reviewed_plan_hash_mismatch', 409)
  const existingReceipt = await store.getReceipt(scope, planHash)
  // A retry can read or repair local projections, but can never dispatch again.
  if (existingReceipt) return verifyGovernedReadback(scope, planHash, approvedBy, request, authorityOptions)
  if (plan.state !== 'proposal' && plan.state !== 'approved') throw new Error('execution_claim_pending')

  const approval = await requireFrozenApproval(request, authorityOptions, authority, plan, binding, auditReason.trim(), reviewedPlanHash)
  if (authority) {
    const current = await requireExecutionAuthority(request, authorityOptions, scope, approvedBy, 'proposal:approve', true)
    if (current) assertAuthorityUnchanged(authority, current)
  }
  if (authority) {
    const reviewedBinding = await store.getBinding(scope.tenantId, scope.workspaceId, binding.id)
    if (!reviewedBinding || JSON.stringify(reviewedBinding) !== JSON.stringify(binding)) throw new ExecutionAuthorityError('approved_binding_changed', 403)
  }
  if (plan.state === 'approved' && (plan.approvedBy !== approvedBy || plan.auditReason !== auditReason.trim())) throw new ExecutionAuthorityError('approval_record_mismatch', 403)
  await store.markApproved(planHash, approvedBy, auditReason.trim())
  if (!await store.claimExecution(scope, planHash)) throw new Error('execution_claim_pending')
  const approvedPlan = await getScopedPlan(store, scope, planHash)
  if (!approvedPlan.approvedBy || !approvedPlan.auditReason) throw new Error('approval_record_missing')
  if (approvedPlan.approvedBy !== approvedBy || approvedPlan.auditReason !== auditReason.trim()) throw new ExecutionAuthorityError('approval_record_mismatch', 403)
  const timestamp = new Date().toISOString()
  const executingReceipt: GovernedExecutionReceipt = {
    id: `exe_${randomUUID()}`, planHash, provider: binding.providerId,
    idempotencyKey: planHash, stage: 'executing', evidence: executionEvidence(),
    providerReceipt: null, independentReadback: null, canonicalVersion: null,
    createdAt: timestamp, updatedAt: timestamp,
  }
  // Persist intent before calling the provider. An error after this point is
  // ambiguous: the claim is deliberately never released or redispatched.
  await store.putReceipt(scope, executingReceipt)
  if (authority && approval) {
    const current = await requireExecutionAuthority(request, authorityOptions, scope, approvedBy, 'proposal:approve', true)
    if (current) { assertAuthorityUnchanged(authority, current); assertApprovalClaims(approval, current, plan, binding) }
    const currentBinding = await store.getBinding(scope.tenantId, scope.workspaceId, binding.id)
    if (!currentBinding) throw new Error('binding_not_found')
    assertBindingAuthorized(currentBinding, plan.operation)
    assertOrganizationExecutionBinding(currentBinding, scope)
    if (JSON.stringify(currentBinding) !== JSON.stringify(binding)) throw new ExecutionAuthorityError('approved_binding_changed', 403)
  }
  const transport = createCapabilityTransport(request)
  const providerReceipt = await transport.approve(planHash, approvedPlan.auditReason)
  const acknowledgedReceipt = { ...executingReceipt, providerReceipt }
  if (!hasDispatchAcknowledgement(acknowledgedReceipt)) {
    const failed = { ...acknowledgedReceipt, stage: 'execution_failed' as const }
    await store.putReceipt(scope, failed)
    return { state: 'execution_failed', planHash, receipt: failed, audit: { planHash, correlationId: plan.correlationId, approver: approvedPlan.approvedBy, readback: 'not_observed' } }
  }
  await store.putReceipt(scope, acknowledgedReceipt)
  if (plan.operation === 'marketplace.connection.publish') {
    await createMarketplaceRegistryStore().publishListing({
      id: String(plan.payload.id), providerId: String(plan.payload.providerId),
      version: String(plan.payload.version), manifest: plan.payload.manifest as Record<string, unknown>,
      checksum: String(plan.expectedState.checksum), state: 'published',
      evidence: acknowledgedReceipt.evidence, publishedAt: timestamp,
    })
  }
  return verifyGovernedReadback(scope, planHash, approvedBy, request, authorityOptions)
}

async function finishReconciliation(plan: GovernedActionPlan, binding: TenantConnectorBinding, receipt: GovernedExecutionReceipt, guard?: () => Promise<void>): Promise<GovernedExecutionResult> {
  const store = createGovernedExecutionStore()
  const scope = { tenantId: plan.tenantId, workspaceId: plan.workspaceId }
  const planHash = plan.planHash
  const sample = receipt.evidence === 'development_sample'
  if (plan.operation === 'connector.binding.activate') {
    await guard?.()
    await createMarketplaceRegistryStore().putInstallation({
      id: `${plan.tenantId}:${plan.workspaceId}:${plan.payload.listingId}`,
      tenantId: plan.tenantId, workspaceId: plan.workspaceId,
      listingId: String(plan.payload.listingId), bindingId: binding.id,
      state: 'active', planHash, activatedAt: receipt.updatedAt,
    })
  }
  // The existing event primary key makes this repeatable across crashes without
  // allocating another memory revision. The approval reference is not its hash.
  await guard?.()
  await createOrganizationMemoryStore().appendEventOnce(plan.tenantId, plan.workspaceId, `${planHash}:projection`, {
    eventType: 'connector.readback', providerId: binding.providerId, connectionId: binding.id,
    evidence: receipt.evidence, correlationId: plan.correlationId, planHash,
    approvedPlanHash: planHash, occurredAt: receipt.createdAt,
    payload: {
      name: `${binding.providerId} · ${plan.operation}`, scope: 'Workspace',
      state: sample ? 'readback_sample' : 'reconciled',
      readback: sample ? 'matched_sample' : 'matched', dispatched: true,
    },
  })
  await store.appendSync({ originEventId: `${planHash}:projection`, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'projection_refreshed', planHash })
  await guard?.()
  const finalReceipt = await store.putReceipt(scope, { ...receipt, stage: 'reconciled' as const })
  return { state: 'reconciled', planHash, receipt: finalReceipt,
    projection: await getOrganizationMemoryProjection(plan.tenantId, plan.workspaceId),
    audit: { planHash, correlationId: plan.correlationId, approver: plan.approvedBy ?? '', readback: sample ? 'matched_sample' : 'matched' },
  }
}

export async function verifyGovernedReadback(scope: ExecutionScope, planHash: string, actor: string, request?: Request, authorityOptions?: ExecutionAuthorityOptions): Promise<GovernedExecutionResult> {
  const authority = await requireExecutionAuthority(request, authorityOptions, scope, actor, 'capability.execute', true)
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  assertReadbackPlan(plan)
  const receipt = await store.getReceipt(scope, planHash)
  if (!receipt) throw new Error('execution_receipt_not_found')
  if (!receipt.providerReceipt) throw new Error('execution_outcome_unknown')
  if (!hasDispatchAcknowledgement(receipt)) {
    return { state: 'execution_failed', planHash, receipt, audit: { planHash, correlationId: plan.correlationId, approver: plan.approvedBy ?? actor, readback: 'not_observed' } }
  }
  if (receipt.evidence === 'development_sample' && !isGovernedExecutionPreview()) throw new Error('sample_evidence_not_authorized')
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')
  assertBindingAuthorized(binding, plan.operation)
  assertOrganizationExecutionBinding(binding, scope, authority === null)
  const guard = async () => {
    if (!authority) return
    const current = await requireExecutionAuthority(request, authorityOptions, scope, actor, 'capability.execute', true)
    if (current) assertAuthorityUnchanged(authority, current)
    const currentBinding = await store.getBinding(scope.tenantId, scope.workspaceId, binding.id)
    if (!currentBinding) throw new Error('binding_not_found')
    assertBindingAuthorized(currentBinding, plan.operation)
    assertOrganizationExecutionBinding(currentBinding, scope)
    if (JSON.stringify(currentBinding) !== JSON.stringify(binding)) throw new ExecutionAuthorityError('approved_binding_changed', 403)
  }
  const options = { allowDevelopmentSample: receipt.evidence === 'development_sample' && isGovernedExecutionPreview() }
  // A persisted verified readback is sufficient to repair local projections;
  // retries do not need another provider request or a new observation timestamp.
  const recovering = receipt.stage === 'verifying_readback' || receipt.stage === 'reconciled'
  const readback = recovering ? receipt.independentReadback
    : plan.operation === 'marketplace.connection.publish'
      ? await createMarketplaceRegistryStore().getListing(String(plan.payload.id))
      : await createCapabilityTransport(request).read(plan.payload.accountId ? String(plan.payload.accountId) : binding.id, binding.id)
  const { matched } = matchGovernedReadback(plan, readback, receipt.providerReceipt, options)
  const verifiedReceipt: GovernedExecutionReceipt = {
    ...receipt, stage: matched ? 'verifying_readback' : 'readback_failed', independentReadback: readback,
    canonicalVersion: matched ? `spine.${plan.operation}.${planHash.slice(7, 15)}.r${plan.createdAt.slice(0, 10)}` : null,
    updatedAt: recovering ? receipt.updatedAt : new Date().toISOString(),
  }
  // Save verification before projection; save reconciliation only after it.
  await guard()
  const checkpoint = await store.putReceipt(scope, verifiedReceipt)
  const checkpointMatched = (checkpoint.stage === 'verifying_readback' || checkpoint.stage === 'reconciled') && matchGovernedReadback(plan, checkpoint.independentReadback, checkpoint.providerReceipt, options).matched
  await store.appendSync({ originEventId: `${planHash}:readback:${checkpointMatched ? 'matched' : 'mismatch'}`, tenantId: plan.tenantId, workspaceId: plan.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'inbound', state: checkpointMatched ? 'provider_readback_matched' : 'provider_readback_mismatch', planHash })
  if (!checkpointMatched) return { state: 'readback_failed', planHash, receipt: checkpoint, audit: { planHash, correlationId: plan.correlationId, approver: plan.approvedBy ?? actor, readback: 'mismatch' } }
  if (authority) {
    const current = await requireExecutionAuthority(request, authorityOptions, scope, actor, 'capability.execute', true)
    if (current) assertAuthorityUnchanged(authority, current)
  }
  return finishReconciliation(plan, binding, checkpoint, guard)
}


export async function rejectGovernedAction(scope: ExecutionScope, planHash: string, auditReason: string, actor: string, request?: Request, authorityOptions?: ExecutionAuthorityOptions, reviewedPlanHash?: string) {
  const authority = await requireExecutionAuthority(request, authorityOptions, scope, actor, 'proposal:approve', true)
  if (authority && reviewedPlanHash !== planHash) throw new ExecutionAuthorityError('reviewed_plan_hash_mismatch', 409)
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  const store = createGovernedExecutionStore()
  const plan = await getScopedPlan(store, scope, planHash)
  if (plan.state !== 'proposal') throw new Error('plan_not_approvable')
  const binding = await store.getBinding(plan.tenantId, plan.workspaceId, plan.bindingId)
  if (!binding) throw new Error('binding_not_found')
  assertOrganizationExecutionBinding(binding, scope, authority === null)
  await store.markRejected(planHash, actor, auditReason.trim())
  if ((await getScopedPlan(store, scope, planHash)).state !== 'rejected') throw new Error('plan_not_approvable')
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
  if (!isGovernedExecutionPreview()) throw new Error('provider_oauth_required')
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
    .filter(plan => plan.bindingId === bindingId && plan.approvedBy && ['approved', 'executing', 'verifying_readback', 'reconciled'].includes(plan.state))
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
