import type { RuntimeProfile } from '../../contracts/auth'
import type { AgentCapabilityView, ModelProviderView } from '../../contracts/model-delegation'

type ProviderDefinition = {
  id: string
  name: string
  models: string[]
  credentialEnv?: string
  endpointEnv?: string
  deployment: 'hosted' | 'azure' | 'self-hosted'
}

export const providers: ProviderDefinition[] = [
  { id: 'openai', name: 'OpenAI', models: ['gpt-5.2', 'gpt-5.2-mini'], credentialEnv: 'OPENAI_API_KEY', endpointEnv: 'OPENAI_BASE_URL', deployment: 'hosted' },
  { id: 'anthropic', name: 'Anthropic', models: ['claude-3.7-sonnet'], credentialEnv: 'ANTHROPIC_API_KEY', endpointEnv: 'ANTHROPIC_BASE_URL', deployment: 'hosted' },
  { id: 'google', name: 'Google Gemini', models: ['gemini-3-pro'], credentialEnv: 'GOOGLE_API_KEY', endpointEnv: 'GOOGLE_BASE_URL', deployment: 'hosted' },
  { id: 'xai', name: 'xAI Grok', models: ['grok-4'], credentialEnv: 'XAI_API_KEY', endpointEnv: 'XAI_BASE_URL', deployment: 'hosted' },
  { id: 'azure', name: 'Azure AI', models: ['azure-gpt-5.2'], credentialEnv: 'AZURE_API_KEY', endpointEnv: 'AZURE_OPENAI_ENDPOINT', deployment: 'azure' },
  { id: 'huggingface', name: 'HuggingFace', models: ['hf-llama-3.1-70b-instruct'], credentialEnv: 'HUGGINGFACE_API_KEY', endpointEnv: 'HUGGINGFACE_BASE_URL', deployment: 'self-hosted' },
]

const declaration = { taskClass: 'governed_work', primary: 'claude-3.7-sonnet', fallback: 'gpt-5.2', budgetMicros: 250000000, maxTokens: 4096, temperature: 0.2 }

export function providerForModel(modelId: string) {
  return providers.find(provider => provider.models.includes(modelId)) ?? null
}

export function providerState(provider: ProviderDefinition): ModelProviderView {
  const credentialConfigured = Boolean(provider.credentialEnv && process.env[provider.credentialEnv])
  const endpointConfigured = Boolean(provider.endpointEnv && process.env[provider.endpointEnv])
  return {
    provider: provider.id,
    admitted: true,
    credentialConfigured,
    endpointConfigured,
    state: credentialConfigured && endpointConfigured ? 'declared_runnable' : credentialConfigured ? 'endpoint_not_configured' : 'key_not_configured',
    observed: false,
    models: [...provider.models],
  }
}

export function providerCatalog() { return providers.map(providerState) }

export function selectModelRoute(_profile: RuntimeProfile, preferredModel?: string) {
  const candidates = [preferredModel || declaration.primary, declaration.fallback]
  const evaluated = candidates.map(modelId => {
    const provider = providerForModel(modelId)
    return provider ? { modelId, provider, state: providerState(provider) } : { modelId, provider: null, state: null }
  })
  const selected = evaluated.find(item => item.provider && item.state?.credentialConfigured && item.state?.endpointConfigured)
  if (!selected || !selected.provider) return { state: 'not_configured', taskClass: declaration.taskClass, selectedModel: null, fallbackModel: null, reason: 'no_runnable_admitted_provider', candidates: evaluated, budgetMicros: declaration.budgetMicros }
  return { state: 'declared_route', taskClass: declaration.taskClass, selectedModel: selected.modelId, provider: selected.provider.id, fallbackModel: candidates.find(modelId => modelId !== selected.modelId) || null, candidates: evaluated, budgetMicros: declaration.budgetMicros, maxTokens: declaration.maxTokens, temperature: declaration.temperature }
}

export type ModelRequest = { profile: RuntimeProfile; prompt: string; workId: string; contextRevision: number; model?: string }

export async function generateModelResponse(request: ModelRequest) {
  const route = selectModelRoute(request.profile, request.model)
  if (route.state === 'not_configured') return { state: 'unavailable', reason: route.reason, candidates: route.candidates, simulated: false }
  const provider = providerForModel(route.selectedModel!)
  if (!provider?.endpointEnv) return { state: 'unavailable', reason: 'provider_endpoint_not_configured', simulated: false }
  const endpoint = process.env[provider.endpointEnv]
  const credential = provider.credentialEnv ? process.env[provider.credentialEnv] : undefined
  if (!endpoint || !credential) return { state: 'unavailable', reason: 'provider_credential_or_endpoint_missing', simulated: false }

  const response = await fetch(`${endpoint.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${credential}` },
    body: JSON.stringify({
      model: route.selectedModel,
      messages: [
        { role: 'system', content: 'Use only the supplied authorized context. Cite evidence. Do not execute actions.' },
        { role: 'user', content: request.prompt },
      ],
      temperature: route.temperature,
      max_tokens: route.maxTokens,
    }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) return { state: 'unavailable', reason: 'provider_request_failed', status: response.status, simulated: false }
  const payload = await response.json() as { choices?: { message?: { content?: string } }[]; usage?: unknown }
  return {
    state: 'observed',
    provider: provider.id,
    model: route.selectedModel,
    workId: request.workId,
    contextRevision: request.contextRevision,
    output: payload.choices?.[0]?.message?.content ?? null,
    usage: payload.usage ?? null,
    simulated: false,
  }
}

export const agentRegistry: AgentCapabilityView[] = [
  { id: 'twin-coordinator', name: 'Twin', family: 'coordinator', autonomy: 'propose', maxAutonomy: 'governed-act', skills: ['spine-workspace', 'spine-context', 'spine-governance'] },
  { id: 'connector-audit', name: 'Connector audit', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act', skills: ['spine-ingestion', 'spine-governance'] },
  { id: 'renewal-context', name: 'Renewal context', family: 'domain', autonomy: 'read', maxAutonomy: 'read', skills: ['spine-context', 'spine-customer-success'] },
  { id: 'evidence-review', name: 'Evidence review', family: 'platform', autonomy: 'read', maxAutonomy: 'read', skills: ['spine-governance'] },
  { id: 'churnshield', name: 'Churn prediction', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-context', 'spine-customer-success'] },
  { id: 'vaultguard', name: 'Secrets rotation', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act', skills: ['spine-governance'] },
  { id: 'datasentinel', name: 'Data quality monitoring', family: 'platform', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-ingestion', 'spine-governance'] },
  { id: 'architectiq', name: 'Architecture recommendations', family: 'platform', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-workspace', 'spine-release'] },
  { id: 'templateforge', name: 'Content generation', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-context', 'artifact-authoring'] },
  { id: 'successpilot', name: 'Full orchestration', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-context', 'spine-customer-success'] },
  { id: 'dealdesk', name: 'Deal management', family: 'domain', autonomy: 'propose', maxAutonomy: 'propose', skills: ['spine-context', 'spine-deal-desk'] },
  { id: 'marketplace-onboarding', name: 'Marketplace onboarding', family: 'platform', autonomy: 'propose', maxAutonomy: 'governed-act', skills: ['spine-workspace', 'spine-governance'] },
]

export function getAgentDefinition(id: string) {
  const agent = agentRegistry.find(item => item.id === id)
  if (!agent) throw new Error(`Unknown agent: ${id}`)
  return agent
}
