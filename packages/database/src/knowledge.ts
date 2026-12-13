import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import {
  emptyKnowledgeSnapshot, knowledgeScopeSchema, latestRecords, parseKnowledgeSnapshot,
  type KnowledgeScope, type KnowledgeSnapshot, type KnowledgeTransaction, type VersionedKnowledgeStore,
} from '../../../services/knowledge/src/sync/contracts'

type Workspace = Pick<KnowledgeScope, 'tenantId' | 'workspaceId'>
type Collection = 'records' | 'receipts' | 'checkpoints' | 'retries'
type Item = KnowledgeSnapshot[Collection][number]
type Connection = Pick<PoolConnection, 'query' | 'beginTransaction' | 'commit' | 'rollback' | 'release'>
type MysqlPool = Pick<Pool, 'getConnection' | 'query'>

export class KnowledgeCommitOutcomeUnknownError extends Error {
  readonly code = 'knowledge_commit_outcome_unknown'
  constructor(cause: unknown) { super('knowledge_commit_outcome_unknown', { cause }); this.name = 'KnowledgeCommitOutcomeUnknownError' }
}
const workspaceSchema = knowledgeScopeSchema.omit({ actorId: true })
const collections = ['records', 'receipts', 'checkpoints', 'retries'] as const
const layout = {
  records: { table: 'knowledge_record_versions', keys: ['tenant_id', 'workspace_id', 'source_id', 'record_id', 'revision'], json: 'record_json' },
  receipts: { table: 'knowledge_event_receipts', keys: ['tenant_id', 'workspace_id', 'source_id', 'event_id'], json: 'receipt_json' },
  checkpoints: { table: 'knowledge_source_checkpoints', keys: ['tenant_id', 'workspace_id', 'source_id'], json: 'checkpoint_json' },
  retries: { table: 'knowledge_retry_jobs', keys: ['tenant_id', 'workspace_id', 'source_id', 'retry_id'], json: 'retry_json' },
} as const

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.entries(value as Record<string, unknown>).filter(([, child]) => child !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`
}
function integer(value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('knowledge_store_row_invalid')
  return parsed
}
function identifier(value: unknown): string {
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  if (typeof value === 'string') return value
  throw new Error('knowledge_store_row_invalid')
}
function json(value: unknown): unknown {
  return typeof value === 'string' || Buffer.isBuffer(value) ? JSON.parse(value.toString()) : value
}
function assertScope(item: Workspace, scope: Workspace) {
  if (item.tenantId !== scope.tenantId || item.workspaceId !== scope.workspaceId) throw new Error('knowledge_store_scope_mismatch')
}
function sourceOf(collection: Collection, item: Item) {
  return collection === 'retries' ? (item as KnowledgeSnapshot['retries'][number]).page.source : item as KnowledgeSnapshot['checkpoints'][number]
}
function validateScope(state: KnowledgeSnapshot, scope: Workspace) {
  for (const collection of collections) for (const item of state[collection]) {
    assertScope(sourceOf(collection, item), scope)
    if (collection === 'retries') for (const event of (item as KnowledgeSnapshot['retries'][number]).page.events) assertScope(event.record, scope)
  }
}
function entry(collection: Collection, item: Item) {
  const source = sourceOf(collection, item)
  const values: (string | number)[] = [source.tenantId, source.workspaceId, source.sourceId]
  if (collection === 'records') values.push((item as KnowledgeSnapshot['records'][number]).id, (item as KnowledgeSnapshot['records'][number]).revision)
  else if (collection === 'receipts') values.push((item as KnowledgeSnapshot['receipts'][number]).eventId)
  else if (collection === 'retries') values.push((item as KnowledgeSnapshot['retries'][number]).id)
  return { key: JSON.stringify(values), values, payload: canonical(item) }
}
function assertRowKey(collection: Collection, item: Item, row: RowDataPacket) {
  const expected = entry(collection, item).values
  layout[collection].keys.forEach((column, index) => {
    const actual = typeof expected[index] === 'number' ? integer(row[column]) : identifier(row[column])
    if (actual !== expected[index]) throw new Error('knowledge_store_row_invalid')
  })
}
async function loadSnapshot(connection: Connection, scope: Workspace): Promise<KnowledgeSnapshot> {
  const state = emptyKnowledgeSnapshot()
  const stored = new Map<Collection, RowDataPacket[]>()
  for (const collection of collections) {
    const descriptor = layout[collection]
    const [rows] = await connection.query<RowDataPacket[]>(`SELECT ${descriptor.keys.join(', ')}, ${descriptor.json} FROM ${descriptor.table}
      WHERE tenant_id = CAST(? AS BINARY) AND workspace_id = CAST(? AS BINARY) ORDER BY ${descriptor.keys.join(', ')}`, [scope.tenantId, scope.workspaceId])
    stored.set(collection, rows)
    ;(state[collection] as unknown[]) = rows.map(row => json(row[descriptor.json]))
  }
  const validated = parseKnowledgeSnapshot(state)
  validateScope(validated, scope)
  for (const collection of collections) validated[collection].forEach((item, index) => assertRowKey(collection, item, stored.get(collection)![index]))
  return validated
}
async function persistSnapshot(connection: Connection, previous: KnowledgeSnapshot, next: KnowledgeSnapshot): Promise<boolean> {
  let changed = false
  for (const collection of collections) {
    const descriptor = layout[collection]
    const before = new Map(previous[collection].map(item => { const row = entry(collection, item); return [row.key, row] }))
    const after = new Map(next[collection].map(item => { const row = entry(collection, item); return [row.key, row] }))
    const predicate = descriptor.keys.map(column => `${column} = ?`).join(' AND ')
    for (const [key, row] of before) {
      if (!after.has(key)) {
        await connection.query(`DELETE FROM ${descriptor.table} WHERE ${predicate}`, row.values)
        changed = true
      }
    }
    for (const [key, row] of after) {
      const existing = before.get(key)
      if (existing?.payload === row.payload) continue
      if (existing) await connection.query(`UPDATE ${descriptor.table} SET ${descriptor.json} = ? WHERE ${predicate}`, [row.payload, ...row.values])
      else await connection.query(`INSERT INTO ${descriptor.table} (${descriptor.keys.join(', ')}, ${descriptor.json}) VALUES (${[...descriptor.keys, descriptor.json].map(() => '?').join(', ')})`, [...row.values, row.payload])
      changed = true
    }
  }
  return changed
}

/** Node/MySQL implementation of the existing workspace snapshot contract.
 * InnoDB serializes callbacks for each workspace, across processes. A callback
 * must not fetch providers or hold this lock during external I/O. This proves
 * atomic ingestion, not high-throughput/HA behavior. The caller owns the pool
 * and applies the reviewed migration; there is no environment or file fallback.
 */
export class MysqlVersionedKnowledgeStore implements VersionedKnowledgeStore {
  private readonly scope: Workspace
  constructor(private readonly pool: MysqlPool, scope: Workspace) { this.scope = workspaceSchema.parse(scope) }

  async transaction<T>(work: (transaction: KnowledgeTransaction) => Promise<T> | T): Promise<T> {
    const connection = await this.pool.getConnection()
    let active = false
    let committing = false
    try {
      await connection.beginTransaction()
      active = true
      await connection.query(`INSERT INTO knowledge_store_state (tenant_id, workspace_id, schema_version, revision) VALUES (?, ?, 1, 0)
        ON DUPLICATE KEY UPDATE tenant_id = tenant_id`, [this.scope.tenantId, this.scope.workspaceId])
      const [rows] = await connection.query<RowDataPacket[]>(`SELECT tenant_id, workspace_id, schema_version, revision FROM knowledge_store_state
        WHERE tenant_id = CAST(? AS BINARY) AND workspace_id = CAST(? AS BINARY) FOR UPDATE`, [this.scope.tenantId, this.scope.workspaceId])
      if (rows.length !== 1 || integer(rows[0].schema_version) !== 1) throw new Error('knowledge_store_schema_unavailable')
      assertScope({ tenantId: identifier(rows[0].tenant_id), workspaceId: identifier(rows[0].workspace_id) }, this.scope)
      const revision = integer(rows[0].revision)
      const previous = await loadSnapshot(connection, this.scope)
      const transaction: KnowledgeTransaction = { state: structuredClone(previous) }
      const result = await work(transaction)
      const next = parseKnowledgeSnapshot(transaction.state)
      validateScope(next, this.scope)
      if (await persistSnapshot(connection, previous, next)) {
        if (revision >= Number.MAX_SAFE_INTEGER) throw new Error('knowledge_store_revision_exhausted')
        await connection.query('UPDATE knowledge_store_state SET revision = ? WHERE tenant_id = ? AND workspace_id = ?', [revision + 1, this.scope.tenantId, this.scope.workspaceId])
      }
      committing = true
      await connection.commit()
      active = false
      return result
    } catch (error) {
      if (active) {
        try { await connection.rollback() }
        catch { try { connection.destroy() } catch { /* Preserve the original operation failure. */ } }
      }
      // A COMMIT rejection can mean the server committed but its acknowledgement
      // was lost. A subsequent ROLLBACK cannot establish that old state survived.
      if (committing) throw new KnowledgeCommitOutcomeUnknownError(error)
      throw error
    } finally {
      connection.release()
    }
  }

  async listLatest(input: KnowledgeScope) {
    const scope = knowledgeScopeSchema.parse(input)
    assertScope(scope, this.scope)
    const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT r.tenant_id, r.workspace_id, r.source_id, r.record_id, r.revision, r.record_json
      FROM knowledge_record_versions AS r
      WHERE r.tenant_id = CAST(? AS BINARY) AND r.workspace_id = CAST(? AS BINARY)
        AND NOT EXISTS (SELECT 1 FROM knowledge_record_versions AS newer
          WHERE newer.tenant_id = r.tenant_id AND newer.workspace_id = r.workspace_id
            AND newer.source_id = r.source_id AND newer.record_id = r.record_id AND newer.revision > r.revision)
      ORDER BY r.source_id, r.record_id`, [scope.tenantId, scope.workspaceId])
    const snapshot = parseKnowledgeSnapshot({ ...emptyKnowledgeSnapshot(), records: rows.map(row => json(row.record_json)) })
    validateScope(snapshot, this.scope)
    snapshot.records.forEach((record, index) => assertRowKey('records', record, rows[index]))
    // Approval/access filtering belongs AFTER latest selection: refusals and
    // tombstones must hide earlier approved revisions rather than resurrect them.
    return latestRecords(snapshot, scope)
  }

  async snapshot(): Promise<KnowledgeSnapshot> {
    return this.transaction(({ state }) => structuredClone(state))
  }
}
