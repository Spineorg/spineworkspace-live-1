import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'
import { modelRoutes, providerForModel, providers, providerState, type ProviderDefinition } from './catalog'

export function selectModelRoute(profile: RuntimeProfile, preferredModel?: string) {
  const declaration = modelRoutes[profile]
  const candidates = [preferredModel || declaration.primary, declaration.fallback]
  const evaluated = candidates.map(modelId => {
    const provider = providerForModel(modelId)
    return provider ? { modelId, provider, state: providerState(provider) } : { modelId, provider: null, state: null }
  })
  const selected = evaluated.find(item => item.provider && item.state?.credentialConfigured && item.state?.endpointConfigured)
  if (!selected || !selected.provider) {
    return {
      state: 'not_configured',
      profile,
      taskClass: declaration.taskClass,
      selectedModel: null,
      fallbackModel: null,
      reason: 'no_runnable_admitted_provider',
      candidates: evaluated,
      budgetMicros: declaration.budgetMicros,
    }
  }
  return {
    state: 'declared_route',
    profile,
    taskClass: declaration.taskClass,
    selectedModel: selected.modelId,
    provider: selected.provider.id,
    fallbackModel: candidates.find(modelId => modelId !== selected.modelId) || null,
    candidates: evaluated,
    budgetMicros: declaration.budgetMicros,
    maxTokens: declaration.maxTokens,
    temperature: declaration.temperature,
  }
}

export function providerCatalog() {
  return providerForModelList().map(provider => providerState(provider))
}

function providerForModelList(): ProviderDefinition[] {
  return providers
}
