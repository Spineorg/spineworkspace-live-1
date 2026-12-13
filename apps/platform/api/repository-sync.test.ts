import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonFixtureKnowledgeStore } from '../../../tools/fixtures/knowledge-json-store.mjs'
import type { RepositorySource } from '../../../tools/knowledge/repository-source.mjs'
import { getResumePosition } from '../../../services/knowledge/src/sync/service'
import { createRepositorySyncRoutes } from './routes/repository-sync'
import type { KnowledgeAuthorityResult } from './routes/knowledge-read'

const source = { tenantId: 'synthetic-tenant', workspaceId: 'synthetic-workspace', sourceId: 'repository-documents' }
const authority = { tenantId: source.tenantId, workspaceId: source.workspaceId, userId: 'synthetic-editor', role: 'editor' }
const headSha = 'a'.repeat(40)
const configFingerprint = 'f'.repeat(64)
const commits = ['1'.repeat(40), '2'.repeat(40), headSha]
let directory: string
let store: JsonFixtureKnowledgeStore
let active: boolean
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'repository-route-')); store = new JsonFixtureKnowledgeStore(join(directory, 'state.json')); active = true })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })
const resolveAuthority = async (request: Request): Promise<KnowledgeAuthorityResult> => request.headers.get('authorization') !== 'Bearer fixture-editor'
  ? { ok: false, status: 401, code: 'one_auth_required' }
  : active ? { ok: true, authority } : { ok: false, status: 403, code: 'membership_revoked' }
const snapshot = () => ({
  manifest: { headSha, source, commits, configFingerprint },
  readPage: async ({ fromPosition, pageSize }: { fromPosition: number; pageSize: number }) => ({
    source, sourceFingerprint: configFingerprint, sourceHistory: { headSha, commits },
    fromPosition, throughPosition: Math.min(3, fromPosition + pageSize), complete: true, events: [],
  }),
  reconcile: async () => [],
}) as unknown as RepositorySource
const authorizeActor = async (scope: typeof source, actorId: string) => scope.tenantId === source.tenantId && scope.workspaceId === source.workspaceId && scope.sourceId === source.sourceId && actorId === authority.userId
const registration = (adapter = snapshot()) => ({ source, synchronizerActorIds: [authority.userId], getSnapshot: async () => adapter })
const post = (app: ReturnType<typeof createRepositorySyncRoutes>, body: unknown, suffix = 'sync', token = 'fixture-editor') => app.request(`/api/knowledge/sources/${source.sourceId}/${suffix}`, {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
})

describe('server-owned repository sync routes', () => {
  it('resumes a bounded page from committed storage across route and store restarts', async () => {
    const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration()] })
    const first = await post(app, { headSha, pageSize: 1, maxPages: 1, overlap: 0 })
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ checkpoint: 1, snapshotComplete: false, liveProviderVerified: false })
    const reopened = new JsonFixtureKnowledgeStore(join(directory, 'state.json'))
    const restarted = createRepositorySyncRoutes({ authorizeActor, store: reopened, resolveAuthority, sources: [registration()] })
    expect(await (await post(restarted, { headSha, pageSize: 1, maxPages: 2, overlap: 0 })).json()).toMatchObject({ checkpoint: 3, snapshotComplete: true })
    expect((await getResumePosition(reopened, source, 0)).highWatermark).toBe(3)
  })

  it('requires an explicit ingestion grant in the current tenant and workspace', async () => {
    for (const candidate of [
      { ...authority, tenantId: 'other-tenant' }, { ...authority, workspaceId: 'other-workspace' },
      { ...authority, userId: 'other-user' }, { ...authority, role: 'reader' },
    ]) {
      const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority: async () => ({ ok: true, authority: candidate }), sources: [registration()] })
      expect((await post(app, { headSha })).status).toBe(403)
    }
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('cannot choose repository, source scope, raw content or approval through HTTP arguments', async () => {
    const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration()] })
    for (const extra of [{ tenantId: 'other' }, { repositoryPath: '/tmp/untrusted' }, { text: 'raw provider export' }, { approval: 'approved' }, { paths: ['../secret'] }]) {
      expect((await post(app, { headSha, ...extra })).status).toBe(400)
    }
    expect((await post(app, { headSha }, 'sync', 'untrusted')).status).toBe(401)
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('rechecks authority after source hydration and before committing each page', async () => {
    const adapter = snapshot()
    const read = adapter.readPage
    adapter.readPage = async input => { const page = await read(input); active = false; return page }
    const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration(adapter)] })
    expect((await post(app, { headSha })).status).toBe(403)
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('requires current source grants for sync and reconciliation even with active membership and registration', async () => {
    const adapter = snapshot()
    let hydrated = 0
    const sources = [{ ...registration(adapter), getSnapshot: async () => { hydrated++; return adapter } }]
    const denied = createRepositorySyncRoutes({ store, resolveAuthority, sources, authorizeActor: async () => false })
    for (const operation of ['sync', 'reconcile']) {
      const response = await post(denied, operation === 'sync' ? { headSha } : { headSha, positions: [1] }, operation)
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'repository_sync_forbidden' })
    }
    const unconfigured = createRepositorySyncRoutes({ store, resolveAuthority, sources })
    const response = await post(unconfigured, { headSha })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'knowledge_authority_unconfigured' })
    expect(hydrated).toBe(0)
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('stops before the next page when its current source grant is revoked during hydration', async () => {
    const adapter = snapshot(), read = adapter.readPage
    let granted = true
    adapter.readPage = async input => {
      const page = await read(input)
      if (input.fromPosition === 1) granted = false
      return page
    }
    const app = createRepositorySyncRoutes({ store, resolveAuthority, sources: [registration(adapter)],
      authorizeActor: async (scope, actor) => granted && await authorizeActor(scope, actor) })
    expect((await post(app, { headSha, pageSize: 1, maxPages: 3, overlap: 0 })).status).toBe(403)
    expect(active).toBe(true)
    expect((await getResumePosition(store, source, 0)).highWatermark).toBe(1)
  })

  it('rechecks source grants after reconciliation hydration without changing stored evidence', async () => {
    const adapter = snapshot()
    let granted = true
    const app = createRepositorySyncRoutes({ store, resolveAuthority, sources: [registration(adapter)],
      authorizeActor: async (scope, actor) => granted && await authorizeActor(scope, actor) })
    expect((await post(app, { headSha })).status).toBe(200)
    const before = await store.snapshot()
    adapter.reconcile = async () => { granted = false; return [] }
    const response = await post(app, { headSha, positions: [1] }, 'reconcile')
    expect(response.status).toBe(403)
    expect(active).toBe(true)
    expect(await store.snapshot()).toEqual(before)
  })

  it('keeps current grant resolver failure unavailable and private', async () => {
    const app = createRepositorySyncRoutes({ store, resolveAuthority, sources: [registration()],
      authorizeActor: async () => { throw new Error('private authority backend details') } })
    const response = await post(app, { headSha })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'repository_sync_unavailable' })
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('refuses a changed immutable head or mismatched adapter scope', async () => {
    const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration()] })
    expect((await post(app, { headSha: 'b'.repeat(40) })).status).toBe(409)
    const adapter = snapshot()
    adapter.manifest.source = { ...source, tenantId: 'different' }
    const wrong = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration(adapter)] })
    expect((await post(wrong, { headSha })).status).toBe(503)
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('keeps absent storage or failed source observation unavailable and private', async () => {
    const noStore = createRepositorySyncRoutes({ authorizeActor, resolveAuthority, sources: [registration()] })
    expect((await post(noStore, { headSha })).status).toBe(503)
    const broken = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [{ ...registration(), getSnapshot: async () => { throw new Error('private repository path') } }] })
    const response = await post(broken, { headSha })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'repository_sync_unavailable' })
  })

  it('rejects an adapter page that changes the granted scope or frozen manifest', async () => {
    for (const changes of [{ source: { ...source, tenantId: 'another-tenant' } }, { sourceFingerprint: 'd'.repeat(64) }, { sourceHistory: { headSha, commits: ['b'.repeat(40), headSha] } }]) {
      const adapter = snapshot()
      const read = adapter.readPage
      adapter.readPage = async input => ({ ...await read(input), ...changes })
      const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration(adapter)] })
      const response = await post(app, { headSha })
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ error: 'repository_page_binding_mismatch' })
    }
    expect((await store.snapshot()).checkpoints).toEqual([])
  })

  it('does not advertise a rewound current snapshot after observing a longer history', async () => {
    const app = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration()] })
    expect((await post(app, { headSha })).status).toBe(200)
    const adapter = snapshot()
    adapter.manifest = { ...adapter.manifest, headSha: commits[0], commits: [commits[0]] }
    const stale = createRepositorySyncRoutes({ authorizeActor, store, resolveAuthority, sources: [registration(adapter)] })
    const response = await post(stale, { headSha: commits[0] })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'repository_snapshot_stale' })
    expect((await getResumePosition(store, source, 0)).highWatermark).toBe(3)
  })
})
