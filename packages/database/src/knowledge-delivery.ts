import { randomUUID } from 'node:crypto'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { canonicalDelivery, deliveryDigest, deliveryErrors, deliveryPayloadSchema, deliveryTime,
  type KnowledgeDeliveryClaim, type KnowledgeDeliveryJob, type KnowledgeDeliveryPayload, type KnowledgeDeliveryQueue,
  type DeliveryErrorCode } from '../../../services/knowledge/src/sync/delivery'
import { knowledgeSourceSchema, sourceKey, type KnowledgeSource } from '../../../services/knowledge/src/sync/contracts'

const text = (value: unknown) => Buffer.isBuffer(value) ? value.toString('utf8') : String(value)
const identifier = (payload: KnowledgeDeliveryPayload) => [payload.source.tenantId, payload.source.workspaceId, payload.source.sourceId, payload.deliveryId]
function integer(value: number, minimum: number, maximum: number) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error('knowledge_delivery_number_invalid')
  return value
}
const maxAttempts = (value: number) => integer(value, 1, 20)
const lease = (value: number) => integer(value, 1000, 300_000)
function scopes(input: KnowledgeSource[]) {
  if (!Array.isArray(input) || input.length > 100) throw new Error('knowledge_delivery_sources_invalid')
  const sources = input.map(source => knowledgeSourceSchema.parse(source))
  return { sql: sources.map(() => '(tenant_id=? AND workspace_id=? AND source_id=?)').join(' OR '),
    values: sources.flatMap(source => [source.tenantId, source.workspaceId, source.sourceId].map(value => Buffer.from(value))) }
}
function jobFromRow(row: RowDataPacket): KnowledgeDeliveryJob {
  const payload = deliveryPayloadSchema.parse(typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload)
  if (identifier(payload).some((value, index) => value !== text(row[['tenant_id', 'workspace_id', 'source_id', 'delivery_id'][index]]))) throw new Error('knowledge_delivery_identity_invalid')
  if (!['pending', 'running', 'completed', 'dead_letter'].includes(row.status)) throw new Error('knowledge_delivery_status_invalid')
  const status = row.status as KnowledgeDeliveryJob['status']
  if (row.last_error_code !== null && !(deliveryErrors as readonly string[]).includes(row.last_error_code)) throw new Error('knowledge_delivery_error_invalid')
  const claimToken = row.claim_token === null ? null : text(row.claim_token)
  const leaseExpiresAt = row.lease_expires_at === null ? null : deliveryTime(Number(row.lease_expires_at))
  if (status === 'running' ? claimToken === null || leaseExpiresAt === null : claimToken !== null || leaseExpiresAt !== null) throw new Error('knowledge_delivery_claim_invalid')
  return { id: text(row.id), payload, status, attempts: integer(Number(row.attempts), 0, 20),
    maxAttempts: maxAttempts(Number(row.max_attempts)), nextAttemptAt: deliveryTime(Number(row.next_attempt_at)), claimToken, leaseExpiresAt,
    progressPosition: integer(Number(row.progress_position), 0, payload.totalPositions),
    lastErrorCode: row.last_error_code === null ? null : row.last_error_code as DeliveryErrorCode,
    createdAt: deliveryTime(Number(row.created_at)), updatedAt: deliveryTime(Number(row.updated_at)) }
}

/** MySQL8 queue. Payload/job identities and binary scope keys are immutable;
 * every mutation after claim requires the current token and an unexpired lease. */
export class MysqlKnowledgeDeliveryQueue implements KnowledgeDeliveryQueue {
  constructor(private readonly pool: Pick<Pool, 'getConnection'>) {}
  private async transaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
    const connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()
      const result = await work(connection)
      await connection.commit()
      return result
    } catch (error) { await connection.rollback(); throw error }
    finally { connection.release() }
  }
  async enqueue(input: KnowledgeDeliveryPayload, options: { now: number; maxAttempts?: number }) {
    const payload = deliveryPayloadSchema.parse(input)
    const now = deliveryTime(options.now)
    const attempts = maxAttempts(options.maxAttempts ?? 5)
    const id = `kjob_${await deliveryDigest(identifier(payload))}`
    return this.transaction(async connection => {
      await connection.execute(`INSERT INTO knowledge_delivery_jobs
        (id,tenant_id,workspace_id,source_id,delivery_id,payload,status,attempts,max_attempts,next_attempt_at,claim_token,lease_expires_at,progress_position,last_error_code,created_at,updated_at)
        VALUES (?,?,?,?,?,?,'pending',0,?,?,NULL,NULL,0,NULL,?,?) ON DUPLICATE KEY UPDATE id=id`,
      [id, ...identifier(payload).map(value => Buffer.from(value)), JSON.stringify(payload), attempts, now, now, now])
      const [rows] = await connection.execute<RowDataPacket[]>('SELECT * FROM knowledge_delivery_jobs WHERE id=? FOR UPDATE', [id])
      if (!rows[0]) throw new Error('knowledge_delivery_identity_invalid')
      const existing = jobFromRow(rows[0])
      if (canonicalDelivery(existing.payload) !== canonicalDelivery(payload) || existing.maxAttempts !== attempts) throw new Error('knowledge_delivery_payload_conflict')
      return existing
    })
  }
  async get(input: KnowledgeSource, deliveryId: string) {
    const source = knowledgeSourceSchema.parse(input)
    return this.transaction(async connection => {
      const [rows] = await connection.execute<RowDataPacket[]>('SELECT * FROM knowledge_delivery_jobs WHERE tenant_id=? AND workspace_id=? AND source_id=? AND delivery_id=?',
        [source.tenantId, source.workspaceId, source.sourceId, deliveryId].map(value => Buffer.from(value)))
      const job = rows[0] ? jobFromRow(rows[0]) : null
      return job && sourceKey(job.payload.source) === sourceKey(source) && job.payload.deliveryId === deliveryId ? job : null
    })
  }
  async nextWakeAt(sources: KnowledgeSource[]) {
    const allowed = scopes(sources)
    if (!allowed.values.length) return null
    return this.transaction(async connection => {
      const [rows] = await connection.query<RowDataPacket[]>(`SELECT MIN(CASE WHEN status='running' THEN lease_expires_at ELSE next_attempt_at END) AS next_wake
        FROM knowledge_delivery_jobs WHERE status IN ('pending','running') AND (${allowed.sql})`, allowed.values)
      return rows[0]?.next_wake == null ? null : deliveryTime(Number(rows[0].next_wake))
    })
  }
  async claimDue(input: { sources: KnowledgeSource[]; now: number; limit?: number; leaseMs?: number }) {
    const allowed = scopes(input.sources)
    if (!allowed.values.length) return []
    const now = deliveryTime(input.now)
    const leaseMs = lease(input.leaseMs ?? 30_000)
    const limit = integer(input.limit ?? 5, 1, 20)
    return this.transaction(async connection => {
      const [rows] = await connection.query<RowDataPacket[]>(`SELECT * FROM knowledge_delivery_jobs
        WHERE ((status='pending' AND next_attempt_at<=?) OR (status='running' AND lease_expires_at<=?)) AND (${allowed.sql})
        ORDER BY next_attempt_at,id LIMIT ? FOR UPDATE SKIP LOCKED`, [now, now, ...allowed.values, limit])
      const claims: KnowledgeDeliveryClaim[] = []
      for (const row of rows) {
        const job = jobFromRow(row)
        if (job.attempts >= job.maxAttempts) {
          await connection.execute("UPDATE knowledge_delivery_jobs SET status='dead_letter',last_error_code='delivery_attempts_exhausted',claim_token=NULL,lease_expires_at=NULL,updated_at=? WHERE id=?", [now, job.id])
          continue
        }
        const claim: KnowledgeDeliveryClaim = { ...job, status: 'running', claimToken: randomUUID(), leaseExpiresAt: now + leaseMs, attempts: job.attempts + 1, updatedAt: now }
        await connection.execute("UPDATE knowledge_delivery_jobs SET status='running',claim_token=?,lease_expires_at=?,attempts=?,updated_at=? WHERE id=?",
          [claim.claimToken, claim.leaseExpiresAt, claim.attempts, now, claim.id])
        claims.push(claim)
      }
      return claims
    })
  }
  private async mutateClaim(claim: KnowledgeDeliveryClaim, inputNow: number, change: (job: KnowledgeDeliveryJob) => KnowledgeDeliveryJob) {
    const now = deliveryTime(inputNow)
    return this.transaction(async connection => {
      const [rows] = await connection.execute<RowDataPacket[]>('SELECT * FROM knowledge_delivery_jobs WHERE id=? FOR UPDATE', [claim.id])
      if (!rows[0]) return null
      const job = jobFromRow(rows[0])
      if (job.status !== 'running' || job.claimToken !== claim.claimToken || job.leaseExpiresAt! <= now || canonicalDelivery(job.payload) !== canonicalDelivery(claim.payload)) return null
      const next = change(job)
      await connection.execute(`UPDATE knowledge_delivery_jobs SET status=?,attempts=?,next_attempt_at=?,claim_token=?,lease_expires_at=?,progress_position=?,last_error_code=?,updated_at=? WHERE id=? AND claim_token=?`,
        [next.status, next.attempts, next.nextAttemptAt, next.claimToken, next.leaseExpiresAt, next.progressPosition, next.lastErrorCode, now, job.id, claim.claimToken])
      return { ...next, updatedAt: now }
    })
  }
  async renew(claim: KnowledgeDeliveryClaim, input: { now: number; leaseMs: number }) {
    const leaseMs = lease(input.leaseMs)
    return Boolean(await this.mutateClaim(claim, input.now, job => ({ ...job, leaseExpiresAt: input.now + leaseMs })))
  }
  async progress(claim: KnowledgeDeliveryClaim, input: { now: number; position: number; leaseMs: number }) {
    const position = integer(input.position, 0, claim.payload.totalPositions)
    const leaseMs = lease(input.leaseMs)
    return Boolean(await this.mutateClaim(claim, input.now, job => {
      if (position < job.progressPosition) throw new Error('knowledge_delivery_progress_reversed')
      return { ...job, progressPosition: position, attempts: 0, lastErrorCode: null, leaseExpiresAt: input.now + leaseMs }
    }))
  }
  async complete(claim: KnowledgeDeliveryClaim, now: number) {
    return Boolean(await this.mutateClaim(claim, now, job => {
      if (job.progressPosition !== job.payload.totalPositions) throw new Error('knowledge_delivery_incomplete')
      return { ...job, status: 'completed', claimToken: null, leaseExpiresAt: null, lastErrorCode: null }
    }))
  }
  async release(claim: KnowledgeDeliveryClaim, now: number) {
    return Boolean(await this.mutateClaim(claim, now, job => ({ ...job, status: 'pending', claimToken: null, leaseExpiresAt: null, nextAttemptAt: now })))
  }
  async fail(claim: KnowledgeDeliveryClaim, input: { now: number; code: DeliveryErrorCode; terminal?: boolean }) {
    if (!(deliveryErrors as readonly string[]).includes(input.code)) throw new Error('knowledge_delivery_error_invalid')
    const code = input.code
    return this.mutateClaim(claim, input.now, job => {
      const attempts = Math.max(1, job.attempts)
      return { ...job, attempts, status: input.terminal || attempts >= job.maxAttempts ? 'dead_letter' : 'pending',
        claimToken: null, leaseExpiresAt: null, nextAttemptAt: input.now + Math.min(60_000, 1000 * 2 ** (attempts - 1)), lastErrorCode: code }
    })
  }
}
