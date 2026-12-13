import { z } from 'zod'
import type { RepositorySource } from '../../../../tools/knowledge/repository-source.mjs'
import { knowledgeSourceSchema, repositorySourceHistorySchema, sourceKey, syncPageSchema, type KnowledgeSource, type VersionedKnowledgeStore } from './contracts'
import { applySyncPage, getResumePosition } from './service'

const identifier = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const position = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const deliveryRequestSchema = z.strictObject({
  deliveryId: identifier, headSha: z.string().regex(/^[a-f0-9]{40}$/),
  pageSize: z.number().int().min(1).max(50).default(25),
  overlap: z.number().int().min(0).max(100).default(10),
  maxPagesPerWake: z.number().int().min(1).max(25).default(5),
})
export const deliveryPayloadSchema = deliveryRequestSchema.extend({
  schemaVersion: z.literal(1), source: knowledgeSourceSchema, actorId: identifier,
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), historyDigest: z.string().regex(/^[a-f0-9]{64}$/),
  totalPositions: z.number().int().min(1).max(10_000),
})
export type KnowledgeDeliveryPayload = z.infer<typeof deliveryPayloadSchema>
export const deliveryErrors = ['delivery_authority_revoked', 'repository_source_unregistered', 'repository_snapshot_changed', 'repository_page_binding_mismatch', 'delivery_attempts_exhausted', 'delivery_sync_failed'] as const
export type DeliveryErrorCode = typeof deliveryErrors[number]
export type KnowledgeDeliveryJob = {
  id: string; payload: KnowledgeDeliveryPayload; status: 'pending' | 'running' | 'completed' | 'dead_letter'
  attempts: number; maxAttempts: number; nextAttemptAt: number; claimToken: string | null; leaseExpiresAt: number | null
  progressPosition: number; lastErrorCode: DeliveryErrorCode | null; createdAt: number; updatedAt: number
}
export type KnowledgeDeliveryClaim = KnowledgeDeliveryJob & { status: 'running'; claimToken: string; leaseExpiresAt: number }
export interface KnowledgeDeliveryQueue {
  enqueue(payload: KnowledgeDeliveryPayload, input: { now: number; maxAttempts?: number }): Promise<KnowledgeDeliveryJob>
  get(source: KnowledgeSource, deliveryId: string): Promise<KnowledgeDeliveryJob | null>
  claimDue(input: { sources: KnowledgeSource[]; now: number; limit?: number; leaseMs?: number }): Promise<KnowledgeDeliveryClaim[]>
  nextWakeAt(sources: KnowledgeSource[]): Promise<number | null>
  renew(claim: KnowledgeDeliveryClaim, input: { now: number; leaseMs: number }): Promise<boolean>
  progress(claim: KnowledgeDeliveryClaim, input: { now: number; position: number; leaseMs: number }): Promise<boolean>
  complete(claim: KnowledgeDeliveryClaim, now: number): Promise<boolean>
  release(claim: KnowledgeDeliveryClaim, now: number): Promise<boolean>
  fail(claim: KnowledgeDeliveryClaim, input: { now: number; code: DeliveryErrorCode; terminal?: boolean }): Promise<KnowledgeDeliveryJob | null>
}
export type DeliverySourceRegistration = {
  source: KnowledgeSource
  synchronizerActorIds: string[]
  /** Implementations must reopen the requested immutable head without fetching.
   * A newer registration may retain prior heads only within verified lineage. */
  getSnapshot: (headSha?: string) => Promise<RepositorySource>
  github?: {
    repositoryId: number; repositoryFullName: string; ref: string; actorId: string
    secret: () => Promise<string>
  }
}
export type DeliveryAuthority = (source: KnowledgeSource, actorId: string) => Promise<boolean>
export function canonicalDelivery(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalDelivery).join(',')}]`
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonicalDelivery(child)}`).join(',')}}`
}
export async function deliveryDigest(value: unknown) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalDelivery(value)))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
export function deliveryRegistration(sources: DeliverySourceRegistration[], source: KnowledgeSource) {
  const matches = sources.filter(item => sourceKey(item.source) === sourceKey(source))
  if (matches.length !== 1) throw new Error('repository_source_unregistered')
  return matches[0]
}
export async function prepareKnowledgeDelivery(registration: DeliverySourceRegistration, actorId: string, input: unknown, observedSnapshot?: RepositorySource): Promise<KnowledgeDeliveryPayload> {
  const request = deliveryRequestSchema.parse(input)
  const snapshot = observedSnapshot ?? await registration.getSnapshot(request.headSha)
  const manifest = snapshot.manifest
  const history = repositorySourceHistorySchema.parse({ headSha: manifest.headSha, commits: manifest.commits })
  if (sourceKey(manifest.source) !== sourceKey(registration.source) || manifest.headSha !== request.headSha ||
    manifest.totalPositions !== history.commits.length) throw new Error('repository_snapshot_changed')
  return deliveryPayloadSchema.parse({ ...request, schemaVersion: 1, source: registration.source, actorId,
    sourceFingerprint: manifest.configFingerprint, historyDigest: await deliveryDigest(history), totalPositions: manifest.totalPositions })
}
export type KnowledgeDeliveryWorkerOptions = {
  queue: KnowledgeDeliveryQueue
  storeFor: (source: KnowledgeSource) => Promise<VersionedKnowledgeStore> | VersionedKnowledgeStore
  sources: DeliverySourceRegistration[]
  authorizeActor: DeliveryAuthority
  now?: () => number
  /** Internal event/timer scheduler; restart composition must also request a wake. */
  requestWake?: (delayMs: number) => void | Promise<void>
}

/** Every wake has a bounded claim/page budget. Queue acknowledgement follows the
 * atomic knowledge page commit: loss of lease or process death safely replays it. */
export async function runKnowledgeDeliveryWake(options: KnowledgeDeliveryWorkerOptions, input: { limit?: number; leaseMs?: number } = {}) {
  const now = options.now ?? Date.now
  const leaseMs = z.number().int().min(1000).max(300_000).parse(input.leaseMs ?? 30_000)
  const claims = await options.queue.claimDue({ sources: options.sources.map(item => item.source), now: now(), limit: input.limit ?? 5, leaseMs })
  const result = { claimed: claims.length, completed: 0, continued: 0, retried: 0, deadLettered: 0, leaseLost: 0 }
  for (const claim of claims) {
    try {
      const payload = deliveryPayloadSchema.parse(claim.payload)
      const registration = deliveryRegistration(options.sources, payload.source)
      const authorized = async () => registration.synchronizerActorIds.includes(payload.actorId) && await options.authorizeActor(payload.source, payload.actorId)
      if (!await authorized()) throw new Error('delivery_authority_revoked')
      const snapshot = await registration.getSnapshot(payload.headSha)
      const history = repositorySourceHistorySchema.parse({ headSha: snapshot.manifest.headSha, commits: snapshot.manifest.commits })
      if (sourceKey(snapshot.manifest.source) !== sourceKey(payload.source) || snapshot.manifest.headSha !== payload.headSha ||
        snapshot.manifest.configFingerprint !== payload.sourceFingerprint || snapshot.manifest.totalPositions !== payload.totalPositions ||
        await deliveryDigest(history) !== payload.historyDigest) throw new Error('repository_snapshot_changed')
      const store = await options.storeFor(payload.source)
      const resume = await getResumePosition(store, payload.source, payload.overlap)
      let fromPosition = Math.max(claim.progressPosition, Math.min(resume.fromPosition, payload.totalPositions))
      let pages = 0
      while ((pages === 0 || fromPosition < payload.totalPositions) && pages < payload.maxPagesPerWake) {
        const page = syncPageSchema.parse(await snapshot.readPage({ fromPosition, pageSize: payload.pageSize }))
        if (sourceKey(page.source) !== sourceKey(payload.source) || page.sourceFingerprint !== payload.sourceFingerprint ||
          !page.sourceHistory || await deliveryDigest(page.sourceHistory) !== payload.historyDigest ||
          page.fromPosition !== fromPosition || page.throughPosition < fromPosition ||
          (page.throughPosition === fromPosition && fromPosition < payload.totalPositions) || page.throughPosition > payload.totalPositions) {
          throw new Error('repository_page_binding_mismatch')
        }
        if (!await authorized()) throw new Error('delivery_authority_revoked')
        // Fence before the write as well as after it. A lease expiring during the
        // store transaction permits only an idempotent replay by a new claimant.
        if (!await options.queue.renew(claim, { now: now(), leaseMs })) throw new Error('delivery_lease_lost')
        await applySyncPage(store, page)
        fromPosition = page.throughPosition
        if (!await options.queue.progress(claim, { now: now(), position: fromPosition, leaseMs })) throw new Error('delivery_lease_lost')
        pages++
      }
      if (fromPosition >= payload.totalPositions) {
        if (!await options.queue.complete(claim, now())) throw new Error('delivery_lease_lost')
        result.completed++
      } else {
        if (!await options.queue.release(claim, now())) throw new Error('delivery_lease_lost')
        result.continued++
        await options.requestWake?.(0)
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'delivery_lease_lost') { result.leaseLost++; continue }
      const code: DeliveryErrorCode = error instanceof Error && (deliveryErrors as readonly string[]).includes(error.message)
        ? error.message as DeliveryErrorCode : 'delivery_sync_failed'
      const failed = await options.queue.fail(claim, { now: now(), code,
        terminal: ['delivery_authority_revoked', 'repository_source_unregistered', 'repository_snapshot_changed', 'repository_page_binding_mismatch'].includes(code) })
      if (!failed) { result.leaseLost++; continue }
      if (failed.status === 'dead_letter') result.deadLettered++
      else { result.retried++; await options.requestWake?.(Math.max(0, failed.nextAttemptAt - now())) }
    }
  }
  return result
}

export const deliveryTime = (value: number) => position.parse(value)
export function publicDelivery(job: KnowledgeDeliveryJob) {
  return { id: job.id, deliveryId: job.payload.deliveryId, sourceId: job.payload.source.sourceId,
    headSha: job.payload.headSha, state: job.status, attempts: job.attempts, checkpoint: job.progressPosition,
    totalPositions: job.payload.totalPositions, nextAttemptAt: job.nextAttemptAt, lastErrorCode: job.lastErrorCode,
    historicalCompleteness: 'registered_manifest_only' as const, liveProviderVerified: false }
}
