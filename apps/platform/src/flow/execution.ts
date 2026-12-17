import { getSessionToken } from '../providers/auth'
import { workbenchPlatformUrl } from '../workbench/api-origin'
import type { Connection, Execution, Proposal, ServiceRead, WorkspaceScope } from './context'
import type { GovernedActionPlan, GovernedExecutionReceipt, TenantConnectorBinding } from '../../../../contracts/governed-execution'

async function headers(): Promise<Headers> {
  const result = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
  const token = await getSessionToken()
  if (token) result.set('authorization', `Bearer ${token}`)
  return result
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${workbenchPlatformUrl}${path}`, { ...init, headers: await headers(), cache: 'no-store' })
  const payload = await response.json().catch(() => null) as (T & { reason?: string; state?: string }) | null
  if (!response.ok || !payload) throw new ExecutionRequestError(payload?.reason || `governed_execution_${response.status}`, response.status, payload?.state)
  return payload
}

class ExecutionRequestError extends Error {
  readonly status: number
  readonly serviceState?: string

  constructor(message: string, status: number, serviceState?: string) {
    super(message)
    this.status = status
    this.serviceState = serviceState
  }
}

export function executionReadError(error: unknown): ServiceRead {
  const reason = error instanceof Error ? error.message : 'Request failed'
  if (error instanceof ExecutionRequestError) {
    if (error.status === 401) return { state: 'sign-in required', reason }
    if (error.status === 403) return { state: 'forbidden', reason }
    if (error.serviceState === 'configuration_required') return { state: 'configuration required', reason }
  }
  return { state: 'failed', reason }
}

function toConnection(binding: TenantConnectorBinding): Connection {
  return {
    id: binding.id,
    name: `${binding.providerId} · ${binding.capabilityId}`,
    provider: binding.providerId,
    scope: binding.subjectType === 'organization' ? 'Organization' : 'User',
    custody: binding.oauthCustody,
    readback: binding.readbackState,
    health: binding.lifecycleStage,
    tenantId: binding.tenantId,
    workspaceId: binding.workspaceId,
    transport: binding.transport,
  }
}

export async function fetchConnections() {
  const result = await request<{ bindings: TenantConnectorBinding[]; scope?: WorkspaceScope; evidence: 'development_sample' | 'observed' }>('/api/governed-execution/bindings')
  return { ...result, bindings: result.bindings.map(toConnection) }
}

export async function authorizeConnection(input: { providerId: TenantConnectorBinding['providerId']; subjectType: 'user' | 'organization'; subjectId: string; oauthCustody: string }): Promise<Connection> {
  const result = await request<{ binding: TenantConnectorBinding }>('/api/governed-execution/bindings', { method: 'POST', body: JSON.stringify(input) })
  return toConnection(result.binding)
}

export function toProposal(plan: GovernedActionPlan): Proposal {
  return {
    id: plan.planHash,
    title: String(plan.payload.intent || plan.operation),
    capability: plan.capabilityId,
    operation: plan.operation,
    planHash: plan.planHash,
    correlation: plan.correlationId,
    status: plan.state === 'proposal' ? 'Pending' : plan.state === 'rejected' ? 'Rejected' : 'Approved',
    reason: plan.auditReason || '',
    risk: 'High',
    summary: `${plan.operation} through the authorized ${plan.bindingId} connection. Independent provider readback is required before reconciliation.`,
  }
}

function toExecution(receipt: GovernedExecutionReceipt): Execution {
  const stages: Record<GovernedExecutionReceipt['stage'], Execution['stage']> = {
    proposal: 'Proposal', approved: 'Approved', rejected: 'Rejected', executing: 'Executing',
    verifying_readback: 'Verifying Readback', reconciled: 'Reconciled',
    readback_failed: 'Readback Failed', execution_failed: 'Execution Failed',
  }
  const readback: Partial<Record<GovernedExecutionReceipt['stage'], string>> = {
    reconciled: receipt.evidence === 'development_sample' ? 'Sample readback matched' : 'Independent readback matched',
    readback_failed: 'Readback mismatch · not reconciled',
    execution_failed: 'Execution failed · not reconciled',
    verifying_readback: 'Independent readback pending',
  }
  return {
    id: receipt.id,
    planHash: receipt.planHash,
    provider: receipt.provider,
    stage: stages[receipt.stage],
    match: readback[receipt.stage] ?? 'Independent readback not observed',
    version: receipt.canonicalVersion ?? 'Not reported',
    evidence: receipt.evidence,
    hasProviderReceipt: receipt.providerReceipt != null,
    hasIndependentReadback: receipt.independentReadback != null,
    updatedAt: receipt.updatedAt,
  }
}

export async function fetchProposals(): Promise<Proposal[]> {
  const result = await request<{ plans: GovernedActionPlan[] }>('/api/governed-execution/plans')
  return result.plans.map(toProposal)
}

export async function fetchExecutions(): Promise<Execution[]> {
  const result = await request<{ receipts: GovernedExecutionReceipt[] }>('/api/governed-execution/receipts')
  return result.receipts.map(toExecution)
}

export async function prepareProposal(input: { bindingId: string; operation: 'connector.binding.suspend' | 'account.health.update'; payload: Record<string, unknown>; expectedState: Record<string, unknown>; intent: string }) {
  const result = await request<{ plan: GovernedActionPlan }>('/api/governed-execution/proposals', { method: 'POST', body: JSON.stringify(input) })
  return toProposal(result.plan)
}

export async function approveExecution(planHash: string, auditReason: string) {
  const result = await request<{ receipt: GovernedExecutionReceipt }>(`/api/governed-execution/approvals/${encodeURIComponent(planHash)}`, { method: 'POST', body: JSON.stringify({ auditReason, reviewedPlanHash: planHash }) })
  return toExecution(result.receipt)
}

export async function rejectExecution(planHash: string, auditReason: string) {
  return request(`/api/governed-execution/approvals/${encodeURIComponent(planHash)}/reject`, { method: 'POST', body: JSON.stringify({ auditReason, reviewedPlanHash: planHash }) })
}

export async function verifyExecution(planHash: string) {
  const result = await request<{ receipt: GovernedExecutionReceipt }>(`/api/governed-execution/receipts/${encodeURIComponent(planHash)}/readback`, { method: 'POST', body: '{}' })
  return toExecution(result.receipt)
}
