import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'

const originalEnvironment = {
  preview: process.env.CUSTOMER_ZERO_PREVIEW,
  replit: process.env.REPLIT_DEPLOYMENT,
  nodeEnv: process.env.NODE_ENV,
}

process.env.NODE_ENV = 'test'
delete process.env.CUSTOMER_ZERO_PREVIEW
delete process.env.REPLIT_DEPLOYMENT

const { createFabricService, default: app } = await import('../dist/index.js')

function restoreEnvironment(key, value) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

afterEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.CUSTOMER_ZERO_PREVIEW
  delete process.env.REPLIT_DEPLOYMENT
})

after(() => {
  restoreEnvironment('CUSTOMER_ZERO_PREVIEW', originalEnvironment.preview)
  restoreEnvironment('REPLIT_DEPLOYMENT', originalEnvironment.replit)
  restoreEnvironment('NODE_ENV', originalEnvironment.nodeEnv)
})

test('persistent Fabric mode fails closed when One Auth is not configured', async () => {
  const response = await app.request('/api/v1/fabric/projection')
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.equal(body.state, 'authorization_required')
  assert.equal(body.reason, 'one_auth_not_configured')
  assert.equal(body.evidence, undefined)
})

test('production and Replit never expose Customer Zero fixtures through the preview flag', async () => {
  process.env.CUSTOMER_ZERO_PREVIEW = '1'
  process.env.NODE_ENV = 'production'
  const production = await app.request('/api/v1/fabric/projection')
  assert.equal(production.status, 503)
  const productionBody = await production.json()
  assert.equal(productionBody.reason, 'one_auth_not_configured')
  assert.notEqual(productionBody.state, 'synthetic_context')

  process.env.NODE_ENV = 'test'
  process.env.REPLIT_DEPLOYMENT = '1'
  const replit = await app.request('/api/v1/fabric/projection')
  assert.equal(replit.status, 503)
  assert.equal((await replit.json()).reason, 'one_auth_not_configured')
})

test('enabled Fabric projection exposes every multimodal storage plane without promoting truth', async () => {
  process.env.CUSTOMER_ZERO_PREVIEW = '1'
  const response = await app.request('/api/v1/fabric/projection')
  assert.equal(response.status, 200)
  const projection = await response.json()
  assert.equal(projection.state, 'synthetic_context')
  assert.equal(projection.canonicalTruthState, 'not_promoted')
  assert.deepEqual(projection.storagePlanes.map(plane => plane.plane), ['sql', 'jsonb', 'object_storage', 'graph', 'revision_log', 'projection_index'])
  assert(projection.storagePlanes.every(plane => plane.binaryContentInSql === false))
  assert.equal(projection.boundaries.aiToCanonicalWrite, 'denied')
  assert.equal(projection.boundaries.binaryAccess, 'tenant_scoped_authorized_read_required')
})

test('preview records and artifacts stay synthetic and cannot invoke object readback', async () => {
  process.env.CUSTOMER_ZERO_PREVIEW = '1'
  const artifactsResponse = await app.request('/api/v1/fabric/artifacts')
  assert.equal(artifactsResponse.status, 200)
  const artifacts = await artifactsResponse.json()
  assert.equal(artifacts.state, 'synthetic_fixture')
  assert.equal(artifacts.providerReadback, 'not_observed')
  assert(artifacts.manifests.every(manifest => manifest.availability === 'manifest_only' && manifest.readback === 'not_observed' && manifest.uri.startsWith('fixture://')))

  const readback = await app.request(`/api/v1/fabric/artifacts/${encodeURIComponent(artifacts.manifests[0].artifactId)}/readback`)
  assert.equal(readback.status, 409)
  assert.equal((await readback.json()).reason, 'synthetic_artifact_readback_denied')

  const listing = await app.request('/api/v1/records')
  const payload = await listing.json()
  assert.equal(payload.state, 'synthetic_fixture')
  const foreign = await app.request('/api/v1/records?tenantId=tenant-other&workspaceId=workspace-other')
  assert.equal((await foreign.json()).total, 0)
  const missing = await app.request('/api/v1/records/not-a-record')
  assert.equal(missing.status, 404)
})

const scope = { tenantId: 'tenant-live', workspaceId: 'workspace-live' }
const persistentRecord = {
  id: 'record-live', ...scope, schemaVersion: '1.0.0', entityType: 'document', canonicalId: 'canonical-live', accountId: 'account-live',
  source: { providerId: 'google-drive', connectionId: 'connection-live', externalRecordId: 'external-live', evidence: 'persisted_declaration', observedAt: null },
  version: 3, syncState: 'persisted', classification: 'Workspace confidential', payload: { title: 'Persisted document', memoryLayer: 'Work' },
}
const persistentArtifact = {
  artifactId: 'artifact-live', canonicalId: 'canonical-live', kind: 'document', storageClass: 'object_storage',
  uri: 's3://fabric-example/tenant-live/workspace-live/document.md', bucketName: 'fabric-example', objectKey: 'tenant-live/workspace-live/document.md',
  mimeType: 'text/markdown', byteLength: 128, checksum: `sha256:${'a'.repeat(64)}`, checksumBasis: 'provider_declared', version: 3,
  evidence: 'persisted_declaration', availability: 'manifest_only', readback: 'not_observed',
}
const scopeData = {
  records: [persistentRecord], artifacts: [persistentArtifact],
  relationships: [], revisions: [{ revision: 3, eventType: 'connector.sync.recorded', evidence: 'source_observed', providerDispatched: false }],
  projectionIndexCount: 1,
}
const principal = { ...scope, subjectId: 'user-live', subjectType: 'user', scopes: ['fabric.read'] }

function persistentHarness(overrides = {}) {
  const calls = []
  const store = {
    async readScope(receivedScope) { calls.push(['readScope', receivedScope]); return scopeData },
    async getRecord(receivedScope, id) { calls.push(['getRecord', receivedScope, id]); return id === persistentRecord.id ? persistentRecord : null },
    async getArtifact(receivedScope, id) { calls.push(['getArtifact', receivedScope, id]); return id === persistentArtifact.artifactId ? persistentArtifact : null },
    async close() {},
  }
  const authenticate = async () => ({ ok: true, principal, bearer: null })
  const readObject = async artifact => {
    calls.push(['readObject', artifact.artifactId])
    return { availability: 'observed', readback: 'observed', evidence: 'provider_readback', byteLength: 128, contentType: 'text/markdown' }
  }
  return { app: createFabricService({ store, authenticate, readObject, ...overrides }), calls, store, authenticate, readObject }
}

test('persistent projection and record reads use only authenticated tenant and workspace scope', async () => {
  const harness = persistentHarness()
  const projectionResponse = await harness.app.request('/api/v1/fabric/projection')
  assert.equal(projectionResponse.status, 200)
  const projection = await projectionResponse.json()
  assert.equal(projection.state, 'persistent_context')
  assert.equal(projection.canonicalTruthState, 'persisted_scope')
  assert.equal(projection.canonicalRecordCount, 1)
  assert.equal(projection.artifacts.manifests[0].bucketName, undefined)
  assert.equal(projection.artifacts.manifests[0].objectKey, undefined)
  assert.equal(projection.artifacts.manifests[0].availability, 'manifest_only')
  assert.equal(projection.artifacts.manifests[0].readback, 'not_observed')

  const recordResponse = await harness.app.request('/api/v1/records/record-live')
  assert.equal(recordResponse.status, 200)
  assert.equal((await recordResponse.json()).state, 'persistent_read')
  assert(harness.calls.every(call => call[1].tenantId === scope.tenantId && call[1].workspaceId === scope.workspaceId))
})

test('query parameters cannot override token scope and missing fabric.read is denied', async () => {
  const harness = persistentHarness()
  const mismatch = await harness.app.request('/api/v1/records?tenantId=tenant-other&workspaceId=workspace-other')
  assert.equal(mismatch.status, 403)
  assert.equal((await mismatch.json()).reason, 'runtime_scope_mismatch')
  assert.equal(harness.calls.length, 0)

  const denied = persistentHarness({
    authenticate: async () => ({ ok: true, principal: { ...principal, scopes: [] }, bearer: null }),
  })
  const insufficient = await denied.app.request('/api/v1/fabric/projection')
  assert.equal(insufficient.status, 403)
  assert.equal((await insufficient.json()).reason, 'insufficient_scope')
})

test('object HEAD readback is observational and never mutates canonical state', async () => {
  const harness = persistentHarness()
  const response = await harness.app.request('/api/v1/fabric/artifacts/artifact-live/readback')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.state, 'provider_readback_observed')
  assert.equal(body.observation.evidence, 'provider_readback')
  assert.equal(body.canonicalPromotion, 'not_performed')
  assert.equal(body.persistedStateChanged, false)
  assert.equal(body.artifactId, persistentArtifact.artifactId)
  assert(harness.calls.some(call => call[0] === 'readObject'))
  assert(!Object.keys(harness.store).some(key => /write|put|update|promote/i.test(key)))
})


test('object readback rejects keys outside the authenticated workspace prefix', async () => {
  const harness = persistentHarness()
  harness.store.getArtifact = async () => ({ ...persistentArtifact, objectKey: 'tenant-other/workspace-other/private.md' })
  const response = await harness.app.request('/api/v1/fabric/artifacts/artifact-live/readback')
  assert.equal(response.status, 403)
  assert.equal((await response.json()).reason, 'fabric_object_scope_invalid')
  assert(!harness.calls.some(call => call[0] === 'readObject'))
})
