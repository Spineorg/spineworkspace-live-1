/** Isolated test double only. Native MySQL tests establish durable queue behavior. */
import { canonicalDelivery, deliveryDigest, deliveryPayloadSchema, type DeliveryErrorCode, type KnowledgeDeliveryClaim, type KnowledgeDeliveryJob, type KnowledgeDeliveryPayload, type KnowledgeDeliveryQueue } from '../../services/knowledge/src/sync/delivery'
import { sourceKey, type KnowledgeSource } from '../../services/knowledge/src/sync/contracts'
export class FixtureKnowledgeDeliveryQueue implements KnowledgeDeliveryQueue {
  readonly jobs = new Map<string, KnowledgeDeliveryJob>()
  async enqueue(payload: KnowledgeDeliveryPayload, input: { now: number; maxAttempts?: number }) {
    payload = deliveryPayloadSchema.parse(payload)
    const id = `kjob_${await deliveryDigest([sourceKey(payload.source), payload.deliveryId])}`
    const prior = this.jobs.get(id)
    if (prior) {
      if (canonicalDelivery(prior.payload) !== canonicalDelivery(payload)) throw new Error('knowledge_delivery_payload_conflict')
      return structuredClone(prior)
    }
    const job: KnowledgeDeliveryJob = { id, payload, status: 'pending', attempts: 0, maxAttempts: input.maxAttempts ?? 5, nextAttemptAt: input.now, claimToken: null, leaseExpiresAt: null, progressPosition: 0, lastErrorCode: null, createdAt: input.now, updatedAt: input.now }
    this.jobs.set(id, job); return structuredClone(job)
  }
  async get(source: KnowledgeSource, deliveryId: string) { return structuredClone([...this.jobs.values()].find(job => sourceKey(job.payload.source) === sourceKey(source) && job.payload.deliveryId === deliveryId) ?? null) }
  async nextWakeAt(sources: KnowledgeSource[]) {
    const due = [...this.jobs.values()].filter(job => sources.some(source => sourceKey(source) === sourceKey(job.payload.source)) && ['pending', 'running'].includes(job.status)).map(job => job.status === 'running' ? job.leaseExpiresAt! : job.nextAttemptAt)
    return due.length ? Math.min(...due) : null
  }
  async claimDue(input: { sources: KnowledgeSource[]; now: number; limit?: number; leaseMs?: number }) {
    const due = [...this.jobs.values()].filter(job => input.sources.some(source => sourceKey(source) === sourceKey(job.payload.source)) && ((job.status === 'pending' && job.nextAttemptAt <= input.now) || (job.status === 'running' && job.leaseExpiresAt! <= input.now))).slice(0, input.limit ?? 5)
    const claims: KnowledgeDeliveryClaim[] = []
    for (const job of due) {
      if (job.attempts >= job.maxAttempts) { Object.assign(job, { status: 'dead_letter', claimToken: null, leaseExpiresAt: null, lastErrorCode: 'delivery_attempts_exhausted' }); continue }
      Object.assign(job, { status: 'running', claimToken: crypto.randomUUID(), leaseExpiresAt: input.now + (input.leaseMs ?? 30_000), attempts: job.attempts + 1 })
      claims.push(structuredClone(job) as KnowledgeDeliveryClaim)
    }
    return claims
  }
  private current(claim: KnowledgeDeliveryClaim, now: number) {
    const job = this.jobs.get(claim.id)
    return job?.status === 'running' && job.claimToken === claim.claimToken && job.leaseExpiresAt! > now ? job : null
  }
  async renew(claim: KnowledgeDeliveryClaim, input: { now: number; leaseMs: number }) {
    const job = this.current(claim, input.now); if (!job) return false
    job.leaseExpiresAt = input.now + input.leaseMs; return true
  }
  async progress(claim: KnowledgeDeliveryClaim, input: { now: number; position: number; leaseMs: number }) {
    const job = this.current(claim, input.now); if (!job) return false
    Object.assign(job, { progressPosition: input.position, leaseExpiresAt: input.now + input.leaseMs, attempts: 0, lastErrorCode: null }); return true
  }
  async complete(claim: KnowledgeDeliveryClaim, now: number) {
    const job = this.current(claim, now); if (!job) return false
    if (job.progressPosition !== job.payload.totalPositions) throw new Error('knowledge_delivery_incomplete')
    Object.assign(job, { status: 'completed', claimToken: null, leaseExpiresAt: null }); return true
  }
  async release(claim: KnowledgeDeliveryClaim, now: number) {
    const job = this.current(claim, now); if (!job) return false
    Object.assign(job, { status: 'pending', claimToken: null, leaseExpiresAt: null, nextAttemptAt: now }); return true
  }
  async fail(claim: KnowledgeDeliveryClaim, input: { now: number; code: DeliveryErrorCode; terminal?: boolean }) {
    const job = this.current(claim, input.now); if (!job) return null
    const attempts = Math.max(1, job.attempts)
    Object.assign(job, { status: input.terminal || attempts >= job.maxAttempts ? 'dead_letter' : 'pending', claimToken: null, leaseExpiresAt: null, attempts, nextAttemptAt: input.now + Math.min(60_000, 1000 * 2 ** (attempts - 1)), lastErrorCode: input.code })
    return structuredClone(job)
  }
}
