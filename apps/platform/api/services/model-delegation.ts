import { randomUUID } from 'node:crypto'
import { generateModelResponse, providerCatalog, selectModelRoute } from '@spineworkspace/models.dev'
import { agentRegistry, getAgentDefinition } from '@spineworkspace/agents'
import { createModelDelegationStore } from '../../../../packages/database/src/model-delegation'
import { resolveOneAuthPrincipal } from './one-auth'
import type { RuntimeProfile } from '../../contracts/platform'
import type { ModelDelegationCatalog, ModelDelegationInput, ModelDelegationRecord, ModelDelegationResult } from '../../../../contracts/model-delegation'

const publicAgentNames: Record<string, string> = {
  'twin-coordinator': 'Twin',
  'connector-audit': 'Connector audit',
  'renewal-context': 'Renewal context',
  'evidence-review': 'Evidence review',
  churnshield: 'Churn prediction',
  vaultguard: 'Secrets rotation',
  datasentinel: 'Data quality monitoring',
  architectiq: 'Architecture recommendations',
  templateforge: 'Content generation',
  successpilot: 'Full orchestration',
  dealdesk: 'Deal management',
  'marketplace-onboarding': 'Marketplace onboarding',
}

export function getModelDelegationCatalog(profile: RuntimeProfile): ModelDelegationCatalog {
  const route = selectModelRoute(profile)
  return {
    profile,
    providers: providerCatalog(),
    agents: agentRegistry.map(agent => ({
      id: agent.id,
      name: publicAgentNames[agent.id] ?? agent.name,
      family: agent.family,
      autonomy: agent.autonomy,
      maxAutonomy: agent.maxAutonomy,
      skills: [...agent.skills],
    })),
    route: {
      state: route.state,
      selectedModel: route.selectedModel,
      fallbackModel: route.fallbackModel,
      reason: 'reason' in route ? route.reason : undefined,
    },
    note: 'Provider admission and declared routes are not live inference evidence. A runnable delegation requires both credential and endpoint configuration, plus an authorized tenant/workspace principal.',
  }
}

export async function delegateModelTask(request: Request, input: ModelDelegationInput): Promise<ModelDelegationResult> {
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal?.tenantId || !principal.workspaceId) return { state: 'authentication_required', reason: reason ?? 'one_auth_required' }
  const agent = getAgentDefinition(input.agentId)
  const store = createModelDelegationStore()
  const id = `run_${randomUUID()}`
  const workId = `delegation_${randomUUID()}`
  const contextRevision = input.contextRevision ?? 1
  const route = selectModelRoute(principal.profile, input.preferredModel)
  const timestamp = new Date().toISOString()
  const agentName = publicAgentNames[agent.id] ?? agent.name
  const record: ModelDelegationRecord = {
    id,
    workId,
    agentId: agent.id,
    agentName,
    tenantId: principal.tenantId,
    workspaceId: principal.workspaceId,
    modelRouteId: route.selectedModel ?? input.preferredModel ?? null,
    provider: ('provider' in route ? route.provider : null) ?? null,
    model: route.selectedModel ?? input.preferredModel ?? null,
    contextRevision,
    autonomy: 'read',
    state: 'queued',
    reason: route.state === 'not_configured' ? route.reason ?? null : null,
    output: null,
    usage: null,
    trace: [
      { stage: 'principal_resolved', state: 'verified', detail: { tenantId: principal.tenantId, workspaceId: principal.workspaceId, subjectType: principal.subjectType } },
      { stage: 'route_evaluated', state: route.state, detail: { selectedModel: route.selectedModel, fallbackModel: route.fallbackModel, reason: 'reason' in route ? route.reason : undefined } },
    ],
    simulated: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  await store.put(record)
  await store.put({ ...record, state: 'running', updatedAt: new Date().toISOString() })

  try {
    const response = await generateModelResponse({
      profile: principal.profile,
      prompt: `Agent: ${agentName}\nTask: ${input.prompt}`,
      workId,
      contextRevision,
      model: input.preferredModel,
    })
    const completedAt = new Date().toISOString()
    const completed: ModelDelegationRecord = {
      ...record,
      provider: response.provider ?? record.provider,
      model: response.model ?? record.model,
      state: response.state === 'observed' ? 'completed' : 'unavailable',
      reason: response.reason ?? record.reason,
      output: response.output ?? null,
      usage: response.usage ?? null,
      trace: [...record.trace, { stage: 'provider_response', state: response.state, detail: { reason: response.reason, usage: response.usage ?? null } }],
      updatedAt: completedAt,
    }
    await store.put(completed)
    return { state: completed.state === 'completed' ? 'completed' : 'unavailable', reason: completed.reason ?? undefined, delegation: completed }
  } catch {
    const failedAt = new Date().toISOString()
    const failed: ModelDelegationRecord = {
      ...record,
      state: 'failed',
      reason: 'provider_request_failed',
      trace: [...record.trace, { stage: 'provider_response', state: 'failed', detail: { reason: 'provider_request_failed' } }],
      updatedAt: failedAt,
    }
    await store.put(failed)
    return { state: 'failed', reason: 'provider_request_failed', delegation: failed }
  }
}

export async function getModelDelegation(request: Request, id: string) {
  const { principal } = await resolveOneAuthPrincipal(request)
  if (!principal?.tenantId || !principal.workspaceId) return null
  return createModelDelegationStore().get(principal.tenantId, principal.workspaceId, id)
}

export async function listModelDelegations(request: Request, limit = 30) {
  const { principal } = await resolveOneAuthPrincipal(request)
  if (!principal?.tenantId || !principal.workspaceId) return []
  return createModelDelegationStore().list(principal.tenantId, principal.workspaceId, Math.min(Math.max(limit, 1), 100))
}
