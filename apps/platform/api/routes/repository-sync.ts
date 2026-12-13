import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { SOURCE_REVIEW_ROLES } from '../../../../services/knowledge/src/authority-contract'
import type { KnowledgeSource, VersionedKnowledgeStore } from '../../../../services/knowledge/src/sync/contracts'
import type { DeliveryAuthority } from '../../../../services/knowledge/src/sync/delivery'
import { applySyncPage, getResumePosition, reconcileLateEvents } from '../../../../services/knowledge/src/sync/service'
import type { RepositorySource } from '../../../../tools/knowledge/repository-source.mjs'
import { workbenchCors } from '../lib/workbench-cors'
import { unconfiguredKnowledgeAuthority, type KnowledgeReadOptions } from './knowledge-read'

export type RepositorySourceRegistration = {
  source: KnowledgeSource
  /** Explicit server-owned ingestion grant, separate from knowledge read access. */
  synchronizerActorIds: string[]
  getSnapshot: () => Promise<RepositorySource>
}
export type RepositorySyncOptions = {
  resolveAuthority?: KnowledgeReadOptions['resolveAuthority']
  /** Current source-specific grant; membership and a configured actor list alone are insufficient. */
  authorizeActor?: DeliveryAuthority
  store?: VersionedKnowledgeStore
  storeFor?: (source: KnowledgeSource) => VersionedKnowledgeStore | Promise<VersionedKnowledgeStore>
  sources?: RepositorySourceRegistration[]
}
const headSha = z.string().regex(/^[a-f0-9]{40}$/)
const syncInput = z.strictObject({
  headSha, pageSize: z.number().int().min(1).max(50).default(25),
  overlap: z.number().int().min(0).max(100).default(10),
  maxPages: z.number().int().min(1).max(25).default(5),
})
const reconcileInput = z.strictObject({ headSha, positions: z.array(z.number().int().positive()).min(1).max(50) })

/** Internal first-party ingestion. No raw content, URLs, ACLs or approvals come from HTTP input. */
export function createRepositorySyncRoutes(options: RepositorySyncOptions = {}) {
  const app = new Hono()
  const resolveAuthority = options.resolveAuthority ?? unconfiguredKnowledgeAuthority
  const paths = ['/api/knowledge/sources/:sourceId/sync', '/api/knowledge/sources/:sourceId/reconcile']
  for (const path of paths) {
    app.use(path, workbenchCors)
    app.use(path, bodyLimit({ maxSize: 16 * 1024, onError: c => c.json({ error: 'request_too_large' }, 413) }))
  }
  for (const operation of ['sync', 'reconcile'] as const) app.post(`/api/knowledge/sources/:sourceId/${operation}`, async c => {
    const authorize = async () => {
      const resolved = await resolveAuthority(c.req.raw)
      if (!resolved.ok) return resolved
      const authority = resolved.authority
      const registration = options.sources?.find(item => item.source.sourceId === c.req.param('sourceId') &&
        item.source.tenantId === authority.tenantId && item.source.workspaceId === authority.workspaceId)
      if (!registration || !registration.synchronizerActorIds.includes(authority.userId) ||
        !(SOURCE_REVIEW_ROLES as readonly string[]).includes(authority.role)) {
        return { ok: false as const, status: 403 as const, code: 'repository_sync_forbidden' }
      }
      if (!options.authorizeActor) return { ok: false as const, status: 503 as const, code: 'knowledge_authority_unconfigured' }
      if (!await options.authorizeActor(registration.source, authority.userId)) return { ok: false as const, status: 403 as const, code: 'repository_sync_forbidden' }
      return { ok: true as const, authority, registration }
    }
    try {
      const grant = await authorize()
      if (!grant.ok) return c.json({ error: grant.code }, grant.status)
      const recheck = async () => {
        const current = await authorize()
        return current.ok && current.authority.userId === grant.authority.userId && current.registration === grant.registration
      }
      const store = options.storeFor ? await options.storeFor(grant.registration.source) : options.store
      if (!store) return c.json({ error: 'knowledge_store_unconfigured' }, 503)
      const body: unknown = await c.req.json().catch(() => null)
      const parsed = (operation === 'sync' ? syncInput : reconcileInput).safeParse(body)
      if (!parsed.success) return c.json({ error: 'invalid_params' }, 400)
      const source = await grant.registration.getSnapshot()
      if (source.manifest.headSha !== parsed.data.headSha) return c.json({ error: 'repository_snapshot_changed' }, 409)
      const expectedScope = grant.registration.source
      if (source.manifest.source.tenantId !== expectedScope.tenantId || source.manifest.source.workspaceId !== expectedScope.workspaceId || source.manifest.source.sourceId !== expectedScope.sourceId) {
        return c.json({ error: 'repository_scope_mismatch' }, 503)
      }
      if (!(await recheck())) return c.json({ error: 'repository_sync_forbidden' }, 403)
      const saved = await store.transaction(({ state }) => state.checkpoints.find(item =>
        item.tenantId === expectedScope.tenantId && item.workspaceId === expectedScope.workspaceId && item.sourceId === expectedScope.sourceId))
      // Old pages remain replayable by the retry engine. An interactive sync may
      // not advertise a rewound branch snapshot as its current source state.
      if (saved?.sourceHistory && saved.sourceHistory.commits.length > source.manifest.commits.length) {
        return c.json({ error: 'repository_snapshot_stale' }, 409)
      }
      let counts = { applied: 0, duplicates: 0, stale: 0 }
      let pages = 0
      if (operation === 'sync') {
        const input = syncInput.parse(parsed.data)
        let fromPosition = (await getResumePosition(store, expectedScope, input.overlap)).fromPosition
        do {
          const page = await source.readPage({ fromPosition, pageSize: input.pageSize })
          if (page.source.tenantId !== expectedScope.tenantId || page.source.workspaceId !== expectedScope.workspaceId || page.source.sourceId !== expectedScope.sourceId ||
            page.sourceFingerprint !== source.manifest.configFingerprint || page.sourceHistory?.headSha !== source.manifest.headSha ||
            JSON.stringify(page.sourceHistory?.commits) !== JSON.stringify(source.manifest.commits)) {
            return c.json({ error: 'repository_page_binding_mismatch' }, 503)
          }
          if (!(await recheck())) return c.json({ error: 'repository_sync_forbidden' }, 403)
          const applied = await applySyncPage(store, page)
          for (const key of ['applied', 'duplicates', 'stale'] as const) counts[key] += applied[key]
          pages++
          if (page.throughPosition <= fromPosition) break
          fromPosition = page.throughPosition
        } while (pages < input.maxPages && fromPosition < source.manifest.commits.length)
      } else {
        const input = reconcileInput.parse(parsed.data)
        const events = await source.reconcile({ positions: input.positions })
        if (!(await recheck())) return c.json({ error: 'repository_sync_forbidden' }, 403)
        counts = await reconcileLateEvents(store, expectedScope, events, {
          sourceFingerprint: source.manifest.configFingerprint,
          sourceHistory: { headSha: source.manifest.headSha, commits: source.manifest.commits },
        })
      }
      const checkpoint = await getResumePosition(store, expectedScope, 0)
      return c.json({ state: 'synchronized', evidence: 'local_repository_fixture', sourceId: expectedScope.sourceId,
        headSha: source.manifest.headSha, checkpoint: checkpoint.highWatermark, pages, ...counts,
        snapshotComplete: checkpoint.highWatermark === source.manifest.commits.length,
        historicalCompleteness: 'declared_scope_only', liveProviderVerified: false })
    } catch {
      return c.json({ error: 'repository_sync_unavailable' }, 503)
    }
  })
  return app
}

// No provider, repository, storage or synchronization grant is selected by default.
export const repositorySyncRoutes = createRepositorySyncRoutes()
