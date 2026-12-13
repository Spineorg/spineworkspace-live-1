import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonFixtureKnowledgeStore } from '../../../tools/fixtures/knowledge-json-store.mjs'
import { FixtureKnowledgeDeliveryQueue } from '../../../tools/fixtures/knowledge-delivery-queue'
import { prepareKnowledgeDelivery, runKnowledgeDeliveryWake, type DeliverySourceRegistration } from '../../../services/knowledge/src/sync/delivery'
import type { RepositorySource } from '../../../tools/knowledge/repository-source.mjs'
import { createKnowledgeDeliveryRoutes } from './routes/knowledge-delivery'
const source = { tenantId: 'fixture-tenant', workspaceId: 'fixture-workspace', sourceId: 'fixture-git' }
const actorId = 'fixture-editor'
const authority = { tenantId: source.tenantId, workspaceId: source.workspaceId, userId: actorId, role: 'editor' }
const secret = 'synthetic-delivery-hmac-secret-only'
const headSha = 'a'.repeat(40), commits = ['1'.repeat(40), '2'.repeat(40), headSha], fingerprint = 'f'.repeat(64)
let directory: string, queue: FixtureKnowledgeDeliveryQueue, store: JsonFixtureKnowledgeStore, registration: DeliverySourceRegistration, allowed: boolean, clock: number
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'knowledge-delivery-test-'))
  queue = new FixtureKnowledgeDeliveryQueue(); store = new JsonFixtureKnowledgeStore(join(directory, 'knowledge.json')); allowed = true; clock = 1000
  registration = { source, synchronizerActorIds: [actorId], github: { repositoryId: 1, repositoryFullName: 'fixture/delivery', ref: 'refs/heads/main', actorId, secret: async () => secret },
    getSnapshot: async (head = headSha) => {
      if (head !== headSha) throw new Error('repository_snapshot_changed')
      return { manifest: { schemaVersion: 1, manifestId: fingerprint, source, headSha, commits,
          configFingerprint: fingerprint, totalPositions: 3, repository: 'fixture/delivery', refSelector: 'pinned-commit', mode: 'synthetic_local_git',
          allowedPaths: ['note.md'], access: { scope: 'organization', ownerActorId: actorId, allowedActorIds: [] }, category: 'knowledge',
          maxBlobBytes: 100_000, rootCommit: commits[0],
          coverage: { firstParentOnly: true, exactPathsOnly: true, renameIdentityPreserved: false, remoteFetch: false }, gaps: ['Synthetic normalized page fixture only'] },
        readPage: async ({ fromPosition, pageSize = 25 }) => {
          const throughPosition = Math.min(3, fromPosition + pageSize)
          return { source, sourceFingerprint: fingerprint, sourceHistory: { headSha, commits }, fromPosition, throughPosition, complete: true,
            events: Array.from({ length: throughPosition - fromPosition }, (_, index) => {
              const position = fromPosition + index + 1
              return { schemaVersion: 1, eventId: `fixture-event-${position}`, sourcePosition: position, verification: { kind: 'synthetic_fixture', verified: true, fixtureId: 'delivery-source' },
                record: { schemaVersion: 1, ...source, id: 'note', revision: position, category: 'knowledge', approval: 'approved', title: `Revision ${position}`, text: `Synthetic fixture revision ${position}`,
                  access: { scope: 'organization', ownerActorId: actorId, allowedActorIds: [] }, provenance: { sourceUrl: 'https://fixtures.example.test/delivery', sourceRevision: commits[position - 1], link: 'https://fixtures.example.test/delivery/note' }, updatedAt: '2026-12-13T00:00:00.000Z' } }
            }) }
        }, reconcile: async () => [] } as RepositorySource
    } }
})
afterEach(async () => { vi.restoreAllMocks(); await rm(directory, { recursive: true, force: true }) })
const worker = (extra = {}) => ({ queue, storeFor: () => store, sources: [registration], authorizeActor: async () => allowed, now: () => clock, ...extra })
const app = (extra = {}) => createKnowledgeDeliveryRoutes({ queue, sources: [registration], authorizeActor: async () => allowed, now: () => clock,
  resolveAuthority: async request => request.headers.get('authorization') === 'Bearer fixture-editor' ? { ok: true, authority } : { ok: false, status: 401, code: 'one_auth_required' }, ...extra })
const push = (changes = {}) => ({ repository: { id: 1, full_name: 'fixture/delivery' }, ref: 'refs/heads/main', after: headSha, deleted: false, forced: false, ...changes })
const webhook = (application: ReturnType<typeof app>, body = push(), deliveryId = 'delivery-1', signature?: string) => {
  const raw = JSON.stringify(body)
  return application.request(`/api/knowledge/webhooks/${source.tenantId}/${source.workspaceId}/${source.sourceId}/github`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': deliveryId,
    'x-hub-signature-256': signature ?? `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, body: raw })
}
const enqueue = async (deliveryId = 'delivery-1', overrides = {}) => queue.enqueue(await prepareKnowledgeDelivery(registration, actorId, { deliveryId, headSha, ...overrides }), { now: clock })
describe('registered event ingress and bounded worker (synthetic fixture)', () => {
  it('persists a signed event before waking, replays delivery idempotently, and never trusts payload corpus', async () => {
    let wakes = 0
    const application = app({ wake: async () => { wakes++; expect(await queue.get(source, 'delivery-1')).toBeTruthy(); await runKnowledgeDeliveryWake(worker()) } })
    const response = await webhook(application, push({ commits: [{ text: 'untrusted corpus' }] }))
    expect(response.status).toBe(202)
    expect(wakes).toBe(1)
    expect((await queue.get(source, 'delivery-1'))?.status).toBe('completed')
    const snapshot = await store.snapshot()
    expect(snapshot.records).toHaveLength(3); expect(snapshot.receipts).toHaveLength(3)
    expect(snapshot.checkpoints[0].highWatermark).toBe(3)
    expect(JSON.stringify([...queue.jobs.values()])).not.toContain('untrusted corpus')
    expect((await webhook(application)).status).toBe(202)
    expect(queue.jobs.size).toBe(1); expect((await store.snapshot()).receipts).toHaveLength(3)
  })
  it('rejects signatures, wrong repository/ref, deletion, force-push and a changed pinned head before enqueue', async () => {
    const application = app()
    expect((await webhook(application, push(), 'delivery-1', `sha256=${'0'.repeat(64)}`)).status).toBe(401)
    for (const changes of [{ repository: { id: 2, full_name: 'fixture/delivery' } }, { ref: 'refs/heads/other' }]) expect((await webhook(application, push(changes))).status).toBe(403)
    expect((await webhook(application, push({ deleted: true }))).status).toBe(400)
    expect((await webhook(application, push({ forced: true }))).status).toBe(400)
    expect((await webhook(application, push({ after: 'f'.repeat(40) }))).status).toBe(409)
    expect(queue.jobs.size).toBe(0)
  })
  it('checks current actor grants at ingress and after hydration before committing a page', async () => {
    allowed = false; expect((await webhook(app())).status).toBe(403); allowed = true
    await enqueue()
    const original = registration.getSnapshot
    registration.getSnapshot = async head => {
      const snapshot = await original(head), read = snapshot.readPage
      snapshot.readPage = async input => { const page = await read(input); allowed = false; return page }; return snapshot
    }
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ deadLettered: 1 })
    expect((await store.snapshot()).checkpoints).toHaveLength(0)
    expect((await queue.get(source, 'delivery-1'))?.lastErrorCode).toBe('delivery_authority_revoked')
  })
  it('resumes the full registered manifest over bounded wakes without being trapped by overlap', async () => {
    await enqueue('bounded', { pageSize: 1, maxPagesPerWake: 1, overlap: 10 })
    const wakes = vi.fn()
    for (const checkpoint of [1, 2, 3]) {
      await runKnowledgeDeliveryWake(worker({ requestWake: wakes }))
      expect((await queue.get(source, 'bounded'))?.progressPosition).toBe(checkpoint)
      store = new JsonFixtureKnowledgeStore(join(directory, 'knowledge.json'))
    }
    expect((await queue.get(source, 'bounded'))?.status).toBe('completed')
    expect((await store.snapshot()).receipts).toHaveLength(3); expect(wakes).toHaveBeenCalledTimes(2)
  })
  it('replays a committed checkpoint after acknowledgement loss and lease expiry without duplicating versions', async () => {
    await enqueue()
    vi.spyOn(queue, 'progress').mockResolvedValueOnce(false)
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ leaseLost: 1 })
    const committed = await store.snapshot()
    expect(committed.receipts).toHaveLength(3)
    expect((await queue.get(source, 'delivery-1'))?.status).toBe('running')
    clock += 30_001
    store = new JsonFixtureKnowledgeStore(join(directory, 'knowledge.json'))
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ completed: 1 })
    expect((await store.snapshot()).records).toEqual(committed.records)
    expect((await store.snapshot()).receipts).toEqual(committed.receipts)
  })
  it('uses bounded exponential retries and dead letters without retaining private errors', async () => {
    const payload = await prepareKnowledgeDelivery(registration, actorId, { deliveryId: 'failure', headSha })
    await queue.enqueue(payload, { now: clock, maxAttempts: 2 })
    registration.getSnapshot = async () => { throw new Error('private repository path and secret must not persist') }
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ retried: 1 })
    expect((await queue.get(source, 'failure'))?.nextAttemptAt).toBe(clock + 1000)
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ claimed: 0 })
    clock += 1000
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ deadLettered: 1 })
    expect((await queue.get(source, 'failure'))?.lastErrorCode).toBe('delivery_sync_failed')
    expect(JSON.stringify([...queue.jobs.values()])).not.toContain('private repository')
  })
  it('fences expired claims and keeps disjoint registered workers from claiming or scheduling each other', async () => {
    await enqueue('scope-a')
    const otherSource = { ...source, sourceId: 'other-repository' }
    const other: DeliverySourceRegistration = { ...registration, source: otherSource, getSnapshot: async head => {
      const snapshot = await registration.getSnapshot(head), readPage = snapshot.readPage
      snapshot.manifest.source = otherSource
      snapshot.readPage = async input => { const page = await readPage(input); return { ...page, source: otherSource, events: page.events.map(event => ({ ...event, record: { ...event.record, ...otherSource } })) } }
      return snapshot
    } }
    await queue.enqueue(await prepareKnowledgeDelivery(other, actorId, { deliveryId: 'scope-b', headSha }), { now: clock })
    const before = await queue.get(otherSource, 'scope-b')
    expect(await runKnowledgeDeliveryWake(worker())).toMatchObject({ claimed: 1, completed: 1 })
    expect(await queue.get(otherSource, 'scope-b')).toEqual(before)
    expect(await queue.nextWakeAt([source])).toBeNull()
    expect(await queue.nextWakeAt([otherSource])).toBe(clock)
    expect(await queue.claimDue({ sources: [], now: clock })).toEqual([])
    const [expired] = await queue.claimDue({ sources: [otherSource], now: clock, leaseMs: 1000 })
    clock += 1001
    expect(await queue.complete(expired, clock)).toBe(false)
    expect(await runKnowledgeDeliveryWake(worker({ sources: [other] }))).toMatchObject({ claimed: 1, completed: 1 })
    expect(await queue.progress(expired, { now: clock, position: 3, leaseMs: 1000 })).toBe(false)
  })
  it('rejects authority selection through internal input and keeps wake failures durably pending', async () => {
    const application = app({ wake: async () => { throw new Error('fixture scheduler stopped') } })
    const send = (body: unknown, token = 'fixture-editor') => application.request(`/api/knowledge/sources/${source.sourceId}/deliveries`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    for (const extra of [{ text: 'raw corpus' }, { approval: 'approved' }, { tenantId: 'other' }, { repositoryPath: '/untrusted' }]) expect((await send({ deliveryId: 'internal', headSha, ...extra })).status).toBe(400)
    expect((await send({ deliveryId: 'internal', headSha }, 'unknown')).status).toBe(401)
    const response = await send({ deliveryId: 'internal', headSha })
    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({ state: 'pending', wakeRequested: false })
    expect((await queue.get(source, 'internal'))?.status).toBe('pending')
    expect((await send({ deliveryId: 'internal', headSha, pageSize: 1 })).status).toBe(409)
  })
  it('requests a recovery wake after an unknown enqueue commit acknowledgement', async () => {
    const commit = queue.enqueue.bind(queue)
    vi.spyOn(queue, 'enqueue').mockImplementationOnce(async (...args) => {
      await commit(...args)
      throw new Error('fixture_commit_acknowledgement_lost')
    })
    const wake = vi.fn(async () => { await runKnowledgeDeliveryWake(worker()) })
    expect((await webhook(app({ wake }))).status).toBe(503)
    expect(wake).toHaveBeenCalledOnce()
    expect((await queue.get(source, 'delivery-1'))?.status).toBe('completed')
    expect((await store.snapshot()).receipts).toHaveLength(3)
  })
})
