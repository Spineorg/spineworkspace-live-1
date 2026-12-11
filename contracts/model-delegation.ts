import type { RuntimeProfile } from './platform'

export type ModelProviderView = {
  provider: string
  admitted: boolean
  credentialConfigured: boolean
  endpointConfigured: boolean
  state: string
  observed: boolean
  models: string[]
}

export type AgentCapabilityView = {
  id: string
  name: string
  family: 'coordinator' | 'domain' | 'platform'
  autonomy: 'read' | 'propose' | 'governed-act'
  maxAutonomy: 'read' | 'propose' | 'governed-act'
  skills: string[]
}

export type ModelDelegationCatalog = {
  profile: RuntimeProfile
  providers: ModelProviderView[]
  agents: AgentCapabilityView[]
  route: {
    state: string
    selectedModel: string | null
    fallbackModel: string | null
    reason?: string
  }
  note: string
}

export type DelegationTrace = {
  stage: string
  state: string
  detail?: unknown
}

export type ModelDelegationRecord = {
  id: string
  workId: string
  agentId: string
  agentName: string
  tenantId: string
  workspaceId: string
  modelRouteId: string | null
  provider: string | null
  model: string | null
  contextRevision: number
  autonomy: 'read'
  state: 'queued' | 'running' | 'completed' | 'unavailable' | 'failed'
  reason: string | null
  output: string | null
  usage: unknown
  trace: DelegationTrace[]
  simulated: false
  createdAt: string
  updatedAt: string
}

export type ModelDelegationResult = {
  state: 'completed' | 'unavailable' | 'failed' | 'authentication_required'
  reason?: string
  delegation?: ModelDelegationRecord
}

export type ModelDelegationInput = {
  agentId: string
  prompt: string
  contextRevision?: number
  preferredModel?: string
}
