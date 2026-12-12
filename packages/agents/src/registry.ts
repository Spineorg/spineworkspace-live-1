import publicToolContract from '../../../services/mcp-connector/contracts/public-tools.json'

export type AgentAutonomy = 'read' | 'propose' | 'governed-act'
export type AgentGovernedOperation = 'connector.binding.suspend' | 'connector.binding.activate' | 'account.health.update' | 'marketplace.connection.publish'

export type AgentDefinition = {
  id: string
  name: string
  family: 'coordinator' | 'domain' | 'platform'
  autonomy: AgentAutonomy
  maxAutonomy: AgentAutonomy
  allowedTools: string[]
  routes: string[]
  operations: AgentGovernedOperation[]
  skills: string[]
  modelPreference?: string
}

export const publicToolNames = publicToolContract.map(tool => tool.name)
if (publicToolNames.length !== 29 || new Set(publicToolNames).size !== 29) {
  throw new Error('Agent registry requires the ratified 29-tool public MCP contract')
}

export const agentRegistry: AgentDefinition[] = [
  {
    id: 'twin-coordinator', name: 'Twin', family: 'coordinator', autonomy: 'propose', maxAutonomy: 'governed-act',
    allowedTools: ['get_my_continuity', 'get_active_context', 'get_my_focus', 'get_context', 'get_related', 'get_permitted_memory', 'get_relevant_knowledge', 'ask_twin', 'assign_twin', 'get_prepared_work', 'get_available_actions', 'prepare_action', 'get_action_plan', 'store_in_spine', 'get_goals', 'get_kpis', 'get_work', 'get_business_context', 'get_context_continuity'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context', '/api/ingestion/store', '/api/ingestion/assign', '/api/governed-execution/proposals'],
    operations: ['account.health.update'], skills: ['spine-workspace', 'spine-context', 'spine-governance', 'payment-analysis', 'capability-proof'],
  },
  {
    id: 'connector-audit', name: 'Connector Audit Agent', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act',
    allowedTools: ['get_context', 'get_entity_detail', 'get_evidence', 'get_action_plan', 'get_change_impact', 'get_impact_summary', 'prepare_action'],
    routes: ['/api/governed-execution/bindings', '/api/governed-execution/plans', '/api/governed-execution/receipts', '/api/ingestion/sync'],
    operations: ['connector.binding.suspend'], skills: ['spine-workspace', 'spine-ingestion', 'spine-governance', 'capability-proof', 'connector-onboard', 'spineworkspace-runtime-migration'],
  },
  {
    id: 'renewal-context', name: 'Renewal Agent', family: 'domain', autonomy: 'read', maxAutonomy: 'read',
    allowedTools: ['get_context', 'get_related', 'get_history', 'get_commitments', 'get_decisions', 'get_permitted_memory', 'get_relevant_knowledge', 'get_goals', 'get_kpis', 'get_work', 'get_business_context'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context'],
    operations: [], skills: ['spine-context', 'spine-customer-success', 'payment-analysis'],
  },
  {
    id: 'evidence-review', name: 'Evidence Agent', family: 'platform', autonomy: 'read', maxAutonomy: 'read',
    allowedTools: ['get_history', 'get_decisions', 'get_evidence', 'get_action_plan', 'get_change_impact', 'get_impact_summary'],
    routes: ['/api/governed-execution/plans', '/api/governed-execution/receipts'],
    operations: [], skills: ['spine-governance', 'billing-operations', 'capability-proof', 'spineworkspace-runtime-migration'],
  },
  {
    id: 'churnshield', name: 'ChurnShield', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_context', 'get_related', 'get_commitments', 'get_kpis', 'get_signals', 'get_work', 'get_business_context', 'get_change_impact', 'prepare_action'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context', '/api/governed-execution/proposals'],
    operations: ['account.health.update'], skills: ['spine-context', 'spine-customer-success'],
  },
  {
    id: 'vaultguard', name: 'VaultGuard', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act',
    allowedTools: ['get_entity_detail', 'get_evidence', 'get_action_plan', 'get_available_actions', 'prepare_action'],
    routes: ['/api/governed-execution/bindings', '/api/governed-execution/plans', '/api/governed-execution/receipts'],
    operations: ['connector.binding.suspend'], skills: ['spine-workspace', 'spine-governance'],
  },
  {
    id: 'datasentinel', name: 'DataSentinel', family: 'platform', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_entity_detail', 'get_evidence', 'get_changes', 'get_change_impact', 'get_impact_summary', 'prepare_action'],
    routes: ['/api/ingestion/sync', '/api/governed-execution/receipts'],
    operations: ['connector.binding.suspend'], skills: ['spine-ingestion', 'spine-governance'],
  },
  {
    id: 'architectiq', name: 'ArchitectIQ', family: 'platform', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_business_context', 'get_evidence', 'get_change_impact', 'get_impact_summary', 'prepare_action'],
    routes: ['/health', '/health/ready'],
    operations: [], skills: ['spine-workspace', 'spine-release', 'spineworkspace-runtime-migration'],
  },
  {
    id: 'templateforge', name: 'TemplateForge', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_context', 'get_permitted_memory', 'get_relevant_knowledge', 'get_prepared_work', 'store_in_spine'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context', '/api/ingestion/store'],
    operations: [], skills: ['spine-context', 'artifact-authoring'],
  },
  {
    id: 'successpilot', name: 'SuccessPilot', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_context', 'get_related', 'get_goals', 'get_kpis', 'get_signals', 'get_work', 'get_business_context', 'prepare_action'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context', '/api/governed-execution/proposals'],
    operations: ['account.health.update'], skills: ['spine-context', 'spine-customer-success', 'spine-governance'],
  },
  {
    id: 'dealdesk', name: 'DealDesk', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose',
    allowedTools: ['get_context', 'get_related', 'get_decisions', 'get_kpis', 'get_business_context', 'store_in_spine'],
    routes: ['/api/organization-memory/projection', '/api/ingestion/context', '/api/ingestion/store'],
    operations: [], skills: ['spine-context', 'spine-deal-desk', 'payment-analysis', 'billing-operations'],
  },
  {
    id: 'marketplace-onboarding', name: 'Marketplace Onboarding Agent', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act',
    allowedTools: ['get_business_context', 'get_entity_detail', 'get_evidence', 'get_available_actions', 'get_action_plan', 'prepare_action'],
    routes: ['/api/marketplace-onboarding/listings', '/api/marketplace-onboarding/publications', '/api/marketplace-onboarding/activations', '/api/marketplace-onboarding/workspace-access', '/api/governed-execution/bindings'],
    operations: ['marketplace.connection.publish', 'connector.binding.activate'], skills: ['spine-workspace', 'spine-governance', 'connector-onboard'],
  },
]

export function getAgentDefinition(id: string) {
  const agent = agentRegistry.find(item => item.id === id)
  if (!agent) throw new Error(`Unknown agent: ${id}`)
  return agent
}

export function getAgentSkills(id: string) {
  return [...getAgentDefinition(id).skills]
}

export function getAgentTools(id: string) {
  return [...getAgentDefinition(id).allowedTools]
}
