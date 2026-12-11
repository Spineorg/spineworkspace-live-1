import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPersistentSpineFabricProjection, buildSpineFabricProjection } from '../dist/index.js'
import { customerZeroFixtureRecords } from '../../integrations/dist/index.js'

const customerZeroProfile = { tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero' }

async function fixtureRecords() {
  return customerZeroFixtureRecords()
}

test('Fabric is a multimodal context and evidence plane, not only SQL', async () => {
  const records = await fixtureRecords()
  const projection = buildSpineFabricProjection({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, records })
  assert.equal(projection.state, 'synthetic_context')
  assert.equal(projection.canonicalTruthState, 'not_promoted')
  assert(projection.canonicalRecordCount > 500)
  assert(projection.identityLinkCount > 500)
  assert(projection.relationshipCount > 100)
  assert.equal(projection.duplicateRecordCount, 0)
  assert.deepEqual(projection.storagePlanes.map(plane => plane.plane), ['sql', 'jsonb', 'object_storage', 'graph', 'revision_log', 'projection_index'])
  assert(projection.storagePlanes.every(plane => plane.binaryContentInSql === false))
  for (const kind of ['document', 'file', 'image', 'media', 'json']) assert(projection.artifacts.byKind[kind] > 0, `Missing ${kind} artifacts`)
  assert(projection.artifacts.manifests.every(manifest => manifest.availability === 'manifest_only' && manifest.readback === 'not_observed'))
  for (const type of ['account', 'lead', 'opportunity', 'contract', 'subscription', 'invoice', 'kpi', 'product', 'feature', 'campaign', 'deployment', 'ticket', 'vendor', 'department']) assert(projection.relationshipTypeCoverage[type] > 0, `Missing ${type} relationship`)
  const canonicalIds = new Set(records.map(record => record.canonicalId))
  assert(projection.artifacts.manifests.every(manifest => canonicalIds.has(manifest.canonicalId)))
})

test('Fabric preserves memory, evidence, trust, drift, and execution boundaries', async () => {
  const projection = buildSpineFabricProjection({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, records: await fixtureRecords() })
  const user = projection.memoryLayers.find(layer => layer.layer === 'User')
  assert.equal(user.recordCount, 0)
  assert.equal(user.state, 'empty_private_boundary')
  assert(projection.memoryLayers.find(layer => layer.layer === 'Work').recordCount > 0)
  assert(projection.memoryLayers.find(layer => layer.layer === 'Organization').recordCount > 0)
  assert.equal(projection.evidencePlanes.length, 3)
  assert(projection.evidencePlanes.every(plane => plane.canonicalPromotion === 'not_permitted'))
  assert.equal(projection.trust.state, 'not_measured')
  assert.equal(projection.trust.liveEvidenceWeight, 0)
  assert.equal(projection.drift.state, 'not_observed')
  assert.equal(projection.adaptiveSchema.canonicalWrite, 'not_permitted')
  assert.equal(projection.boundaries.crossWorkspaceMemory, 'denied')
  assert.equal(projection.boundaries.aiToCanonicalWrite, 'denied')
  assert.equal(projection.boundaries.binaryAccess, 'tenant_scoped_authorized_read_required')
})

test('Fabric projection cannot leak records or runs into another tenant scope', async () => {
  const foreignRun = {
    id: 'czrun-foreign', tenantId: 'tenant-other', workspaceId: 'workspace-other',
    kind: 'sync', operationId: 'account-sync', agentId: 'successpilot',
    planHash: `sha256:${'0'.repeat(64)}`, state: 'fixture_completed',
    evidence: 'synthetic_fixture', providerDispatched: false, externalWrites: 0,
    readback: 'fixture_only', steps: [], createdAt: '2026-12-11T09:30:00.000Z',
  }
  const records = await fixtureRecords()
  const projection = buildSpineFabricProjection({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, records, runs: [foreignRun] })
  assert(projection.canonicalRecordCount > 0)
  assert.equal(projection.revision, 1)
  assert.deepEqual(projection.revisions.map(revision => revision.revision), [1])
  const isolated = buildSpineFabricProjection({ tenantId: 'tenant-other', workspaceId: 'workspace-other', records })
  assert.equal(isolated.canonicalRecordCount, 0)
  assert.equal(isolated.artifacts.total, 0)
  assert.equal(isolated.relationshipCount, 0)
})


test('Fabric keeps explicit User memory private until deliberate promotion', async () => {
  const records = await fixtureRecords()
  records[0].payload.memoryLayer = 'User'
  const projection = buildSpineFabricProjection({ tenantId: customerZeroProfile.tenantId, workspaceId: customerZeroProfile.workspaceId, records })
  const user = projection.memoryLayers.find(layer => layer.layer === 'User')
  assert.equal(user.recordCount, 1)
  assert.equal(user.sharing, 'private_by_default')
  assert.equal(projection.boundaries.privateToSharedPromotion, 'explicit_review_required')
  assert.equal(projection.canonicalTruthState, 'not_promoted')
})


test('persistent Fabric reads scoped multimodal records without implying provider availability', async () => {
  const [record, foreign] = await fixtureRecords().then(records => [records[0], { ...records[1], tenantId: 'tenant-other', workspaceId: 'workspace-other' }])
  const persistentRecord = { ...record, source: { ...record.source, evidence: 'persisted_declaration' }, syncState: 'persisted' }
  const projection = buildPersistentSpineFabricProjection({
    ...customerZeroProfile,
    records: [persistentRecord, foreign],
    artifacts: [{
      artifactId: 'artifact-persistent-document', canonicalId: record.canonicalId, kind: 'document', storageClass: 'object_storage',
      uri: 's3://example-bucket/tenant-customer-zero/workspace-customer-zero/document.md', mimeType: 'text/markdown', byteLength: 128,
      checksum: `sha256:${'a'.repeat(64)}`, checksumBasis: 'provider_declared', version: 1,
      evidence: 'persisted_declaration', availability: 'manifest_only', readback: 'not_observed',
    }],
    relationships: [],
    revisions: [{ revision: 7, eventType: 'connector.sync.recorded', evidence: 'source_observed', providerDispatched: false }],
    projectionIndexCount: 2,
  })
  assert.equal(projection.state, 'persistent_context')
  assert.equal(projection.canonicalTruthState, 'persisted_scope')
  assert.equal(projection.canonicalRecordCount, 1)
  assert.equal(projection.revision, 7)
  assert.equal(projection.artifacts.total, 1)
  assert.equal(projection.artifacts.manifests[0].availability, 'manifest_only')
  assert.equal(projection.artifacts.manifests[0].readback, 'not_observed')
  assert.equal(projection.storagePlanes.find(plane => plane.plane === 'object_storage').state, 'manifest_only')
  assert.equal(projection.storagePlanes.find(plane => plane.plane === 'projection_index').state, 'persistent_read')
  assert(projection.evidencePlanes.every(plane => plane.canonicalPromotion === 'governed_write_required'))
  assert.equal(projection.boundaries.aiToCanonicalWrite, 'denied')
})

test('persistent projection excludes foreign relationships and artifact references', async () => {
  const records = await fixtureRecords()
  const record = { ...records[0], source: { ...records[0].source, evidence: 'persisted_declaration' }, syncState: 'persisted' }
  const projection = buildPersistentSpineFabricProjection({
    ...customerZeroProfile,
    records: [record],
    artifacts: [{ artifactId: 'foreign-artifact', canonicalId: 'canonical-foreign', kind: 'file', storageClass: 'object_storage', uri: 's3://example-bucket/foreign', mimeType: 'application/octet-stream', byteLength: 1, checksum: 'sha256:unknown', checksumBasis: 'provider_declared', version: 1, evidence: 'persisted_declaration', availability: 'manifest_only', readback: 'not_observed' }],
    relationships: [{ fromCanonicalId: record.canonicalId, toCanonicalId: 'canonical-foreign', type: 'foreign', evidence: 'persisted_declaration' }],
    revisions: [],
  })
  assert.equal(projection.artifacts.total, 0)
  assert.equal(projection.relationshipCount, 0)
})
