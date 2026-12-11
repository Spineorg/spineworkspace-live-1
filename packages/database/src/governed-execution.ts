import { randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { executionReceipts, governedActionPlans, syncJournalEvents, tenantConnectorBindings } from './schema'
import { replitExecutionReceipts, replitGovernedActionPlans, replitSyncJournalEvents, replitTenantConnectorBindings } from './replit-schema'
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from '../../../contracts/governed-execution'

export type GovernedExecutionStore = {
  kind: 'memory' | 'mysql' | 'postgres'
  getBinding: (tenantId: string, workspaceId: string, bindingId: string) => Promise<TenantConnectorBinding | null>
  putBinding: (binding: TenantConnectorBinding) => Promise<TenantConnectorBinding>
  listBindings: (tenantId: string, workspaceId: string) => Promise<TenantConnectorBinding[]>
  putPlan: (plan: GovernedActionPlan) => Promise<GovernedActionPlan>
  getPlan: (planHash: string) => Promise<GovernedActionPlan | null>
  listPlans: (tenantId: string, workspaceId: string) => Promise<GovernedActionPlan[]>
  listReceipts: (tenantId: string, workspaceId: string) => Promise<GovernedExecutionReceipt[]>
  markApproved: (planHash: string, approvedBy: string, auditReason: string) => Promise<void>
  markRejected: (planHash: string, approvedBy: string, auditReason: string) => Promise<void>
  putReceipt: (receipt: GovernedExecutionReceipt) => Promise<GovernedExecutionReceipt>
  getReceipt: (planHash: string) => Promise<GovernedExecutionReceipt | null>
  appendSync: (event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) => Promise<SyncJournalEvent>
  listSync: (tenantId: string, workspaceId: string) => Promise<SyncJournalEvent[]>
}

const previewBinding: TenantConnectorBinding = {
  id: 'conn_salesforce_revenue', tenantId: 'tenant-development', workspaceId: 'workspace-development', providerId: 'salesforce', subjectType: 'organization', subjectId: 'tenant-development', transport: 'mcp', capabilityId: 'connector.binding.suspend', lifecycleStage: 'authorized_sample', oauthCustody: 'spine-broker', credentialRef: 'vault://development/salesforce', readbackState: 'matched_sample',
}
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)

class MemoryExecutionStore implements GovernedExecutionStore {
  readonly kind = 'memory' as const
  private readonly plans = new Map<string, GovernedActionPlan>()
  private readonly receipts = new Map<string, GovernedExecutionReceipt>()
  private readonly journal: SyncJournalEvent[] = []
  private readonly bindings = new Map<string, TenantConnectorBinding>([[previewBinding.id, { ...previewBinding }]])

  reset() {
    this.plans.clear()
    this.receipts.clear()
    this.journal.splice(0)
    this.bindings.clear()
    this.bindings.set(previewBinding.id, { ...previewBinding })
  }

  async getBinding(tenantId: string, workspaceId: string, bindingId: string) {
    const binding = this.bindings.get(bindingId)
    return binding && binding.tenantId === tenantId && binding.workspaceId === workspaceId ? { ...binding } : null
  }
  async putBinding(binding: TenantConnectorBinding) {
    this.bindings.set(binding.id, { ...binding })
    return { ...binding }
  }
  async listBindings(tenantId: string, workspaceId: string) {
    return [...this.bindings.values()].filter(binding => binding.tenantId === tenantId && binding.workspaceId === workspaceId).sort((a, b) => a.id.localeCompare(b.id)).map(binding => ({ ...binding }))
  }
  async putPlan(plan: GovernedActionPlan) {
    const existing = this.plans.get(plan.planHash)
    if (existing) {
      if (existing.tenantId !== plan.tenantId || existing.workspaceId !== plan.workspaceId || existing.bindingId !== plan.bindingId) throw new Error('plan_hash_conflict')
      if (JSON.stringify(existing.payload) !== JSON.stringify(plan.payload) || JSON.stringify(existing.expectedState) !== JSON.stringify(plan.expectedState)) throw new Error('plan_hash_conflict')
      return existing
    }
    this.plans.set(plan.planHash, structuredClone(plan))
    return structuredClone(plan)
  }
  async getPlan(planHash: string) { return this.plans.get(planHash) ? structuredClone(this.plans.get(planHash)!) : null }
  async listPlans(tenantId: string, workspaceId: string) { return [...this.plans.values()].filter(plan => plan.tenantId === tenantId && plan.workspaceId === workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(plan => structuredClone(plan)) }
  async listReceipts(tenantId: string, workspaceId: string) {
    const plans = new Map((await this.listPlans(tenantId, workspaceId)).map(plan => [plan.planHash, plan.bindingId]))
    return [...this.receipts.values()].filter(receipt => plans.has(receipt.planHash)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(receipt => structuredClone(receipt))
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    const plan = this.plans.get(planHash)
    if (!plan) throw new Error('plan_not_found')
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'approved'
    plan.updatedAt = new Date().toISOString()
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    const plan = this.plans.get(planHash)
    if (!plan) throw new Error('plan_not_found')
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'rejected'
    plan.updatedAt = new Date().toISOString()
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    this.receipts.set(receipt.planHash, structuredClone(receipt))
    return structuredClone(receipt)
  }
  async getReceipt(planHash: string) { return this.receipts.get(planHash) ? structuredClone(this.receipts.get(planHash)!) : null }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const existing = this.journal.find(item => item.originEventId === event.originEventId && item.tenantId === event.tenantId && item.workspaceId === event.workspaceId && item.providerId === event.providerId && item.connectionId === event.connectionId)
    if (existing) return existing
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    this.journal.push(inserted)
    return inserted
  }
  async listSync(tenantId: string, workspaceId: string) { return this.journal.filter(event => event.tenantId === tenantId && event.workspaceId === workspaceId).map(event => ({ ...event })) }
}

const previewStore = new MemoryExecutionStore()
export function resetGovernedExecutionPreview() { previewStore.reset() }

class MysqlExecutionStore implements GovernedExecutionStore {
  readonly kind = 'mysql' as const
  private readonly db: MySql2Database
  constructor(pool: Pool) { this.db = drizzleMysql(pool) }

  async getBinding(tenantId: string, workspaceId: string, bindingId: string) {
    const rows = await this.db.select().from(tenantConnectorBindings).where(and(eq(tenantConnectorBindings.id, bindingId), eq(tenantConnectorBindings.tenantId, tenantId), eq(tenantConnectorBindings.workspaceId, workspaceId))).limit(1)
    return (rows[0] ?? null) as TenantConnectorBinding | null
  }
  async putBinding(binding: TenantConnectorBinding) {
    await this.db.insert(tenantConnectorBindings).values(binding).onDuplicateKeyUpdate({ set: { lifecycleStage: binding.lifecycleStage, readbackState: binding.readbackState, updatedAt: new Date() } })
    return binding
  }
  async listBindings(tenantId: string, workspaceId: string) {
    return this.db.select().from(tenantConnectorBindings).where(and(eq(tenantConnectorBindings.tenantId, tenantId), eq(tenantConnectorBindings.workspaceId, workspaceId))).orderBy(asc(tenantConnectorBindings.id)) as Promise<TenantConnectorBinding[]>
  }
  async putPlan(plan: GovernedActionPlan) {
    const existing = await this.getPlan(plan.planHash)
    if (existing) {
      if (existing.tenantId !== plan.tenantId || existing.workspaceId !== plan.workspaceId || existing.bindingId !== plan.bindingId) throw new Error('plan_hash_conflict')
      if (JSON.stringify(existing.payload) !== JSON.stringify(plan.payload) || JSON.stringify(existing.expectedState) !== JSON.stringify(plan.expectedState)) throw new Error('plan_hash_conflict')
      return existing
    }
    await this.db.insert(governedActionPlans).values({ ...plan, createdAt: new Date(plan.createdAt), updatedAt: new Date(plan.updatedAt) })
    return plan
  }
  async getPlan(planHash: string) {
    const rows = await this.db.select().from(governedActionPlans).where(eq(governedActionPlans.planHash, planHash)).limit(1)
    const row = rows[0]
    return row ? { ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) } as GovernedActionPlan : null
  }
  async listPlans(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(governedActionPlans).where(and(eq(governedActionPlans.tenantId, tenantId), eq(governedActionPlans.workspaceId, workspaceId))).orderBy(asc(governedActionPlans.createdAt))
    return rows.map(row => ({ ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedActionPlan).reverse()
  }
  async listReceipts(tenantId: string, workspaceId: string) {
    const plans = new Map((await this.listPlans(tenantId, workspaceId)).map(plan => [plan.planHash, plan.bindingId]))
    const rows = await this.db.select().from(executionReceipts).orderBy(asc(executionReceipts.createdAt))
    return rows.filter(row => plans.has(row.planHash)).map(row => ({ ...row, evidence: (row.providerReceipt && typeof row.providerReceipt === 'object' && 'evidence' in row.providerReceipt ? String(row.providerReceipt.evidence) : 'development_sample') as GovernedExecutionReceipt['evidence'], createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedExecutionReceipt).reverse()
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(eq(governedActionPlans.planHash, planHash))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(eq(governedActionPlans.planHash, planHash))
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    const { evidence: _evidence, ...databaseReceipt } = receipt
    await this.db.insert(executionReceipts).values({ ...databaseReceipt, createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onDuplicateKeyUpdate({ set: { stage: receipt.stage, providerReceipt: receipt.providerReceipt, independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) } })
    return receipt
  }
  async getReceipt(planHash: string) {
    const rows = await this.db.select().from(executionReceipts).where(eq(executionReceipts.planHash, planHash)).limit(1)
    const row = rows[0]
    if (!row) return null
    const evidence = row.providerReceipt && typeof row.providerReceipt === 'object' && 'evidence' in row.providerReceipt ? String(row.providerReceipt.evidence) as GovernedExecutionReceipt['evidence'] : 'development_sample'
    return { ...row, evidence, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) } as GovernedExecutionReceipt
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    try {
      await this.db.insert(syncJournalEvents).values({ ...event, id: inserted.id, createdAt: new Date(inserted.createdAt) })
      return inserted
    } catch (error) {
      if (!/duplicate key|duplicate entry/i.test(error instanceof Error ? error.message : String(error))) throw error
      const rows = await this.db.select().from(syncJournalEvents).where(and(eq(syncJournalEvents.originEventId, event.originEventId), eq(syncJournalEvents.tenantId, event.tenantId), eq(syncJournalEvents.workspaceId, event.workspaceId), eq(syncJournalEvents.providerId, event.providerId), eq(syncJournalEvents.connectionId, event.connectionId))).limit(1)
      if (!rows[0]) throw error
      return { ...rows[0], createdAt: iso(rows[0].createdAt) } as SyncJournalEvent
    }
  }
  async listSync(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(syncJournalEvents).where(and(eq(syncJournalEvents.tenantId, tenantId), eq(syncJournalEvents.workspaceId, workspaceId))).orderBy(asc(syncJournalEvents.createdAt))
    return rows.map(row => ({ ...row, createdAt: iso(row.createdAt) }) as SyncJournalEvent)
  }
}

class ReplitExecutionStore implements GovernedExecutionStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase
  constructor(client: postgres.Sql) { this.db = drizzlePostgres(client) }

  async getBinding(tenantId: string, workspaceId: string, bindingId: string) {
    const rows = await this.db.select().from(replitTenantConnectorBindings).where(and(eq(replitTenantConnectorBindings.id, bindingId), eq(replitTenantConnectorBindings.tenantId, tenantId), eq(replitTenantConnectorBindings.workspaceId, workspaceId))).limit(1)
    return (rows[0] ?? null) as TenantConnectorBinding | null
  }
  async putBinding(binding: TenantConnectorBinding) {
    await this.db.insert(replitTenantConnectorBindings).values(binding).onConflictDoUpdate({ target: replitTenantConnectorBindings.id, set: { lifecycleStage: binding.lifecycleStage, readbackState: binding.readbackState, updatedAt: new Date() } })
    return binding
  }
  async listBindings(tenantId: string, workspaceId: string) {
    return this.db.select().from(replitTenantConnectorBindings).where(and(eq(replitTenantConnectorBindings.tenantId, tenantId), eq(replitTenantConnectorBindings.workspaceId, workspaceId))).orderBy(asc(replitTenantConnectorBindings.id)) as Promise<TenantConnectorBinding[]>
  }
  async putPlan(plan: GovernedActionPlan) {
    const existing = await this.getPlan(plan.planHash)
    if (existing) {
      if (existing.tenantId !== plan.tenantId || existing.workspaceId !== plan.workspaceId || existing.bindingId !== plan.bindingId) throw new Error('plan_hash_conflict')
      if (JSON.stringify(existing.payload) !== JSON.stringify(plan.payload) || JSON.stringify(existing.expectedState) !== JSON.stringify(plan.expectedState)) throw new Error('plan_hash_conflict')
      return existing
    }
    await this.db.insert(replitGovernedActionPlans).values({ ...plan, createdAt: new Date(plan.createdAt), updatedAt: new Date(plan.updatedAt) })
    return plan
  }
  async getPlan(planHash: string) {
    const rows = await this.db.select().from(replitGovernedActionPlans).where(eq(replitGovernedActionPlans.planHash, planHash)).limit(1)
    const row = rows[0]
    return row ? { ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) } as GovernedActionPlan : null
  }
  async listPlans(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitGovernedActionPlans).where(and(eq(replitGovernedActionPlans.tenantId, tenantId), eq(replitGovernedActionPlans.workspaceId, workspaceId))).orderBy(asc(replitGovernedActionPlans.createdAt))
    return rows.map(row => ({ ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedActionPlan).reverse()
  }
  async listReceipts(tenantId: string, workspaceId: string) {
    const plans = new Map((await this.listPlans(tenantId, workspaceId)).map(plan => [plan.planHash, plan.bindingId]))
    const rows = await this.db.select().from(replitExecutionReceipts).orderBy(asc(replitExecutionReceipts.createdAt))
    return rows.filter(row => plans.has(row.planHash)).map(row => ({ ...row, evidence: row.evidence as GovernedExecutionReceipt['evidence'], createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedExecutionReceipt).reverse()
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(replitGovernedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(eq(replitGovernedActionPlans.planHash, planHash))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(replitGovernedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(eq(replitGovernedActionPlans.planHash, planHash))
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    await this.db.insert(replitExecutionReceipts).values({ ...receipt, createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onConflictDoUpdate({ target: replitExecutionReceipts.idempotencyKey, set: { stage: receipt.stage, providerReceipt: receipt.providerReceipt, independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) } })
    return receipt
  }
  async getReceipt(planHash: string) {
    const rows = await this.db.select().from(replitExecutionReceipts).where(eq(replitExecutionReceipts.planHash, planHash)).limit(1)
    const row = rows[0]
    return row ? { ...row, evidence: row.evidence as GovernedExecutionReceipt['evidence'], createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) } as GovernedExecutionReceipt : null
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    try {
      await this.db.insert(replitSyncJournalEvents).values({ ...event, id: inserted.id, createdAt: new Date(inserted.createdAt) })
      return inserted
    } catch (error) {
      if (!/duplicate key|duplicate entry/i.test(error instanceof Error ? error.message : String(error))) throw error
      const rows = await this.db.select().from(replitSyncJournalEvents).where(and(eq(replitSyncJournalEvents.originEventId, event.originEventId), eq(replitSyncJournalEvents.tenantId, event.tenantId), eq(replitSyncJournalEvents.workspaceId, event.workspaceId), eq(replitSyncJournalEvents.providerId, event.providerId), eq(replitSyncJournalEvents.connectionId, event.connectionId))).limit(1)
      if (!rows[0]) throw error
      return { ...rows[0], createdAt: iso(rows[0].createdAt) } as SyncJournalEvent
    }
  }
  async listSync(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitSyncJournalEvents).where(and(eq(replitSyncJournalEvents.tenantId, tenantId), eq(replitSyncJournalEvents.workspaceId, workspaceId))).orderBy(asc(replitSyncJournalEvents.createdAt))
    return rows.map(row => ({ ...row, createdAt: iso(row.createdAt) }) as SyncJournalEvent)
  }
}

const persistentStores = new Map<string, GovernedExecutionStore>()

export function createGovernedExecutionStore(): GovernedExecutionStore {
  const persistence = process.env.GOVERNED_EXECUTION_PERSISTENCE || 'auto'
  const url = process.env.DATABASE_URL || process.env.DEV_DATABASE_URL || ''
  if (persistence === 'memory' || (!url && process.env.NODE_ENV !== 'production')) {
    if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('governed_execution_persistent_store_required')
    return previewStore
  }
  if (!url) throw new Error('DATABASE_URL is required for governed execution persistence')
  const key = `${persistence}:${url}`
  const existing = persistentStores.get(key)
  if (existing) return existing
  let store: GovernedExecutionStore
  if (persistence === 'postgres' || url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    store = new ReplitExecutionStore(postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false }))
  } else {
    store = new MysqlExecutionStore(createPool({ uri: url, connectionLimit: 5, enableKeepAlive: true }))
  }
  persistentStores.set(key, store)
  return store
}
