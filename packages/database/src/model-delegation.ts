import { and, desc, eq } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { agentRuns } from './schema'
import { replitAgentRuns } from './replit-schema'
import type { DelegationTrace, ModelDelegationRecord } from '../../../contracts/model-delegation'

type StoredTrace = {
  agentName: string
  provider: string | null
  model: string | null
  reason: string | null
  output: string | null
  usage: unknown
  events: DelegationTrace[]
}

export type ModelDelegationStore = {
  kind: 'memory' | 'mysql' | 'postgres'
  put: (record: ModelDelegationRecord) => Promise<ModelDelegationRecord>
  get: (tenantId: string, workspaceId: string, id: string) => Promise<ModelDelegationRecord | null>
  list: (tenantId: string, workspaceId: string, limit?: number) => Promise<ModelDelegationRecord[]>
}

const memoryRecords = new Map<string, ModelDelegationRecord>()

function clone(record: ModelDelegationRecord) {
  return structuredClone(record)
}

function traceFor(record: ModelDelegationRecord): StoredTrace {
  return {
    agentName: record.agentName,
    provider: record.provider,
    model: record.model,
    reason: record.reason,
    output: record.output,
    usage: record.usage,
    events: record.trace,
  }
}

function recordFromRow(row: {
  id: string
  workId: string
  agentId: string
  tenantId: string
  workspaceId: string
  modelRouteId: string | null
  contextRevision: number
  state: string
  trace: unknown
  createdAt: unknown
  updatedAt: unknown
}): ModelDelegationRecord {
  const trace = (row.trace ?? {}) as Partial<StoredTrace>
  const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)
  return {
    id: row.id,
    workId: row.workId,
    agentId: row.agentId,
    agentName: trace.agentName ?? row.agentId,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId,
    modelRouteId: row.modelRouteId,
    provider: trace.provider ?? null,
    model: trace.model ?? null,
    contextRevision: row.contextRevision,
    autonomy: 'read',
    state: row.state as ModelDelegationRecord['state'],
    reason: trace.reason ?? null,
    output: trace.output ?? null,
    usage: trace.usage ?? null,
    trace: Array.isArray(trace.events) ? trace.events : [],
    simulated: false,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

class MemoryModelDelegationStore implements ModelDelegationStore {
  readonly kind = 'memory' as const
  async put(record: ModelDelegationRecord) {
    memoryRecords.set(record.id, clone(record))
    return clone(record)
  }
  async get(tenantId: string, workspaceId: string, id: string) {
    const record = memoryRecords.get(id)
    return record && record.tenantId === tenantId && record.workspaceId === workspaceId ? clone(record) : null
  }
  async list(tenantId: string, workspaceId: string, limit = 30) {
    return [...memoryRecords.values()]
      .filter(record => record.tenantId === tenantId && record.workspaceId === workspaceId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map(clone)
  }
}

const previewStore = new MemoryModelDelegationStore()
export function resetModelDelegationPreview() { memoryRecords.clear() }

class MysqlModelDelegationStore implements ModelDelegationStore {
  readonly kind = 'mysql' as const
  private readonly db: MySql2Database
  constructor(pool: Pool) { this.db = drizzleMysql(pool) }
  async put(record: ModelDelegationRecord) {
    const values = {
      id: record.id,
      workId: record.workId,
      agentId: record.agentId,
      tenantId: record.tenantId,
      workspaceId: record.workspaceId,
      modelRouteId: record.modelRouteId,
      contextRevision: record.contextRevision,
      autonomy: 'read',
      state: record.state,
      trace: traceFor(record),
      createdAt: new Date(record.createdAt),
      updatedAt: new Date(record.updatedAt),
    }
    await this.db.insert(agentRuns).values(values).onDuplicateKeyUpdate({ set: {
      workId: values.workId,
      agentId: values.agentId,
      tenantId: values.tenantId,
      workspaceId: values.workspaceId,
      modelRouteId: values.modelRouteId,
      contextRevision: values.contextRevision,
      autonomy: values.autonomy,
      state: values.state,
      trace: values.trace,
      createdAt: values.createdAt,
      updatedAt: values.updatedAt,
    } })
    return record
  }
  async get(tenantId: string, workspaceId: string, id: string) {
    const rows = await this.db.select().from(agentRuns).where(and(eq(agentRuns.id, id), eq(agentRuns.tenantId, tenantId), eq(agentRuns.workspaceId, workspaceId))).limit(1)
    return rows[0] ? recordFromRow(rows[0]) : null
  }
  async list(tenantId: string, workspaceId: string, limit = 30) {
    const rows = await this.db.select().from(agentRuns).where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.workspaceId, workspaceId))).orderBy(desc(agentRuns.createdAt)).limit(limit)
    return rows.map(recordFromRow)
  }
}

class PostgresModelDelegationStore implements ModelDelegationStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase
  constructor(client: ReturnType<typeof postgres>) { this.db = drizzlePostgres(client) }
  async put(record: ModelDelegationRecord) {
    const values = {
      id: record.id,
      workId: record.workId,
      agentId: record.agentId,
      tenantId: record.tenantId,
      workspaceId: record.workspaceId,
      modelRouteId: record.modelRouteId,
      contextRevision: record.contextRevision,
      autonomy: 'read',
      state: record.state,
      trace: traceFor(record),
      createdAt: new Date(record.createdAt),
      updatedAt: new Date(record.updatedAt),
    }
    await this.db.insert(replitAgentRuns).values(values).onConflictDoUpdate({ target: replitAgentRuns.id, set: {
      workId: values.workId,
      agentId: values.agentId,
      tenantId: values.tenantId,
      workspaceId: values.workspaceId,
      modelRouteId: values.modelRouteId,
      contextRevision: values.contextRevision,
      autonomy: values.autonomy,
      state: values.state,
      trace: values.trace,
      createdAt: values.createdAt,
      updatedAt: values.updatedAt,
    } })
    return record
  }
  async get(tenantId: string, workspaceId: string, id: string) {
    const rows = await this.db.select().from(replitAgentRuns).where(and(eq(replitAgentRuns.id, id), eq(replitAgentRuns.tenantId, tenantId), eq(replitAgentRuns.workspaceId, workspaceId))).limit(1)
    return rows[0] ? recordFromRow(rows[0]) : null
  }
  async list(tenantId: string, workspaceId: string, limit = 30) {
    const rows = await this.db.select().from(replitAgentRuns).where(and(eq(replitAgentRuns.tenantId, tenantId), eq(replitAgentRuns.workspaceId, workspaceId))).orderBy(desc(replitAgentRuns.createdAt)).limit(limit)
    return rows.map(recordFromRow)
  }
}

const persistentStores = new Map<string, ModelDelegationStore>()

export function createModelDelegationStore(): ModelDelegationStore {
  const persistence = process.env.MODEL_DELEGATION_PERSISTENCE || 'auto'
  const url = process.env.DATABASE_URL || process.env.DEV_DATABASE_URL || ''
  if (persistence === 'memory' || (!url && process.env.NODE_ENV !== 'production')) {
    if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('model_delegation_persistent_store_required')
    return previewStore
  }
  if (!url) throw new Error('DATABASE_URL is required for model delegation persistence')
  const key = `${persistence}:${url}`
  const existing = persistentStores.get(key)
  if (existing) return existing
  let store: ModelDelegationStore
  if (persistence === 'postgres' || url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const client = postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false })
    store = new PostgresModelDelegationStore(client)
  } else {
    store = new MysqlModelDelegationStore(createPool({ uri: url, connectionLimit: 5, enableKeepAlive: true }))
  }
  persistentStores.set(key, store)
  return store
}
