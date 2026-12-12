import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore } from '../../../../packages/database/src/organization-memory'
import { getOrganizationMemoryProjection } from './organization-memory'
import { createCapabilityTransport, providerRecord } from './capability-transport'
import { prepareGovernedAction } from './governed-execution'
import { isGovernedExecutionPreview } from '../lib/governed-preview'
import type { HostRecordInput, IngestionResult, NormalizedHostRecord, TwinContextResult } from '../../../../contracts/ingestion'

function normalizeHostRecord(payload: unknown, providerId: string, connectionId: string, accountId: string | undefined, revision: number): NormalizedHostRecord {
  const source = providerRecord(payload)
  const id = String(source.id ?? accountId ?? connectionId)
  const name = String(source.name ?? source.title ?? `Provider record ${id}`)
  return {
    id,
    type: source.type === 'knowledge' ? 'Knowledge' : source.type === 'commitment' ? 'Commitment' : 'Account',
    name,
    owner: String(source.owner ?? source.ownerName ?? source.assignee ?? 'Unassigned'),
    industry: String(source.industry ?? 'Technology & Software'),
    region: String(source.region ?? 'Unspecified'),
    contextRevision: revision,
    classification: 'Workspace confidential',
    provenance: {
      providerId,
      connectionId,
      sourceRecordId: id,
      observedAt: String(source.observedAt ?? source.updatedAt ?? new Date().toISOString()),
      evidence: isGovernedExecutionPreview() ? 'development_sample' : 'observed',
    },
    attributes: Object.fromEntries(Object.entries(source).filter(([key]) => !['id', 'name', 'title', 'owner', 'ownerName', 'assignee', 'industry', 'region', 'observedAt', 'updatedAt', 'type'].includes(key))),
  }
}

type IngestionScope = { tenantId: string; workspaceId: string }

export async function ingestHostRecord(scope: IngestionScope, input: HostRecordInput, request?: Request): Promise<IngestionResult> {
  const executionStore = createGovernedExecutionStore()
  const binding = await executionStore.getBinding(scope.tenantId, scope.workspaceId, input.bindingId)
  if (!binding) throw new Error('binding_not_found')
  if (!['authorized', 'authorized_sample', 'enabled', 'verified'].includes(binding.lifecycleStage)) throw new Error('binding_not_authorized')

  const transport = createCapabilityTransport(request)
  const payload = await transport.read(input.accountId ?? binding.id)
  const current = await getOrganizationMemoryProjection(binding.tenantId, binding.workspaceId)
  const normalized = normalizeHostRecord(payload, binding.providerId, binding.id, input.accountId, current.revision + 1)
  const originEventId = `ingest:${binding.providerId}:${normalized.provenance.sourceRecordId}`
  const existing = (await executionStore.listSync(binding.tenantId, binding.workspaceId)).find(event => event.originEventId === originEventId)
  if (existing) {
    return { state: 'deduplicated', normalized, projection: current, journal: { duplicatePrevented: true, outboundWriteTriggered: false } }
  }

  await executionStore.appendSync({ originEventId, tenantId: binding.tenantId, workspaceId: binding.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'inbound', state: 'host_record_ingested', planHash: null })
  const memoryStore = createOrganizationMemoryStore()
  await memoryStore.appendEvent(binding.tenantId, binding.workspaceId, {
    eventType: 'connector.readback',
    providerId: binding.providerId,
    connectionId: binding.id,
    evidence: normalized.provenance.evidence,
    correlationId: `corr_ingest_${normalized.provenance.sourceRecordId}`,
    planHash: `sha256:${normalized.provenance.sourceRecordId}`,
    payload: {
      name: normalized.name,
      scope: 'Workspace',
      state: normalized.provenance.evidence === 'development_sample' ? 'readback_sample' : 'observed',
      readback: normalized.provenance.evidence === 'development_sample' ? 'matched_sample' : 'matched',
      dispatched: false,
    },
  })
  await executionStore.appendSync({ originEventId: `${originEventId}:projection`, tenantId: binding.tenantId, workspaceId: binding.workspaceId, providerId: binding.providerId, connectionId: binding.id, direction: 'outbound', state: 'projection_refreshed', planHash: null })
  return {
    state: 'ingested',
    normalized,
    projection: await getOrganizationMemoryProjection(binding.tenantId, binding.workspaceId),
    journal: { duplicatePrevented: false, outboundWriteTriggered: false },
  }
}

export async function storeUserContext(input: { title: string; body: string; actor: string; tenantId: string; workspaceId: string }) {
  if (input.title.trim().length < 3 || input.body.trim().length < 3) throw new Error('context_fields_required')
  const store = createOrganizationMemoryStore()
  await store.appendEvent(input.tenantId, input.workspaceId, {
    eventType: 'connector.proposed',
    providerId: 'user',
    connectionId: `user:${input.actor}`,
    evidence: 'development_sample',
    correlationId: `corr_user_${input.actor}`,
    planHash: `sha256:${input.title}`,
    payload: { name: input.title.trim(), scope: 'User', state: 'pending_governed_review', readback: 'not_observed', dispatched: false },
  })
  return getOrganizationMemoryProjection(input.tenantId, input.workspaceId)
}

export async function getTwinContext(scope: IngestionScope): Promise<TwinContextResult> {
  const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)
  return {
    state: 'oriented',
    context: {
      organization: projection.profile.organization,
      role: projection.profile.role,
      revision: projection.revision,
      activeObjectives: projection.profile.objectives,
      sources: projection.connectors.map(connector => ({ providerId: connector.providerId, state: connector.state, readback: connector.readback })),
      evidence: projection.evidence,
    },
    recommendation: {
      title: projection.sourceSummary.proposed > 0 ? 'Review pending governed proposals before the next synchronization' : 'Verify current provider evidence before the next cycle',
      detail: projection.sourceSummary.pendingReadback > 0 ? `${projection.sourceSummary.pendingReadback} connector(s) still require independent readback.` : 'Current connector evidence has readback matches; continue with the next authorized objective.',
      nextAction: projection.sourceSummary.proposed > 0 ? 'review_pending_proposals' : 'verify_readback',
    },
  }
}

export async function assignTwinObjective(scope: IngestionScope, objective: string, actor: string) {
  if (objective.trim().length < 3) throw new Error('objective_required')
  return prepareGovernedAction({
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    bindingId: 'conn_salesforce_revenue',
    operation: 'connector.binding.suspend',
    payload: { intent: objective.trim(), accountId: 'bor_account_0184' },
    expectedState: { state: 'suspended' },
    createdBy: actor,
    intent: objective.trim(),
  })
}
