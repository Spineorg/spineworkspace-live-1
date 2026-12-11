import { createHash, randomUUID } from 'node:crypto'
import { runAgent } from '@spineworkspace/agents'
import { createCustomerZeroFixtureAdapter } from '@spineworkspace/integrations'
import { buildSpineFabricProjection } from '@spineworkspace/spine-fabric'
import { domainViews, getWorkbenchProjection } from '../../../../contracts/role-domains'
import { createCustomerZeroRecords, expectedCustomerZeroCounts } from '../../../../contracts/customer-zero-fixtures'
import { customerZeroConnectorBlueprint, customerZeroDomainBlueprint, customerZeroOperations, customerZeroProfile, customerZeroSchemaVersion, customerZeroSkills, universalBaseSchema } from '../../../../contracts/customer-zero-blueprint'
import type { AgenticOperationKind, AgenticRun, CanonicalRecord, CustomerZeroActivationProjection, CustomerZeroDatasetSummary, DomainHandover } from '../../../../contracts/customer-zero'

const records = createCustomerZeroRecords()
const runsByScope = new Map<string, AgenticRun[]>()
const scopeKey = (tenantId: string, workspaceId: string) => `${tenantId}:${workspaceId}`
const baseEntities = new Map(universalBaseSchema.flatMap(family => family.entities.map(entity => [entity.id, entity])))
const connectorIds = new Set(customerZeroConnectorBlueprint.map(connector => connector.id))

function validateDataset(input: CanonicalRecord[]): CustomerZeroDatasetSummary {
  const issues: string[] = []
  const ids = new Set<string>()
  const accountIds = new Set(input.filter(record => record.entityType === 'account').map(record => record.canonicalId))
  for (const record of input) {
    if (ids.has(record.id)) issues.push(`duplicate_record:${record.id}`)
    ids.add(record.id)
    if (!baseEntities.has(record.entityType)) issues.push(`unknown_entity:${record.entityType}`)
    if (baseEntities.has(record.entityType) && baseEntities.get(record.entityType)?.classification !== record.classification) issues.push(`classification_mismatch:${record.id}`)
    if (record.source.providerId !== 'spine' && !connectorIds.has(record.source.providerId)) issues.push(`unknown_provider:${record.source.providerId}`)
    if (record.tenantId !== customerZeroProfile.tenantId || record.workspaceId !== customerZeroProfile.workspaceId) issues.push(`scope_mismatch:${record.id}`)
    if (record.accountId && !accountIds.has(record.accountId)) issues.push(`orphan_account:${record.id}:${record.accountId}`)
    if (record.source.evidence !== 'synthetic_fixture' || record.syncState !== 'fixture_normalized') issues.push(`evidence_mismatch:${record.id}`)
  }
  const count = (entityType: string) => input.filter(record => record.entityType === entityType).length
  const counts: Record<string, number> = {
    accounts: count('account'),
    contacts: count('contact'),
    opportunities: count('opportunity'),
    projects: count('project'),
    tasks: count('issue'),
    supportTickets: count('ticket'),
    invoices: count('invoice'),
    communications: count('email') + count('meeting') + count('conversation'),
    documents: count('document'),
    objectives: count('objective'),
    kpis: count('kpi'),
    businessSignals: count('signal'),
  }
  for (const [key, expected] of Object.entries(expectedCustomerZeroCounts)) {
    if (counts[key] !== expected) issues.push(`count_mismatch:${key}:${counts[key]}:${expected}`)
  }
  const acmeRecords = input.filter(record => record.accountId === 'acc-acme')
  const acmeProviders = new Set(acmeRecords.map(record => record.source.providerId))
  for (const provider of ['hubspot', 'linear', 'gmail', 'google-calendar', 'notion', 'razorpay', 'zendesk', 'github']) {
    if (!acmeProviders.has(provider)) issues.push(`acme_provider_missing:${provider}`)
  }
  return {
    valid: issues.length === 0,
    issues,
    counts,
    totalRecords: input.length,
    acme: { accountId: 'acc-acme', name: 'Acme Technologies', records: acmeRecords },
  }
}

export const customerZeroDataset = validateDataset(records)
if (!customerZeroDataset.valid) throw new Error(`Customer Zero fixture validation failed: ${customerZeroDataset.issues.join(',')}`)

function title(record: CanonicalRecord) {
  return String(record.payload.name ?? record.payload.title ?? record.payload.subject ?? record.payload.summary ?? record.payload.accountName ?? record.canonicalId)
}
function detail(record: CanonicalRecord) {
  return String(record.payload.status ?? record.payload.state ?? record.payload.stage ?? record.payload.reviewState ?? record.payload.health ?? record.payload.owner ?? record.entityType)
}
function domainRecords(domainId: string) {
  const domain = customerZeroDomainBlueprint.find(item => item.domainId === domainId)
  if (!domain) return []
  const entities = new Set<string>(domain.entities)
  return records.filter(record => entities.has(record.entityType))
}

function buildDomains(): DomainHandover[] {
  return customerZeroDomainBlueprint.map(domain => {
    const operations = customerZeroOperations.filter(operation => operation.domains.includes(domain.domainId))
    const data = domainRecords(domain.domainId)
    const hasWorkflow = operations.some(operation => operation.kind === 'workflow')
    const hasSync = operations.some(operation => operation.kind === 'sync')
    return {
      domainId: domain.domainId,
      label: domain.label,
      connectors: [...domain.connectors],
      entities: [...domain.entities],
      workflows: operations.filter(operation => operation.kind === 'workflow').map(operation => operation.id),
      syncs: operations.filter(operation => operation.kind === 'sync').map(operation => operation.id),
      automations: operations.filter(operation => operation.kind === 'automation').map(operation => operation.id),
      skillId: `skill-${domain.domainId}`,
      views: domainViews[domain.domainId]?.length ?? 0,
      checks: {
        schema: domain.entities.every(entity => baseEntities.has(entity)) ? 'verified_fixture' : 'not_observed',
        data: data.length > 0 ? 'verified_fixture' : 'not_observed',
        ui: (domainViews[domain.domainId]?.length ?? 0) > 0 ? 'verified_fixture' : 'not_observed',
        twin: customerZeroSkills.some(skill => skill.domainId === domain.domainId) ? 'verified_fixture' : 'not_observed',
        workflow: hasWorkflow ? 'verified_fixture' : 'not_observed',
        sync: hasSync ? 'verified_fixture' : 'not_observed',
        proof: 'not_observed',
      },
    }
  })
}

function buildWorkbench(): CustomerZeroActivationProjection['workbench'] {
  const base = getWorkbenchProjection(customerZeroProfile.role)
  const views = base.views.map(view => {
    const available = domainRecords(view.domainId)
    const viewIndex = domainViews[view.domainId]?.findIndex(item => item.title === view.title) ?? 0
    const selected = Array.from({ length: Math.min(3, available.length) }, (_, index) => available[(viewIndex * 3 + index) % available.length])
    return {
      ...view,
      description: `${view.description} Synthetic Customer Zero fixture projection.`,
      metric: `${available.length} linked fixture records`,
      sample: selected.map(record => [title(record), `${detail(record)} · ${record.source.providerId}`, `${record.canonicalId} · synthetic fixture`] as [string, string, string]),
    }
  })
  return { ...base, views, kpis: customerZeroProfile.objectives }
}

function runsForScope(): AgenticRun[] {
  return runsByScope.get(scopeKey(customerZeroProfile.tenantId, customerZeroProfile.workspaceId)) ?? []
}

export function getCustomerZeroActivationProjection(): CustomerZeroActivationProjection {
  const domains = buildDomains()
  const demoChecksComplete = domains.reduce((total, domain) => total + Object.values(domain.checks).filter(state => state === 'verified_fixture').length, 0)
  return {
    version: 'spine-customer-zero.v1',
    profile: customerZeroProfile,
    baseSchema: {
      version: customerZeroSchemaVersion,
      checksum: `sha256:${createHash('sha256').update(JSON.stringify(universalBaseSchema)).digest('hex')}`,
      families: universalBaseSchema,
      entityCount: baseEntities.size,
      coverage: {
        entitiesWithFixtures: new Set(records.map(record => record.entityType)).size,
        schemaOnlyEntities: [...baseEntities.keys()].filter(entityType => !records.some(record => record.entityType === entityType)),
      },
    },
    connectors: customerZeroConnectorBlueprint.map(connector => ({ ...connector, recordCount: records.filter(record => record.source.providerId === connector.id).length })),
    dataset: customerZeroDataset,
    fabric: buildSpineFabricProjection({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, records, runs: runsForScope() }),
    operations: {
      workflows: customerZeroOperations.filter(operation => operation.kind === 'workflow'),
      syncs: customerZeroOperations.filter(operation => operation.kind === 'sync'),
      automations: customerZeroOperations.filter(operation => operation.kind === 'automation'),
    },
    skills: customerZeroSkills,
    domains,
    workbench: buildWorkbench(),
    runs: [...runsForScope()].reverse().slice(0, 30),
    handover: {
      authorizedDomains: domains.length,
      totalDomains: domains.length,
      demoChecksComplete,
      totalAcceptanceChecks: domains.length * 7,
      demoReady: domains.every(domain => Object.entries(domain.checks).filter(([key]) => key !== 'proof').every(([, state]) => state === 'verified_fixture')),
      productionReady: false,
      providerEvidence: 'not_observed',
      liveOAuth: 'not_observed',
      externalExecution: 'not_observed',
      billingCollection: 'not_observed',
      note: 'Customer Zero is demo-ready against validated synthetic fixtures. No provider OAuth, live tenant authorization, external execution, independent provider readback, payment collection, production deployment, or external-tenant validation is claimed.',
    },
  }
}

function storeRun(run: AgenticRun) {
  const key = scopeKey(run.tenantId, run.workspaceId)
  const current = runsByScope.get(key) ?? []
  current.push(run)
  runsByScope.set(key, current.slice(-100))
}

export function getCustomerZeroRecords(accountId: string, entityType?: string) {
  return records.filter(record => record.accountId === accountId && (!entityType || record.entityType === entityType))
}

export function resetCustomerZeroPreview() {
  runsByScope.clear()
}

export async function runCustomerZeroOperation(kind: AgenticOperationKind, operationId: string) {
  const operation = customerZeroOperations.find(item => item.kind === kind && item.id === operationId)
  if (!operation) throw new Error('agentic_operation_not_found')
  let fixtureRecordCount = 0
  for (const providerId of operation.connectors) {
    const adapter = createCustomerZeroFixtureAdapter(providerId)
    const sourceRecords = await adapter.read({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, entityTypes: operation.entities.filter(entity => adapter.entities.includes(entity)) })
    fixtureRecordCount += sourceRecords.length
  }
  const revision = runsForScope().length + 1
  const agent = runAgent({
    agentId: operation.agentId,
    workId: operation.id,
    profile: 'customer_zero',
    tenantId: customerZeroProfile.tenantId,
    workspaceId: customerZeroProfile.workspaceId,
    contextRevision: revision,
    prompt: `${operation.name}: validate the authorized Customer Zero ${kind} using synthetic fixtures. Do not contact a provider or dispatch an external mutation.`,
    autonomy: operation.autonomy,
    operation: null,
  })
  const proposalRequired = agent.state === 'awaiting_human_approval'
  const run: AgenticRun = {
    id: `czrun_${randomUUID()}`,
    tenantId: customerZeroProfile.tenantId,
    workspaceId: customerZeroProfile.workspaceId,
    kind,
    operationId,
    agentId: operation.agentId,
    planHash: agent.proposal?.planHash ?? `sha256:${createHash('sha256').update(JSON.stringify({ operation, revision, evidence: 'synthetic_fixture' })).digest('hex')}`,
    state: proposalRequired ? 'awaiting_human_approval' : 'fixture_completed',
    evidence: 'synthetic_fixture',
    providerDispatched: false,
    externalWrites: 0,
    readback: proposalRequired ? 'not_observed' : 'fixture_only',
    steps: operation.steps.map((name, index) => ({
      name,
      state: proposalRequired && index === operation.steps.length - 1 ? 'approval_required' : 'completed_fixture',
      detail: proposalRequired && index === operation.steps.length - 1 ? 'Frozen for named human review. No provider dispatch occurred.' : `${index === 0 ? `${fixtureRecordCount} source records read through explicit fixture adapters. ` : ''}Synthetic fixture validation completed; this is not live provider evidence.`,
    })),
    createdAt: new Date().toISOString(),
  }
  storeRun(run)
  return { run, projection: getCustomerZeroActivationProjection() }
}

export function assignCustomerZeroObjective(objective: string) {
  const revision = runsForScope().length + 1
  const agent = runAgent({
    agentId: 'twin-coordinator',
    workId: 'customer-zero-organization-activation',
    profile: 'customer_zero',
    tenantId: customerZeroProfile.tenantId,
    workspaceId: customerZeroProfile.workspaceId,
    contextRevision: revision,
    prompt: objective,
    autonomy: 'propose',
    requestedTools: ['get_business_context', 'get_kpis', 'prepare_action'],
    operation: null,
  })
  const run: AgenticRun = {
    id: `czrun_${randomUUID()}`,
    tenantId: customerZeroProfile.tenantId,
    workspaceId: customerZeroProfile.workspaceId,
    kind: 'objective',
    operationId: 'customer-zero-organization-activation',
    agentId: 'twin-coordinator',
    planHash: agent.proposal?.planHash ?? `sha256:${randomUUID()}`,
    state: 'awaiting_human_approval',
    evidence: 'synthetic_fixture',
    providerDispatched: false,
    externalWrites: 0,
    readback: 'not_observed',
    steps: [
      { name: 'Provision Customer Zero through the declared tenant scope', state: 'completed_fixture', detail: 'Reusable profile and internal fixture entitlement resolved; no production identity bypass created.' },
      { name: 'Validate the Universal Base Schema', state: 'completed_fixture', detail: `${baseEntities.size} canonical entities across ${universalBaseSchema.length} families.` },
      { name: 'Discover connector and domain coverage', state: 'completed_fixture', detail: `${customerZeroConnectorBlueprint.length} connector routes mapped to ${customerZeroDomainBlueprint.length} domains.` },
      { name: 'Validate the connected synthetic ecosystem', state: 'completed_fixture', detail: `${records.length} records validated with provenance and Account 360 relationships.` },
      { name: 'Prepare workflows, syncs, automations, and skills', state: 'completed_fixture', detail: `${customerZeroOperations.length} operations and ${customerZeroSkills.length} domain skills registered in the fixture blueprint.` },
      { name: 'Review live provider authorization and execution', state: 'approval_required', detail: 'Frozen for human review. OAuth, provider execution, independent readback, billing collection, and deployment remain unobserved.' },
    ],
    createdAt: new Date().toISOString(),
  }
  storeRun(run)
  return { run, projection: getCustomerZeroActivationProjection() }
}
