import { isGovernedExecutionPreview } from '../lib/governed-preview'
import type { TenantConnectorBinding } from '../../../../contracts/governed-execution'
import type { WorkbenchSource } from '../../../../contracts/ingestion'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'

export type SourceScope = { tenantId: string; workspaceId: string; actor?: string }


// One definition of local preview for the whole Platform API.
export const isLocalPreview = isGovernedExecutionPreview

// The picker is for scoped MCP reads. No list response is authority for a later operation.
export function eligibleSource(binding: TenantConnectorBinding, scope: SourceScope) {
  if (binding.tenantId !== scope.tenantId || binding.workspaceId !== scope.workspaceId || binding.transport !== 'mcp') return false
  if (binding.subjectType === 'user') {
    if (!scope.actor || binding.subjectId !== scope.actor) return false
  } else if (binding.subjectType !== 'organization' || binding.subjectId !== scope.tenantId) return false
  if (binding.lifecycleStage === 'authorized_sample') return isLocalPreview()
  return ['authorized', 'enabled', 'verified'].includes(binding.lifecycleStage)
}

export async function listWorkbenchSources(scope: SourceScope): Promise<WorkbenchSource[]> {
  const bindings = await createGovernedExecutionStore().listBindings(scope.tenantId, scope.workspaceId)
  return bindings.filter(binding => eligibleSource(binding, scope)).map(binding => ({
    id: binding.id, providerId: binding.providerId,
    owner: binding.subjectType, evidence: isLocalPreview() ? 'development_sample' : 'registered',
    operation: binding.capabilityId === 'connector.binding.suspend' ? binding.capabilityId : null,
  }))
}

export async function requireWorkbenchSource(scope: SourceScope, bindingId: string) {
  const binding = await createGovernedExecutionStore().getBinding(scope.tenantId, scope.workspaceId, bindingId)
  if (!binding) throw new Error('binding_not_found')
  if (!eligibleSource(binding, scope)) throw new Error('binding_not_authorized')
  return binding
}
