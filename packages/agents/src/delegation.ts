import { createHash } from 'node:crypto'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'
import {
  agentRegistry,
  getAgentDefinition,
  type AgentAutonomy,
  type AgentGovernedOperation,
} from './registry'
import { runAgent } from './runner'

export const AGENT_DOMAIN_SCOPES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'twin-coordinator': Object.freeze(['coordinator']),
  'renewal-context': Object.freeze(['account-success', 'cs', 'finance']),
  churnshield: Object.freeze(['account-success', 'cs', 'support']),
  successpilot: Object.freeze(['account-success', 'cs', 'support']),
  dealdesk: Object.freeze(['sales', 'finance', 'billing']),
  templateforge: Object.freeze(['knowledge-management', 'operations', 'product']),
  'connector-audit': Object.freeze(['integrations', 'operations', 'engineering']),
  'evidence-review': Object.freeze(['governance', 'compliance', 'finance', 'operations']),
  vaultguard: Object.freeze(['security', 'integrations', 'operations']),
  datasentinel: Object.freeze(['data-quality', 'integrations', 'operations']),
  architectiq: Object.freeze(['engineering', 'architecture', 'operations']),
  'marketplace-onboarding': Object.freeze(['marketplace', 'integrations', 'operations']),
})

export function getAgentDomainScopes(agentId: string): readonly string[] {
  const scopes = AGENT_DOMAIN_SCOPES[agentId]
  if (!scopes) throw new Error(`unknown_agent:${agentId}`)
  return [...scopes]
}

export type DelegationTargetInput = {
  agentId: string
  domain: string
  prompt: string
  autonomy?: AgentAutonomy
  requestedTools?: string[]
  operation?: AgentGovernedOperation | null
}

export type TwinDelegationInput = {
  coordinatorId?: string
  workId: string
  profile: RuntimeProfile
  tenantId: string
  workspaceId: string
  contextRevision: number
  prompt: string
  delegations: readonly DelegationTargetInput[]
}

export type ScopedDelegationRecord = {
  delegationId: string
  coordinatorId: 'twin-coordinator'
  workId: string
  scope: {
    profile: RuntimeProfile
    tenantId: string
    workspaceId: string
    contextRevision: number
  }
  coordinatorRun: ReturnType<typeof runAgent>
  delegatedRuns: Array<{
    agentId: string
    family: 'coordinator' | 'domain' | 'platform'
    domain: string
    allowedDomains: readonly string[]
    run: ReturnType<typeof runAgent>
  }>
  approvalGate: {
    anyApprovalRequired: boolean
    allUnapprovedActsBlocked: boolean
    selfApprovalBlocked: true
  }
  crossTenantIsolated: true
}

export interface DelegationRunStore {
  save(record: ScopedDelegationRecord): void
  getRun(delegationId: string, callerTenantId: string, callerWorkspaceId: string): ScopedDelegationRecord
  listByTenant(callerTenantId: string, callerWorkspaceId: string): ScopedDelegationRecord[]
}

export function createDelegationStore(): DelegationRunStore {
  const records = new Map<string, ScopedDelegationRecord>()
  return {
    save(record) {
      records.set(record.delegationId, record)
    },
    getRun(delegationId, callerTenantId, callerWorkspaceId) {
      const record = records.get(delegationId)
      if (!record) throw new Error(`delegation_not_found:${delegationId}`)
      if (record.scope.tenantId !== callerTenantId) {
        throw new Error('cross_tenant_access_denied')
      }
      if (record.scope.workspaceId !== callerWorkspaceId) {
        throw new Error('cross_workspace_access_denied')
      }
      return record
    },
    listByTenant(callerTenantId, callerWorkspaceId) {
      return [...records.values()].filter(
        record => record.scope.tenantId === callerTenantId && record.scope.workspaceId === callerWorkspaceId,
      )
    },
  }
}

export function delegateFromTwin(
  input: TwinDelegationInput,
  store?: DelegationRunStore,
): ScopedDelegationRecord {
  const coordinatorId = input.coordinatorId ?? 'twin-coordinator'
  if (coordinatorId !== 'twin-coordinator') {
    throw new Error('only_twin_may_coordinate_delegation')
  }
  if (!Array.isArray(input.delegations) || input.delegations.length === 0) {
    throw new Error('at_least_one_delegation_required')
  }

  const coordinatorRun = runAgent({
    agentId: 'twin-coordinator',
    workId: input.workId,
    profile: input.profile,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    contextRevision: input.contextRevision,
    prompt: input.prompt,
    autonomy: 'read',
    requestedTools: ['get_context', 'get_work'],
  })

  const delegatedRuns: ScopedDelegationRecord['delegatedRuns'] = []

  for (const target of input.delegations) {
    if (!agentRegistry.some(item => item.id === target.agentId)) {
      throw new Error(`unknown_agent:${target.agentId}`)
    }
    if (target.agentId === 'twin-coordinator') {
      throw new Error('recursive_coordinator_delegation_denied')
    }
    const def = getAgentDefinition(target.agentId)
    const allowedDomains = getAgentDomainScopes(def.id)
    if (!allowedDomains.includes(target.domain)) {
      throw new Error(`domain_scope_denied:${def.id}:${target.domain}`)
    }

    const run = runAgent({
      agentId: def.id,
      workId: input.workId,
      profile: input.profile,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      contextRevision: input.contextRevision,
      prompt: target.prompt,
      autonomy: target.autonomy,
      requestedTools: target.requestedTools,
      operation: target.operation,
    })

    delegatedRuns.push({
      agentId: def.id,
      family: def.family,
      domain: target.domain,
      allowedDomains,
      run,
    })
  }

  const anyApprovalRequired = delegatedRuns.some(item => item.run.proposal?.approvalRequired === true)
  const allUnapprovedActsBlocked = delegatedRuns.every(
    item => item.run.proposal === null || item.run.proposal.execution === 'not_dispatched',
  )

  const delegationId = `dlg_${createHash('sha256')
    .update(
      JSON.stringify({
        workId: input.workId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        contextRevision: input.contextRevision,
        targets: delegatedRuns.map(item => `${item.agentId}:${item.domain}:${item.run.autonomy}`),
      }),
    )
    .digest('hex')
    .slice(0, 16)}`

  const record: ScopedDelegationRecord = {
    delegationId,
    coordinatorId: 'twin-coordinator',
    workId: input.workId,
    scope: {
      profile: input.profile,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      contextRevision: input.contextRevision,
    },
    coordinatorRun,
    delegatedRuns,
    approvalGate: {
      anyApprovalRequired,
      allUnapprovedActsBlocked,
      selfApprovalBlocked: true,
    },
    crossTenantIsolated: true,
  }

  store?.save(record)
  return record
}
