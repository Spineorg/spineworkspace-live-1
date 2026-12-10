export * from './composio'

export type ConnectorDefinition = {
  id: string
  name: string
  category: string
  routes: string[]
  custody: 'spine-broker' | 'ai-host' | 'both'
  setupMode: 'managed-oauth' | 'native-mcp' | 'spine-connector'
}

export const lifecycle = ['available', 'installed', 'bound', 'enabled', 'healthy', 'authorized', 'executable'] as const
export type LifecycleStage = typeof lifecycle[number]

export const connectorRegistry: ConnectorDefinition[] = [
  { id: 'salesforce', name: 'Salesforce', category: 'CRM', routes: ['spine-connector', 'managed-oauth'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'hubspot', name: 'HubSpot', category: 'Marketing', routes: ['spine-connector', 'native-mcp'], custody: 'both', setupMode: 'native-mcp' },
  { id: 'slack', name: 'Slack', category: 'Collaboration', routes: ['managed-oauth', 'native-mcp'], custody: 'ai-host', setupMode: 'managed-oauth' },
  { id: 'notion', name: 'Notion', category: 'Knowledge', routes: ['spine-connector', 'managed-oauth'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'google-drive', name: 'Google Drive', category: 'Files', routes: ['managed-oauth'], custody: 'spine-broker', setupMode: 'managed-oauth' },
  { id: 'zendesk', name: 'Zendesk', category: 'Support', routes: ['spine-connector', 'native-mcp'], custody: 'both', setupMode: 'native-mcp' },
]

export function nextLifecycleStage(current: LifecycleStage, evidence: {
  installed?: boolean
  bound?: boolean
  enabled?: boolean
  healthyObserved?: boolean
  authorized?: boolean
  readbackVerified?: boolean
}): { current: LifecycleStage; next: LifecycleStage | null; reason: string | null } {
  const index = lifecycle.indexOf(current)
  const next = lifecycle[index + 1] ?? null
  if (!next) return { current, next: null, reason: null }
  const gates: Record<LifecycleStage, [keyof typeof evidence, string] | null> = {
    available: ['installed', 'Installation evidence required'],
    installed: ['bound', 'Binding evidence required'],
    bound: ['enabled', 'Enablement evidence required'],
    enabled: ['healthyObserved', 'Independent health observation required'],
    healthy: ['authorized', 'Runtime authorization required'],
    authorized: ['readbackVerified', 'Independent readback required'],
    executable: null,
  }
  const gate = gates[current]
  if (gate && !evidence[gate[0]]) return { current, next: current, reason: gate[1] }
  return { current, next, reason: null }
}

export function connectionObservation(providerId: string) {
  const provider = connectorRegistry.find(item => item.id === providerId)
  if (!provider) throw new Error(`Unknown connector: ${providerId}`)
  return {
    provider: provider.id,
    state: 'not_observed',
    observedAt: null,
    health: 'not_observed',
    authorization: 'not_granted',
    execution: 'not_permitted',
    custody: provider.custody,
  }
}
