import type { GovernedActionPlan, GovernedExecutionReceipt } from './governed-execution'

export type CloudflareConnectionState = 'not_configured' | 'verified' | 'authentication_failed' | 'authorization_required' | 'permission_denied' | 'rate_limited' | 'unavailable'

export type CloudflareResourceKind =
  | 'workers' | 'pages' | 'observability' | 'workers-for-platforms' | 'containers' | 'durable-objects' | 'workflows'
  | 'browser-rendering' | 'vpc' | 'email-service' | 'workers-plans' | 'flagship'
  | 'models' | 'workers-ai' | 'ai-gateway' | 'mcp-portals' | 'vectorize' | 'ai-search' | 'agents'
  | 'r2' | 'hyperdrive' | 'kv' | 'd1' | 'artifacts' | 'analytics-engine'
  | 'basin-catalog' | 'basin-pipelines' | 'k2-streams' | 'secrets-store'
  | 'images' | 'stream-videos' | 'stream-live-inputs' | 'stream-analytics' | 'stream-plans'
  | 'realtime-kit' | 'turn-server' | 'serverless-sfu' | 'moq-relay' | 'queues' | 'zones'

export type CloudflareResource = {
  id: string
  name: string
  state: string
  summary: string
}

export type CloudflareResourceGroup = {
  kind: CloudflareResourceKind
  label: string
  state: 'declared' | 'observed' | 'degraded' | 'unavailable' | 'permission_denied' | 'rate_limited'
  count: number | null
  truncated: boolean
  resources: CloudflareResource[]
  reason?: string
}

export type CloudflareInventory = {
  state: CloudflareConnectionState
  connection: {
    tokenState: CloudflareConnectionState
    accountConfigured: boolean
    controlEnabled: boolean
    observedAt: string | null
    retryAfter: string | null
  }
  groups: CloudflareResourceGroup[]
  planCount: number
  note: string
}

export type CloudflareWorkerAction = {
  operation: 'cloudflare.worker.subdomain.set'
  scriptName: string
  enabled: boolean
}

export type CloudflarePagesAction = {
  operation: 'cloudflare.pages.deployment.retry' | 'cloudflare.pages.deployment.rollback'
  projectName: string
  deploymentId: string
}

export type CloudflareActionInput = CloudflareWorkerAction | CloudflarePagesAction

export type CloudflareActionPlanResult = {
  state: 'approval_required' | 'no_change_required'
  plan?: GovernedActionPlan
  dispatched: false
  readback: 'not_observed'
}

export type CloudflareActionExecutionResult = {
  state: 'reconciled' | 'readback_failed' | 'execution_failed'
  planHash: string
  receipt: GovernedExecutionReceipt
  readback: 'matched' | 'mismatch' | 'not_observed'
}
