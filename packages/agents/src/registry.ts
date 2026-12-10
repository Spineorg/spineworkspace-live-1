export type AgentDefinition = {
  id: string
  name: string
  family: 'coordinator' | 'domain' | 'platform'
  autonomy: 'read' | 'propose' | 'governed-act'
  allowedTools: string[]
  modelPreference?: string
}

export const agentRegistry: AgentDefinition[] = [
  { id: 'twin-coordinator', name: 'Twin', family: 'coordinator', autonomy: 'propose', allowedTools: ['context.bundle.read', 'memory.search', 'proposal.create'] },
  { id: 'connector-audit', name: 'Connector Audit Agent', family: 'platform', autonomy: 'propose', allowedTools: ['connector.bindings.list', 'connector.readback.inspect', 'proposal.create'] },
  { id: 'renewal-context', name: 'Renewal Agent', family: 'domain', autonomy: 'read', allowedTools: ['context.bundle.read', 'memory.search'] },
  { id: 'evidence-review', name: 'Evidence Agent', family: 'platform', autonomy: 'read', allowedTools: ['audit.trace.read', 'evidence.bundle.read'] },
]

export function getAgentDefinition(id: string) {
  const agent = agentRegistry.find(item => item.id === id)
  if (!agent) throw new Error(`Unknown agent: ${id}`)
  return agent
}
