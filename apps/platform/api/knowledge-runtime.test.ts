import type { Pool } from 'mysql2/promise'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MysqlKnowledgeDeliveryQueue } from '../../../packages/database/src/knowledge-delivery'
import type { DeliverySourceRegistration } from '../../../services/knowledge/src/sync/delivery'
import type { RepositorySource } from '../../../tools/knowledge/repository-source.mjs'
import { createKnowledgeRuntime, type KnowledgeRuntime } from './services/knowledge-runtime'

const source = { tenantId: 'fixture-tenant', workspaceId: 'fixture-workspace', sourceId: 'fixture-source' }
const actorId = 'fixture-editor'
const headSha = 'a'.repeat(40)
const fingerprint = 'f'.repeat(64)
const startedAt = Date.parse('2026-12-13T00:00:00.000Z')
let runtime: KnowledgeRuntime | undefined

function createFixture() {
  // Only persistence is stubbed. The actual worker, scheduler and Hono ingress
  // execute; an overdue row remains visible but a peer's lock prevents a claim.
  const claimDue = vi.spyOn(MysqlKnowledgeDeliveryQueue.prototype, 'claimDue').mockResolvedValue([])
  vi.spyOn(MysqlKnowledgeDeliveryQueue.prototype, 'nextWakeAt').mockResolvedValue(startedAt - 1)
  const enqueue = vi.spyOn(MysqlKnowledgeDeliveryQueue.prototype, 'enqueue').mockImplementation(async (payload, options) => ({
    id: 'fixture-job', payload, status: 'pending', attempts: 0, maxAttempts: 5,
    nextAttemptAt: options.now, claimToken: null, leaseExpiresAt: null,
    progressPosition: 0, lastErrorCode: null, createdAt: options.now, updatedAt: options.now,
  }))
  const unexpectedConnection = vi.fn(async () => { throw new Error('scheduler_fixture_must_not_connect') })
  const snapshot: RepositorySource = {
    manifest: { schemaVersion: 1, manifestId: fingerprint, configFingerprint: fingerprint,
      repository: 'fixture/scheduler', mode: 'synthetic_local_git', source,
      allowedPaths: ['note.md'], access: { scope: 'organization', ownerActorId: actorId, allowedActorIds: [] },
      category: 'knowledge', refSelector: 'pinned-commit', maxBlobBytes: 100_000,
      rootCommit: headSha, headSha, commits: [headSha], totalPositions: 1,
      coverage: { firstParentOnly: true, exactPathsOnly: true, renameIdentityPreserved: false, remoteFetch: false },
      gaps: ['Synthetic scheduler fixture; no database or provider proof'],
    },
    readPage: async () => { throw new Error('locked_job_must_not_read_source') },
    reconcile: async () => { throw new Error('scheduler_fixture_must_not_reconcile') },
  }
  const registration: DeliverySourceRegistration = {
    source, synchronizerActorIds: [actorId],
    getSnapshot: async head => {
      if (head !== headSha) throw new Error('repository_snapshot_changed')
      return snapshot
    },
  }
  runtime = createKnowledgeRuntime({
    pool: { getConnection: unexpectedConnection } as unknown as Pool,
    sources: [registration], authorizeActor: async () => true,
    resolveAuthority: async request => request.headers.get('authorization') === 'Bearer synthetic-editor'
      ? { ok: true, authority: { ...source, userId: actorId, role: 'editor' } }
      : { ok: false, status: 401, code: 'one_auth_required' },
  })
  return { runtime, claimDue, enqueue, unexpectedConnection }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(startedAt)
})
afterEach(async () => {
  await runtime?.close()
  runtime = undefined
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Knowledge runtime contention recovery (synthetic persistence boundary)', () => {
  it('backs off empty claims for an overdue locked job and cancels the wake on close', async () => {
    const fixture = createFixture()
    await fixture.runtime.start()
    expect(fixture.claimDue).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(fixture.claimDue).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fixture.claimDue).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(999)
    expect(fixture.claimDue).toHaveBeenCalledTimes(2)
    await fixture.runtime.close()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fixture.claimDue).toHaveBeenCalledTimes(2)
    expect(fixture.unexpectedConnection).not.toHaveBeenCalled()
  })

  it('lets a committed explicit enqueue wake immediately during contention backoff', async () => {
    const fixture = createFixture()
    await fixture.runtime.start()
    await vi.advanceTimersByTimeAsync(250)
    expect(fixture.claimDue).toHaveBeenCalledTimes(1)

    const response = await fixture.runtime.routes.request(`/api/knowledge/sources/${source.sourceId}/deliveries`, {
      method: 'POST', headers: { authorization: 'Bearer synthetic-editor', 'content-type': 'application/json' },
      body: JSON.stringify({ deliveryId: 'explicit-enqueue', headSha }),
    })
    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({ deliveryId: 'explicit-enqueue', state: 'pending', wakeRequested: true })
    expect(fixture.enqueue).toHaveBeenCalledOnce()
    expect(fixture.claimDue).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(0)
    expect(Date.now()).toBe(startedAt + 250)
    expect(fixture.claimDue).toHaveBeenCalledTimes(2)
    expect(fixture.enqueue.mock.invocationCallOrder[0]).toBeLessThan(fixture.claimDue.mock.invocationCallOrder[1])
    await vi.advanceTimersByTimeAsync(999)
    expect(fixture.claimDue).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(fixture.claimDue).toHaveBeenCalledTimes(3)
    expect(fixture.unexpectedConnection).not.toHaveBeenCalled()
  })
})
