import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'
import { providerForModel } from './catalog'
import { selectModelRoute } from './router'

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

export function evaluateModelRoute(profile: RuntimeProfile, prompt: string) {
  const route = selectModelRoute(profile)
  return {
    state: 'simulated_evaluation',
    profile,
    selectedModel: route.selectedModel,
    output: `Deterministic sample evaluation for: ${prompt.slice(0, 120)}`,
    grounding: 0.984,
    policyCompliance: 1,
    latencyMs: null,
    costMicros: null,
    simulated: true,
  }
}
