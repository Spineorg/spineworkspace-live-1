import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export type ProviderDefinition = {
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

export const modelRoutes: Record<RuntimeProfile, { taskClass: string; primary: string; fallback: string; budgetMicros: number; maxTokens: number; temperature: number }> = {
  development: { taskClass: 'governed_work', primary: 'claude-3.7-sonnet', fallback: 'gpt-5.2', budgetMicros: 250000000, maxTokens: 4096, temperature: 0.2 },
  customer_zero: { taskClass: 'governed_work', primary: 'claude-3.7-sonnet', fallback: 'gpt-5.2', budgetMicros: 250000000, maxTokens: 4096, temperature: 0.2 },
  external: { taskClass: 'governed_work', primary: 'claude-3.7-sonnet', fallback: 'gpt-5.2', budgetMicros: 250000000, maxTokens: 4096, temperature: 0.2 },
}

export function providerForModel(modelId: string) {
  return providers.find(provider => provider.models.includes(modelId)) || null
}

export function providerState(provider: ProviderDefinition) {
  const credentialConfigured = Boolean(provider.credentialEnv && process.env[provider.credentialEnv])
  const endpointConfigured = Boolean(provider.endpointEnv && process.env[provider.endpointEnv])
  return {
    provider: provider.id,
    admitted: true,
    credentialConfigured,
    endpointConfigured,
    state: credentialConfigured && endpointConfigured ? 'declared_runnable' : credentialConfigured ? 'endpoint_not_configured' : 'key_not_configured',
    observed: false,
    models: provider.models,
  }
}
