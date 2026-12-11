export * from './composio'
export * from './customer-zero'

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
  { id: 'gmail', name: 'Gmail', category: 'Communications', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'google-calendar', name: 'Google Calendar', category: 'Communications', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'linear', name: 'Linear', category: 'Delivery', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'github', name: 'GitHub', category: 'Engineering', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'cloudflare', name: 'Cloudflare', category: 'Infrastructure', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'neon', name: 'Neon', category: 'Data Platform', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'circleci', name: 'CircleCI', category: 'Engineering', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'datadog', name: 'Datadog', category: 'Observability', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'razorpay', name: 'Razorpay', category: 'Finance', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'stripe', name: 'Stripe', category: 'Finance', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'zoho-books', name: 'Zoho Books', category: 'Accounting', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'google-sheets', name: 'Google Sheets', category: 'Operations & BI', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'posthog', name: 'PostHog', category: 'Product Intelligence', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'google-analytics', name: 'Google Analytics', category: 'Marketing Intelligence', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'search-console', name: 'Search Console', category: 'Marketing Intelligence', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'google-ads', name: 'Google Ads', category: 'Campaigns', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'mailchimp', name: 'Mailchimp', category: 'Campaigns', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'figma', name: 'Figma', category: 'Design', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'canva', name: 'Canva', category: 'Design', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
  { id: 'dropbox', name: 'Dropbox', category: 'Knowledge', routes: ['spine-connector'], custody: 'spine-broker', setupMode: 'spine-connector' },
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
