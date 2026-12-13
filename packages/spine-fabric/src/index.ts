import { createHash } from 'node:crypto'
import type { AgenticRun } from '../../../contracts/customer-zero'
import type { FabricArtifactKind, FabricArtifactManifest, FabricEvidencePlane, FabricMemoryLayer, FabricRecord, FabricRelationship, FabricRevision, SpineFabricProjection } from '../../../contracts/spine-fabric'

const contextEntities = new Set(['email', 'meeting', 'conversation', 'document', 'note', 'commitment'])
const memoryEntities = new Set(['objective', 'goal', 'decision', 'insight'])
const organizationEntities = new Set(['objective', 'goal', 'kpi', 'decision'])

function memoryLayer(record: FabricRecord): FabricMemoryLayer {
  if (record.payload.memoryLayer === 'User') return 'User'
  return organizationEntities.has(record.entityType) ? 'Organization' : 'Work'
}

function evidencePlane(record: FabricRecord): FabricEvidencePlane {
  if (contextEntities.has(record.entityType)) return 'B_context'
  if (memoryEntities.has(record.entityType)) return 'C_memory'
  return 'A_structured'
}

function relationships(records: FabricRecord[]): FabricRelationship[] {
  const canonicalIds = new Set(records.map(record => record.canonicalId))
  const edges = new Map<string, FabricRelationship>()
  const add = (fromCanonicalId: string, toCanonicalId: string, type: string) => {
    if (fromCanonicalId === toCanonicalId || !canonicalIds.has(fromCanonicalId) || !canonicalIds.has(toCanonicalId)) return
    const key = `${fromCanonicalId}:${type}:${toCanonicalId}`
    edges.set(key, { fromCanonicalId, toCanonicalId, type, evidence: 'synthetic_fixture' })
  }
  for (const record of records) {
    if (record.accountId) add(record.canonicalId, record.accountId, 'account')
    for (const [key, value] of Object.entries(record.payload)) {
      if (key.endsWith('Id') && typeof value === 'string') add(record.canonicalId, value, key.slice(0, -2))
    }
  }
  return [...edges.values()]
}

function artifactFor(record: FabricRecord, kind: FabricArtifactKind, storageClass: FabricArtifactManifest['storageClass'], mimeType: string, extension: string): FabricArtifactManifest {
  const checksum = createHash('sha256').update(JSON.stringify({ canonicalId: record.canonicalId, kind, mimeType, evidence: 'synthetic_fixture' })).digest('hex')
  return {
    artifactId: `artifact-${record.id}-${kind}`,
    canonicalId: record.canonicalId,
    kind,
    storageClass,
    uri: `fixture://${storageClass}/${record.tenantId}/${record.workspaceId}/${record.canonicalId}-v${record.version}.${extension}`,
    mimeType,
    byteLength: kind === 'json' ? JSON.stringify(record.payload).length : 4096 + record.id.length * 128,
    checksum: `sha256:${checksum}`,
    checksumBasis: 'synthetic_manifest',
    version: record.version,
    evidence: 'synthetic_fixture',
    availability: 'manifest_only',
    readback: 'not_observed',
  }
}

function artifacts(records: FabricRecord[]) {
  const manifests: FabricArtifactManifest[] = []
  for (const [index, record] of records.entries()) {
    manifests.push(artifactFor(record, 'json', 'jsonb', 'application/json', 'json'))
    if (record.entityType === 'document') {
      if (['figma', 'canva'].includes(record.source.providerId)) manifests.push(artifactFor(record, 'image', 'object_storage', 'image/png', 'png'))
      else if (record.source.providerId === 'google-drive' && index % 20 === 0) manifests.push(artifactFor(record, 'media', 'object_storage', 'video/mp4', 'mp4'))
      else if (record.source.providerId === 'google-drive') manifests.push(artifactFor(record, 'file', 'object_storage', 'application/pdf', 'pdf'))
      else manifests.push(artifactFor(record, 'document', 'object_storage', 'text/markdown', 'md'))
    }
    if (record.entityType === 'content') {
      if (['figma', 'canva'].includes(record.source.providerId)) manifests.push(artifactFor(record, 'image', 'object_storage', 'image/png', 'png'))
      else manifests.push(artifactFor(record, 'document', 'object_storage', 'text/plain', 'txt'))
    }
  }
  const byKind: Record<FabricArtifactKind, number> = { document: 0, file: 0, image: 0, media: 0, json: 0 }
  for (const manifest of manifests) byKind[manifest.kind] += 1
  return { total: manifests.length, byKind, manifests }
}

export function buildSpineFabricProjection(input: { tenantId: string; workspaceId: string; records: FabricRecord[]; runs?: AgenticRun[] }): SpineFabricProjection {
  const scoped = input.records.filter(record => record.tenantId === input.tenantId && record.workspaceId === input.workspaceId)
  const edges = relationships(scoped)
  const artifactProjection = artifacts(scoped)
  const runs = (input.runs ?? []).filter(run => run.tenantId === input.tenantId && run.workspaceId === input.workspaceId)
  const sourceIdentities = new Set(scoped.map(record => `${record.source.providerId}:${record.source.connectionId}:${record.source.externalRecordId}`))
  const relationshipTypeCoverage = edges.reduce<Record<string, number>>((counts, edge) => ({ ...counts, [edge.type]: (counts[edge.type] ?? 0) + 1 }), {})
  const exemplars = Object.keys(relationshipTypeCoverage).map(type => edges.find(edge => edge.type === type)).filter((edge): edge is FabricRelationship => Boolean(edge))
  const relationshipSample = [...exemplars, ...edges].filter((edge, index, all) => all.findIndex(item => item.fromCanonicalId === edge.fromCanonicalId && item.toCanonicalId === edge.toCanonicalId && item.type === edge.type) === index).slice(0, 150)
  const layers: FabricMemoryLayer[] = ['User', 'Work', 'Organization']
  const planes: FabricEvidencePlane[] = ['A_structured', 'B_context', 'C_memory']
  return {
    version: 'spine-fabric-context-plane.v1',
    scope: { tenantId: input.tenantId, workspaceId: input.workspaceId },
    state: 'synthetic_context',
    canonicalTruthState: 'not_promoted',
    revision: runs.length + 1,
    canonicalRecordCount: scoped.length,
    identityLinkCount: sourceIdentities.size,
    duplicateRecordCount: scoped.length - sourceIdentities.size,
    relationshipCount: edges.length,
    relationshipTypeCoverage,
    relationships: relationshipSample,
    artifacts: { total: artifactProjection.total, byKind: artifactProjection.byKind, manifests: artifactProjection.manifests.slice(0, 100) },
    storagePlanes: [
      { plane: 'sql', role: 'Tenant, identity, bindings, profiles, governed plans, receipts, and typed operational records', state: 'synthetic_fixture', binaryContentInSql: false },
      { plane: 'jsonb', role: 'Versioned payloads, provenance, evidence, mappings, and provider-specific extensions', state: 'synthetic_fixture', binaryContentInSql: false },
      { plane: 'object_storage', role: 'Documents, files, images, media, exports, and other binary artifacts through authorized references', state: 'manifest_only', binaryContentInSql: false },
      { plane: 'graph', role: 'Canonical identity links and cross-entity relationships', state: 'synthetic_fixture', binaryContentInSql: false },
      { plane: 'revision_log', role: 'Append-only memory, synchronization, and agentic-run revisions', state: 'synthetic_fixture', binaryContentInSql: false },
      { plane: 'projection_index', role: 'Role-authorized Workbench, KPI, search, and Account 360 projections', state: 'synthetic_fixture', binaryContentInSql: false },
    ],
    memoryLayers: layers.map(layer => {
      const count = scoped.filter(record => memoryLayer(record) === layer).length
      return {
        layer,
        recordCount: count,
        state: count ? 'synthetic_fixture' : 'empty_private_boundary',
        sharing: layer === 'User' ? 'private_by_default' : layer === 'Work' ? 'role_governed' : 'explicit_organization_projection',
      }
    }),
    evidencePlanes: planes.map(plane => {
      const count = scoped.filter(record => evidencePlane(record) === plane).length
      return { plane, recordCount: count, state: count ? 'synthetic_fixture' : 'missing', canonicalPromotion: 'not_permitted' }
    }),
    trust: {
      state: 'not_measured',
      liveEvidenceWeight: 0,
      reason: 'Synthetic fixtures validate context mechanics, not source truth, reliability, or production evidence.',
    },
    identityResolution: {
      state: 'fixture_resolved',
      strategy: 'deterministic_canonical_id_and_source_identity_links',
      autoMerge: false,
    },
    adaptiveSchema: {
      state: 'versioned_base_with_proposal_only_extensions',
      canonicalWrite: 'not_permitted',
    },
    drift: {
      state: 'not_observed',
      liveBaseline: false,
      automationAction: 'no_live_automation_running',
    },
    revisions: [
      { revision: 1, eventType: 'fixture.seeded' as const, evidence: 'synthetic_fixture' as const, providerDispatched: false as const },
      ...runs.map((run, index) => ({ revision: index + 2, eventType: 'agentic.run.recorded' as const, evidence: 'synthetic_fixture' as const, providerDispatched: false as const })),
    ].slice(-30),
    storageAdapters: ['organization_memory_events', 'sync_journal_events', 'governed_action_plans', 'governed_execution_receipts', 'knowledge_store_state', 'knowledge_record_versions', 'knowledge_event_receipts', 'knowledge_source_checkpoints', 'knowledge_retry_jobs', 'knowledge_delivery_jobs', 'execution_receipts', 'tenant_connector_bindings', 'jsonb_payloads', 'object_storage_manifests', 'projection_indexes'],
    boundaries: {
      crossWorkspaceMemory: 'denied',
      aiToCanonicalWrite: 'denied',
      privateToSharedPromotion: 'explicit_review_required',
      twinToExecution: 'human_approval_and_independent_readback_required',
      binaryAccess: 'tenant_scoped_authorized_read_required',
      secretsInArtifacts: 'denied',
    },
  }
}


export function buildPersistentSpineFabricProjection(input: {
  tenantId: string
  workspaceId: string
  records: FabricRecord[]
  artifacts: FabricArtifactManifest[]
  relationships: FabricRelationship[]
  revisions: FabricRevision[]
  projectionIndexCount?: number
}): SpineFabricProjection {
  const scoped = input.records.filter(record => record.tenantId === input.tenantId && record.workspaceId === input.workspaceId)
  const canonicalIds = new Set(scoped.map(record => record.canonicalId))
  const manifests = input.artifacts.filter(artifact => canonicalIds.has(artifact.canonicalId))
  const edges = input.relationships.filter(edge => canonicalIds.has(edge.fromCanonicalId) && canonicalIds.has(edge.toCanonicalId))
  const revisions = [...input.revisions].sort((left, right) => left.revision - right.revision).slice(-30)
  const byKind: Record<FabricArtifactKind, number> = { document: 0, file: 0, image: 0, media: 0, json: 0 }
  for (const manifest of manifests) byKind[manifest.kind] += 1
  const sourceIdentities = new Set(scoped.map(record => `${record.source.providerId}:${record.source.connectionId}:${record.source.externalRecordId}`))
  const relationshipTypeCoverage = edges.reduce<Record<string, number>>((counts, edge) => ({ ...counts, [edge.type]: (counts[edge.type] ?? 0) + 1 }), {})
  const layers: FabricMemoryLayer[] = ['User', 'Work', 'Organization']
  const planes: FabricEvidencePlane[] = ['A_structured', 'B_context', 'C_memory']
  const persistentState = (count: number) => count ? 'persistent_read' as const : 'persistent_empty' as const

  return {
    version: 'spine-fabric-context-plane.v1',
    scope: { tenantId: input.tenantId, workspaceId: input.workspaceId },
    state: 'persistent_context',
    canonicalTruthState: 'persisted_scope',
    revision: revisions.at(-1)?.revision ?? 0,
    canonicalRecordCount: scoped.length,
    identityLinkCount: sourceIdentities.size,
    duplicateRecordCount: scoped.length - sourceIdentities.size,
    relationshipCount: edges.length,
    relationshipTypeCoverage,
    relationships: edges.slice(0, 150),
    artifacts: { total: manifests.length, byKind, manifests: manifests.slice(0, 100) },
    storagePlanes: [
      { plane: 'sql', role: 'Scoped canonical identities, typed operational records, metadata, and access controls', state: persistentState(scoped.length), binaryContentInSql: false },
      { plane: 'jsonb', role: 'Versioned payloads, provenance, evidence, mappings, and provider-specific extensions', state: persistentState(scoped.length), binaryContentInSql: false },
      { plane: 'object_storage', role: 'Documents, files, images, media, exports, and other binary artifacts through authorized references', state: manifests.length ? 'manifest_only' : 'persistent_empty', binaryContentInSql: false },
      { plane: 'graph', role: 'Scoped canonical identity links and cross-entity relationships', state: persistentState(edges.length), binaryContentInSql: false },
      { plane: 'revision_log', role: 'Append-only synchronization, memory, and governed revisions', state: persistentState(revisions.length), binaryContentInSql: false },
      { plane: 'projection_index', role: 'Role-authorized Workbench, KPI, search, and Account 360 projections', state: persistentState(input.projectionIndexCount ?? 0), binaryContentInSql: false },
    ],
    memoryLayers: layers.map(layer => {
      const count = scoped.filter(record => memoryLayer(record) === layer).length
      return {
        layer,
        recordCount: count,
        state: count ? 'persistent_read' : 'empty_private_boundary',
        sharing: layer === 'User' ? 'private_by_default' : layer === 'Work' ? 'role_governed' : 'explicit_organization_projection',
      }
    }),
    evidencePlanes: planes.map(plane => {
      const count = scoped.filter(record => evidencePlane(record) === plane).length
      return { plane, recordCount: count, state: count ? 'persistent_read' : 'missing', canonicalPromotion: 'governed_write_required' }
    }),
    trust: {
      state: 'not_measured',
      liveEvidenceWeight: 0,
      reason: 'Persisted declarations and observations remain distinct; this read does not score source reliability or promote evidence.',
    },
    identityResolution: {
      state: 'persisted_links_read',
      strategy: 'deterministic_canonical_id_and_source_identity_links',
      autoMerge: false,
    },
    adaptiveSchema: {
      state: 'versioned_base_with_proposal_only_extensions',
      canonicalWrite: 'not_permitted',
    },
    drift: {
      state: 'not_observed',
      liveBaseline: false,
      automationAction: 'no_live_automation_running',
    },
    revisions,
    storageAdapters: ['fabric_records', 'fabric_artifacts', 'fabric_relationships', 'fabric_revisions', 'fabric_projection_indexes', 's3_compatible_head_readback'],
    boundaries: {
      crossWorkspaceMemory: 'denied',
      aiToCanonicalWrite: 'denied',
      privateToSharedPromotion: 'explicit_review_required',
      twinToExecution: 'human_approval_and_independent_readback_required',
      binaryAccess: 'tenant_scoped_authorized_read_required',
      secretsInArtifacts: 'denied',
    },
  }
}

export * from './auth'
export * from './storage'
