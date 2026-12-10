export type AgentDefinition = {
  id: string
  name: string
  family: 'coordinator' | 'domain' | 'platform'
  autonomy: 'read' | 'propose' | 'governed-act'
  allowedTools: string[]
  skills: string[]
  modelPreference?: string
}

export const agentRegistry: AgentDefinition[] = [
  { id: 'twin-coordinator', name: 'Twin', family: 'coordinator', autonomy: 'propose', allowedTools: ['context.bundle.read', 'memory.search', 'payment.analyze', 'proposal.create'], skills: ['spine-workspace', 'spine-context', 'payment-analysis'] },
  { id: 'connector-audit', name: 'Connector Audit Agent', family: 'platform', autonomy: 'propose', allowedTools: ['connector.bindings.list', 'connector.readback.inspect', 'proposal.create'], skills: ['spine-workspace', 'spine-ingestion'] },
  { id: 'renewal-context', name: 'Renewal Agent', family: 'domain', autonomy: 'read', allowedTools: ['context.bundle.read', 'memory.search', 'payment.analyze'], skills: ['spine-context', 'spine-customer-success', 'payment-analysis'] },
  { id: 'evidence-review', name: 'Evidence Agent', family: 'platform', autonomy: 'read', allowedTools: ['audit.trace.read', 'evidence.bundle.read', 'billing.reconciliation.read'], skills: ['spine-governance', 'billing-operations'] },
  { id: 'churnshield', name: 'ChurnShield', family: 'domain', autonomy: 'propose', allowedTools: ['context.bundle.read', 'memory.search', 'proposal.create'], skills: ['spine-customer-success'] },
  { id: 'vaultguard', name: 'VaultGuard', family: 'platform', autonomy: 'propose', allowedTools: ['access.policy.read', 'audit.trace.read', 'proposal.create'], skills: ['spine-governance'] },
  { id: 'datasentinel', name: 'DataSentinel', family: 'platform', autonomy: 'propose', allowedTools: ['ingestion.trace.read', 'data.quality.read', 'proposal.create'], skills: ['spine-ingestion'] },
  { id: 'architectiq', name: 'ArchitectIQ', family: 'platform', autonomy: 'propose', allowedTools: ['architecture.record.read', 'deployment.plan.read', 'proposal.create'], skills: ['spine-release'] },
  { id: 'templateforge', name: 'TemplateForge', family: 'domain', autonomy: 'propose', allowedTools: ['context.bundle.read', 'artifact.template.read', 'proposal.create'], skills: ['artifact-authoring'] },
  { id: 'successpilot', name: 'SuccessPilot', family: 'domain', autonomy: 'propose', allowedTools: ['context.bundle.read', 'memory.search', 'proposal.create'], skills: ['spine-customer-success'] },
  { id: 'dealdesk', name: 'DealDesk', family: 'domain', autonomy: 'propose', allowedTools: ['context.bundle.read', 'payment.analyze', 'billing.usage.read', 'proposal.create'], skills: ['spine-deal-desk', 'payment-analysis', 'billing-operations'] },
]

export function getAgentDefinition(id: string) {
  const agent = agentRegistry.find(item => item.id === id)
  if (!agent) throw new Error(`Unknown agent: ${id}`)
  return agent
}

export function getAgentSkills(id: string) {
  return [...getAgentDefinition(id).skills]
}
