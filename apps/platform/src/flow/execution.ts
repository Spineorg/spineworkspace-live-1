import { getSessionToken } from '../providers/auth'
import { workbenchPlatformUrl } from '../workbench/api-origin'
import type { Connection, Execution, Proposal } from './context'
import type { GovernedActionPlan, GovernedExecutionReceipt, TenantConnectorBinding } from '../../../../contracts/governed-execution'

async function headers(): Promise<Headers> {
  const result = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
  const token = await getSessionToken()
  if (token) result.set('authorization', `Bearer ${token}`)
  return result
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${workbenchPlatformUrl}${path}`, { ...init, headers: await headers(), cache: 'no-store' })
  const payload = await response.json() as T & { reason?: string }
  if (!response.ok) throw new Error(payload.reason || `governed_execution_${response.status}`)
  return payload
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
  }
}

export async function fetchConnections(): Promise<Connection[]> {
  const result = await request<{ bindings: TenantConnectorBinding[] }>('/api/governed-execution/bindings')
  return result.bindings.map(toConnection)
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
    planHash: plan.planHash,
    correlation: plan.correlationId,
    status: plan.state === 'proposal' ? 'Pending' : plan.state === 'approved' || plan.state === 'reconciled' ? 'Approved' : 'Rejected',
    reason: plan.auditReason || '',
    risk: 'High',
    summary: `${plan.operation} through the authorized ${plan.bindingId} connection. Independent provider readback is required before reconciliation.`,
  }
}

function toExecution(receipt: GovernedExecutionReceipt): Execution {
  return {
    id: receipt.id,
    planHash: receipt.planHash,
    provider: receipt.provider,
    stage: receipt.stage === 'reconciled' ? 'Reconciled' : receipt.stage === 'executing' ? 'Executing' : receipt.stage === 'readback_failed' ? 'Readback Failed' : receipt.stage === 'execution_failed' ? 'Execution Failed' : 'Verifying Readback',
    match: receipt.stage === 'reconciled' ? 'Independent provider readback matched' : receipt.stage === 'readback_failed' ? 'Readback mismatch · not reconciled' : 'Independent readback pending',
    version: receipt.canonicalVersion || 'Not incremented',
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
