import { Hono } from 'hono'
import type { Pool } from 'mysql2/promise'
import { MysqlVersionedKnowledgeStore } from '../../../../packages/database/src/knowledge'
import { MysqlKnowledgeDeliveryQueue } from '../../../../packages/database/src/knowledge-delivery'
import { runKnowledgeDeliveryWake, type DeliveryAuthority, type DeliverySourceRegistration } from '../../../../services/knowledge/src/sync/delivery'
import { sourceKey, type KnowledgeSource } from '../../../../services/knowledge/src/sync/contracts'
import { createKnowledgeReadRoutes, type KnowledgeReadOptions } from '../routes/knowledge-read'
import { createRepositorySyncRoutes } from '../routes/repository-sync'
import { createKnowledgeDeliveryRoutes } from '../routes/knowledge-delivery'

export type KnowledgeRuntimeOptions = {
  pool: Pool
  resolveAuthority: NonNullable<KnowledgeReadOptions['resolveAuthority']>
  authorizeActor: DeliveryAuthority
  sources: DeliverySourceRegistration[]
}

/** Server composition only. Requests and preview flags cannot supply authority,
 * source registration or approval. The caller retains ownership of the pool. */
export function createKnowledgeRuntime(options: KnowledgeRuntimeOptions) {
  if (options.sources.length > 100) throw new Error('knowledge_source_registration_limit')
  const sources = options.sources.map(source => ({ ...source,
    source: Object.freeze({ ...source.source }),
    synchronizerActorIds: [...source.synchronizerActorIds],
    ...(source.github ? { github: { ...source.github } } : {}),
  }))
  if (new Set(sources.map(item => sourceKey(item.source))).size !== sources.length) throw new Error('repository_source_registration_conflict')
  const stores = new Map<string, MysqlVersionedKnowledgeStore>()
  const storeFor = (source: Pick<KnowledgeSource, 'tenantId' | 'workspaceId'>) => {
    const key = JSON.stringify([source.tenantId, source.workspaceId])
    let store = stores.get(key)
    if (!store) {
      store = new MysqlVersionedKnowledgeStore(options.pool, { tenantId: source.tenantId, workspaceId: source.workspaceId })
      stores.set(key, store)
    }
    return store
  }
  const queue = new MysqlKnowledgeDeliveryQueue(options.pool)
  let started = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let wakeAt: number | undefined
  let lastError: 'knowledge_delivery_unavailable' | null = null

  function requestWake(delayMs = 0) {
    if (closed) return
    const at = Date.now() + Math.max(0, Math.min(delayMs, 2_147_483_647))
    wakeAt = Math.min(wakeAt ?? at, at)
    if (!started || running) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = undefined; void wake().catch(() => undefined) }, Math.max(0, wakeAt - Date.now()))
    timer.unref?.()
  }

  async function wake(): Promise<void> {
    if (!started || closed) return
    if (running) return running
    if (timer) { clearTimeout(timer); timer = undefined }
    wakeAt = undefined
    running = (async () => {
      try {
        const result = await runKnowledgeDeliveryWake({ queue, storeFor, sources, authorizeActor: options.authorizeActor, requestWake })
        lastError = null
        const due = await queue.nextWakeAt(sources.map(item => item.source))
        // SKIP LOCKED can leave an overdue job visible while a peer owns its
        // row lock. Back off empty wakes; explicit ingestion wakes stay immediate.
        if (due !== null) requestWake(Math.max(result.claimed === 0 ? 1_000 : 0, due - Date.now()))
      } catch (error) {
        lastError = 'knowledge_delivery_unavailable'
        // Recovery wake only; it never discovers a source or invents a job.
        requestWake(1_000)
        throw error
      } finally {
        running = undefined
        if (wakeAt !== undefined) requestWake(Math.max(0, wakeAt - Date.now()))
      }
    })()
    return running
  }

  const routes = new Hono()
  routes.route('/', createKnowledgeReadRoutes({ resolveAuthority: options.resolveAuthority,
    store: { listLatest: scope => storeFor(scope).listLatest(scope) } }))
  routes.route('/', createRepositorySyncRoutes({ resolveAuthority: options.resolveAuthority, authorizeActor: options.authorizeActor, storeFor, sources }))
  routes.route('/', createKnowledgeDeliveryRoutes({ queue, resolveAuthority: options.resolveAuthority,
    sources, authorizeActor: options.authorizeActor, wake: () => requestWake(0) }))

  return {
    routes, storeFor, queue,
    async start() {
      if (closed) throw new Error('knowledge_runtime_closed')
      if (started) return running
      started = true
      await wake()
    },
    async close() {
      closed = true
      if (timer) clearTimeout(timer)
      timer = undefined
      wakeAt = undefined
      await running?.catch(() => undefined)
    },
    status: () => ({ started, closed, lastError, registeredSources: sources.length }),
  }
}

export type KnowledgeRuntime = ReturnType<typeof createKnowledgeRuntime>
