import {
  authenticateFabric,
  buildPersistentSpineFabricProjection,
  buildSpineFabricProjection,
  createS3Client,
  readbackManifest,
  requireFabricRead,
  resolveStorageConfig,
  validateStorageConfig,
  type FabricAuthResult,
  type FabricReadbackResult,
} from '@spineworkspace/spine-fabric'
import {
  createFabricPersistentStore,
  type FabricPersistentStore,
  type FabricScope,
} from '@spineworkspace/database'
import type { Context } from 'hono'
import type { FabricArtifactManifest } from '../../../contracts/spine-fabric'
import { createCustomerZeroRecords } from '../../../contracts/customer-zero-fixtures'
import { customerZeroProfile } from '../../../contracts/customer-zero-blueprint'
import { createService, startService } from '../../shared/service'

type ScopedArtifact = FabricArtifactManifest & { bucketName?: string | null; objectKey?: string | null }
type Authenticator = (request: Request) => Promise<FabricAuthResult>
type ObjectReader = (artifact: ScopedArtifact, scope: FabricScope) => Promise<FabricReadbackResult>

type FabricDependencies = {
  store?: FabricPersistentStore
  authenticate?: Authenticator
  readObject?: ObjectReader
}

type RequestContext =
  | { mode: 'preview'; scope: FabricScope }
  | { mode: 'persistent'; scope: FabricScope; store: FabricPersistentStore }

const records = createCustomerZeroRecords()
const previewProjection = buildSpineFabricProjection({
  tenantId: customerZeroProfile.tenantId,
  workspaceId: customerZeroProfile.workspaceId,
  records,
})

function previewEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.CUSTOMER_ZERO_PREVIEW === '1' && env.REPLIT_DEPLOYMENT !== '1' && env.NODE_ENV !== 'production'
}

function publicArtifact(artifact: ScopedArtifact): FabricArtifactManifest {
  const { bucketName: _bucketName, objectKey: _objectKey, ...manifest } = artifact
  return manifest
}

function defaultObjectReader(): ObjectReader {
  let client: ReturnType<typeof createS3Client> | undefined
  return async (artifact, scope) => {
    const config = resolveStorageConfig()
    if (!config) throw new Error('fabric_object_storage_required')
    const validation = validateStorageConfig(config)
    if (!validation.valid) throw new Error('fabric_object_storage_invalid')
    if (artifact.bucketName && artifact.bucketName !== config.bucket) throw new Error('fabric_object_scope_invalid')
    client ??= createS3Client(config)
    if (!artifact.objectKey) throw new Error('fabric_object_key_required')
    return readbackManifest(client, { key: artifact.objectKey, bucket: artifact.bucketName ?? config.bucket }, config, artifact.byteLength)
  }
}

function errorResponse(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : ''
  if (reason === 'fabric_persistent_store_required') {
    return c.json({ state: 'configuration_required', reason, evidence: 'not_observed' }, 503)
  }
  console.error('Spine Fabric persistent read failed', { reason: 'persistent_adapter_error' })
  return c.json({ state: 'read_failed', reason: 'fabric_read_failed', evidence: 'not_observed' }, 500)
}

export function createFabricService(dependencies: FabricDependencies = {}) {
  const app = createService({ name: 'spine-fabric', version: '2026-12-11.v3', owner: 'Context Platform', contract: 'spine-fabric-multimodal-context.v1' })
  const authenticate = dependencies.authenticate ?? authenticateFabric
  const readObject = dependencies.readObject ?? defaultObjectReader()
  let defaultStore: Promise<FabricPersistentStore> | undefined

  async function persistentStore() {
    if (dependencies.store) return dependencies.store
    defaultStore ??= createFabricPersistentStore().catch(error => {
      defaultStore = undefined
      throw error
    })
    return defaultStore
  }

  async function requestContext(c: Context): Promise<RequestContext | Response> {
    if (previewEnabled()) {
      return {
        mode: 'preview',
        scope: {
          tenantId: c.req.query('tenantId') || customerZeroProfile.tenantId,
          workspaceId: c.req.query('workspaceId') || customerZeroProfile.workspaceId,
        },
      }
    }

    const auth = await authenticate(c.req.raw)
    if (!auth.ok) return c.json({ state: 'authorization_required', reason: auth.error, message: auth.message, requiredScope: auth.requiredScope }, auth.status)
    const scopeFailure = requireFabricRead(auth.principal)
    if (scopeFailure) return c.json({ state: 'authorization_required', reason: scopeFailure.error, message: scopeFailure.message, requiredScope: scopeFailure.requiredScope }, scopeFailure.status)
    const requestedTenant = c.req.query('tenantId')
    const requestedWorkspace = c.req.query('workspaceId')
    if ((requestedTenant && requestedTenant !== auth.principal.tenantId) || (requestedWorkspace && requestedWorkspace !== auth.principal.workspaceId)) {
      return c.json({ state: 'authorization_required', reason: 'runtime_scope_mismatch' }, 403)
    }
    try {
      return {
        mode: 'persistent',
        scope: { tenantId: auth.principal.tenantId, workspaceId: auth.principal.workspaceId },
        store: await persistentStore(),
      }
    } catch (error) {
      return errorResponse(c, error)
    }
  }

  app.get('/api/v1/fabric/projection', async c => {
    const context = await requestContext(c)
    if (context instanceof Response) return context
    if (context.mode === 'preview') {
      if (context.scope.tenantId !== customerZeroProfile.tenantId || context.scope.workspaceId !== customerZeroProfile.workspaceId) {
        return c.json(buildSpineFabricProjection({ ...context.scope, records }))
      }
      return c.json(previewProjection)
    }
    try {
      const data = await context.store.readScope(context.scope)
      return c.json(buildPersistentSpineFabricProjection({
        ...context.scope,
        records: data.records,
        artifacts: data.artifacts.map(publicArtifact),
        relationships: data.relationships,
        revisions: data.revisions,
        projectionIndexCount: data.projectionIndexCount,
      }))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  app.get('/api/v1/fabric/artifacts', async c => {
    const context = await requestContext(c)
    if (context instanceof Response) return context
    if (context.mode === 'preview') {
      const projection = context.scope.tenantId === customerZeroProfile.tenantId && context.scope.workspaceId === customerZeroProfile.workspaceId
        ? previewProjection
        : buildSpineFabricProjection({ ...context.scope, records })
      return c.json({ state: 'synthetic_fixture', availability: 'manifest_only', total: projection.artifacts.total, byKind: projection.artifacts.byKind, manifests: projection.artifacts.manifests, providerReadback: 'not_observed' })
    }
    try {
      const data = await context.store.readScope(context.scope)
      const manifests = data.artifacts.map(publicArtifact).slice(0, 100)
      return c.json({
        state: 'persistent_read',
        scope: context.scope,
        total: data.artifacts.length,
        manifests,
        readbackSummary: {
          observed: data.artifacts.filter(artifact => artifact.readback === 'observed').length,
          notObserved: data.artifacts.filter(artifact => artifact.readback === 'not_observed').length,
          failedOrMismatched: data.artifacts.filter(artifact => artifact.readback === 'failed' || artifact.readback === 'mismatch').length,
        },
      })
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  app.get('/api/v1/fabric/artifacts/:id/readback', async c => {
    const context = await requestContext(c)
    if (context instanceof Response) return context
    if (context.mode === 'preview') {
      return c.json({ state: 'synthetic_fixture', reason: 'synthetic_artifact_readback_denied', readback: 'not_observed', canonicalPromotion: 'not_performed' }, 409)
    }
    try {
      const artifact = await context.store.getArtifact(context.scope, c.req.param('id'))
      if (!artifact) return c.json({ error: 'artifact_not_found' }, 404)
      if (artifact.storageClass !== 'object_storage') {
        return c.json({ state: 'persistent_read', reason: 'not_an_object_storage_artifact', readback: 'not_observed' }, 409)
      }
      const expectedPrefix = `${context.scope.tenantId}/${context.scope.workspaceId}/`
      if (!artifact.objectKey || !artifact.objectKey.startsWith(expectedPrefix) || artifact.objectKey.split('/').includes('..')) {
        return c.json({ state: 'authorization_required', reason: 'fabric_object_scope_invalid', readback: 'not_observed', canonicalPromotion: 'not_performed' }, 403)
      }
      const observation = await readObject(artifact, context.scope)
      return c.json({
        state: observation.readback === 'observed' ? 'provider_readback_observed' : observation.readback === 'mismatch' ? 'provider_readback_mismatch' : 'provider_readback_not_observed',
        artifactId: artifact.artifactId,
        observation,
        checksumComparison: 'not_performed_unless_checksum_algorithm_matches',
        canonicalPromotion: 'not_performed',
        persistedStateChanged: false,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      if (reason === 'fabric_object_scope_invalid') {
        return c.json({ state: 'authorization_required', reason, readback: 'not_observed', canonicalPromotion: 'not_performed' }, 403)
      }
      if (['fabric_object_storage_required', 'fabric_object_storage_invalid', 'fabric_object_key_required'].includes(reason)) {
        return c.json({ state: 'configuration_required', reason, readback: 'not_observed', canonicalPromotion: 'not_performed' }, 503)
      }
      return errorResponse(c, error)
    }
  })

  app.get('/api/v1/records', async c => {
    const context = await requestContext(c)
    if (context instanceof Response) return context
    if (context.mode === 'preview') {
      const scoped = records.filter(record => record.tenantId === context.scope.tenantId && record.workspaceId === context.scope.workspaceId)
      return c.json({ state: 'synthetic_fixture', total: scoped.length, records: scoped.slice(0, 100) })
    }
    try {
      const data = await context.store.readScope(context.scope)
      return c.json({ state: 'persistent_read', scope: context.scope, total: data.records.length, records: data.records.slice(0, 100) })
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  app.get('/api/v1/records/:id', async c => {
    const context = await requestContext(c)
    if (context instanceof Response) return context
    if (context.mode === 'preview') {
      const record = records.find(item => item.tenantId === context.scope.tenantId && item.workspaceId === context.scope.workspaceId && (item.id === c.req.param('id') || item.canonicalId === c.req.param('id')))
      return record ? c.json({ state: 'synthetic_fixture', record }) : c.json({ error: 'record_not_found' }, 404)
    }
    try {
      const record = await context.store.getRecord(context.scope, c.req.param('id'))
      return record ? c.json({ state: 'persistent_read', scope: context.scope, record }) : c.json({ error: 'record_not_found' }, 404)
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  return app
}

const app = createFabricService()
startService(app, 4105)
export default app
