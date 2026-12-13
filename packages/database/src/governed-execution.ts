import { randomUUID } from 'node:crypto'
import { and, asc, eq, notInArray, sql } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { executionReceipts, governedActionPlans, syncJournalEvents, tenantConnectorBindings } from './schema'
import { replitExecutionReceipts, replitGovernedActionPlans, replitSyncJournalEvents, replitTenantConnectorBindings } from './replit-schema'
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from '../../../contracts/governed-execution'

export type ExecutionScope = { tenantId: string; workspaceId: string }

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
  /** One local dispatch claim. A false result never authorizes a provider retry. */
  claimExecution: (scope: ExecutionScope, planHash: string) => Promise<boolean>
  putReceipt: (receipt: GovernedExecutionReceipt) => Promise<GovernedExecutionReceipt>
  getReceipt: (planHash: string) => Promise<GovernedExecutionReceipt | null>
  appendSync: (event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) => Promise<SyncJournalEvent>
  listSync: (tenantId: string, workspaceId: string) => Promise<SyncJournalEvent[]>
}

const previewBinding: TenantConnectorBinding = {
  id: 'conn_salesforce_revenue', tenantId: 'tenant-development', workspaceId: 'workspace-development', providerId: 'salesforce', subjectType: 'organization', subjectId: 'tenant-development', transport: 'mcp', capabilityId: 'connector.binding.suspend', lifecycleStage: 'authorized_sample', oauthCustody: 'spine-broker', credentialRef: 'vault://development/salesforce', readbackState: 'matched_sample',
}
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonicalValue(child)]))
  return value
}
function immutablePlan(plan: GovernedActionPlan, secondPrecision: boolean) {
  const createdAt = secondPrecision ? Math.floor(Date.parse(plan.createdAt) / 1000) : plan.createdAt
  return JSON.stringify(canonicalValue({ tenantId: plan.tenantId, workspaceId: plan.workspaceId, bindingId: plan.bindingId,
    capabilityId: plan.capabilityId, operation: plan.operation, payload: plan.payload, expectedState: plan.expectedState,
    correlationId: plan.correlationId, createdBy: plan.createdBy, createdAt }))
}
function assertSamePlan(existing: GovernedActionPlan, incoming: GovernedActionPlan, secondPrecision = false) {
  if (immutablePlan(existing, secondPrecision) !== immutablePlan(incoming, secondPrecision)) throw new Error('plan_hash_conflict')
}

// MySQL's reviewed schema has no evidence column. The server-owned envelope keeps
// attestation separate from provider-controlled payload fields without changing them.
const receiptMetadataKey = '__spine_governed_receipt_v1'
function encodeProviderReceipt(receipt: GovernedExecutionReceipt) {
  if (!['development_sample', 'observed'].includes(receipt.evidence)) throw new Error('receipt_evidence_invalid')
  return { [receiptMetadataKey]: { version: 1, evidence: receipt.evidence, payload: receipt.providerReceipt ?? null } }
}
function decodeProviderReceipt(stored: unknown): Pick<GovernedExecutionReceipt, 'evidence' | 'providerReceipt'> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored) || !Object.hasOwn(stored, receiptMetadataKey)) {
    // Historical provider-controlled `evidence` fields are not server attestation.
    return { evidence: 'development_sample', providerReceipt: stored }
  }
  const envelope = (stored as Record<string, unknown>)[receiptMetadataKey]
  if (Object.keys(stored).length !== 1 || !envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new Error('receipt_metadata_invalid')
  const metadata = envelope as Record<string, unknown>
  if (Object.keys(metadata).length !== 3 || metadata.version !== 1 || !Object.hasOwn(metadata, 'payload') || !['development_sample', 'observed'].includes(String(metadata.evidence))) throw new Error('receipt_metadata_invalid')
  return { evidence: metadata.evidence as GovernedExecutionReceipt['evidence'], providerReceipt: metadata.payload }
}


function isDuplicateKey(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const detail = error as { code?: unknown; message?: unknown; cause?: unknown }
  return ['ER_DUP_ENTRY', '23505', 1062].includes(detail.code as string | number) || /duplicate key|duplicate entry/i.test(String(detail.message)) || (detail.cause !== error && isDuplicateKey(detail.cause))
}

const protectedReceiptStages = ['verifying_readback', 'reconciled']
function receiptDecision(existing: GovernedExecutionReceipt, incoming: GovernedExecutionReceipt, secondPrecision = false): 'write' | 'preserve' | 'finalize' {
  const identity = (receipt: GovernedExecutionReceipt) => JSON.stringify({ id: receipt.id, planHash: receipt.planHash,
    provider: receipt.provider, idempotencyKey: receipt.idempotencyKey, evidence: receipt.evidence,
    createdAt: secondPrecision ? Math.floor(Date.parse(receipt.createdAt) / 1000) : receipt.createdAt })
  if (identity(existing) !== identity(incoming)) throw new Error('receipt_identity_conflict')
  if (!protectedReceiptStages.includes(existing.stage)) return 'write'
  if (incoming.stage !== 'reconciled') return 'preserve'
  const proof = (receipt: GovernedExecutionReceipt) => JSON.stringify(canonicalValue({ providerReceipt: receipt.providerReceipt,
    independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion }))
  if (proof(existing) !== proof(incoming)) throw new Error('receipt_proof_conflict')
  return existing.stage === 'reconciled' ? 'preserve' : 'finalize'
}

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
      assertSamePlan(existing, plan)
      return structuredClone(existing)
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
    if (plan.state !== 'proposal') return
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'approved'
    plan.updatedAt = new Date().toISOString()
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    const plan = this.plans.get(planHash)
    if (!plan) throw new Error('plan_not_found')
    if (plan.state !== 'proposal') return
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'rejected'
    plan.updatedAt = new Date().toISOString()
  }
  async claimExecution(scope: ExecutionScope, planHash: string) {
    const plan = this.plans.get(planHash)
    if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId || plan.state !== 'approved') return false
    plan.state = 'executing'
    plan.updatedAt = new Date().toISOString()
    return true
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    // The local receipt uniqueness key is the frozen plan; this makes no claim
    // about provider-side idempotency and prevents multiple receipt identities per plan.
    if (receipt.idempotencyKey !== receipt.planHash) throw new Error('receipt_identity_conflict')
    const existing = this.receipts.get(receipt.planHash)
    if (existing) {
      const decision = receiptDecision(existing, receipt)
      if (decision === 'finalize') existing.stage = 'reconciled'
      if (decision !== 'write') return structuredClone(existing)
    } else if ([...this.receipts.values()].some(row => row.id === receipt.id || row.idempotencyKey === receipt.idempotencyKey)) {
      throw new Error('receipt_identity_conflict')
    }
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

export class MysqlExecutionStore implements GovernedExecutionStore {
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
      assertSamePlan(existing, plan, true) // Reviewed MySQL TIMESTAMP columns store whole seconds.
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
    return rows.filter(row => plans.has(row.planHash)).map(row => ({ ...row, ...decodeProviderReceipt(row.providerReceipt), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedExecutionReceipt).reverse()
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.state, 'proposal')))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.state, 'proposal')))
  }
  async claimExecution(scope: ExecutionScope, planHash: string) {
    const result = await this.db.update(governedActionPlans).set({ state: 'executing', updatedAt: new Date() })
      .where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.tenantId, scope.tenantId), eq(governedActionPlans.workspaceId, scope.workspaceId), eq(governedActionPlans.state, 'approved')))
    return result[0].affectedRows === 1
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    // The local receipt uniqueness key is the frozen plan; this makes no claim
    // about provider-side idempotency and prevents multiple receipt identities per plan.
    if (receipt.idempotencyKey !== receipt.planHash) throw new Error('receipt_identity_conflict')
    const { evidence: _evidence, ...databaseReceipt } = receipt
    // Establish immutable identity first. A duplicate cannot overwrite another
    // receipt before its identity is checked, even when two writers start together.
    await this.db.insert(executionReceipts).values({ ...databaseReceipt, providerReceipt: encodeProviderReceipt(receipt), createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onDuplicateKeyUpdate({ set: { id: sql`${executionReceipts.id}` } })
    const existing = await this.getReceipt(receipt.planHash)
    if (!existing) throw new Error('receipt_identity_conflict')
    const decision = receiptDecision(existing, receipt, true)
    const identity = and(eq(executionReceipts.id, receipt.id), eq(executionReceipts.planHash, receipt.planHash))
    if (decision === 'finalize') {
      // The verified observation is immutable. Finalization changes only its stage.
      await this.db.update(executionReceipts).set({ stage: 'reconciled', updatedAt: new Date(existing.updatedAt) }).where(and(identity, eq(executionReceipts.stage, 'verifying_readback')))
    } else if (decision === 'write') {
      await this.db.update(executionReceipts).set({ stage: receipt.stage, providerReceipt: encodeProviderReceipt(receipt), independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) })
        .where(and(identity, notInArray(executionReceipts.stage, protectedReceiptStages)))
    }
    return (await this.getReceipt(receipt.planHash))!
  }
  async getReceipt(planHash: string) {
    const rows = await this.db.select().from(executionReceipts).where(eq(executionReceipts.planHash, planHash)).limit(1)
    const row = rows[0]
    if (!row) return null
    return { ...row, ...decodeProviderReceipt(row.providerReceipt), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) } as GovernedExecutionReceipt
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    try {
      await this.db.insert(syncJournalEvents).values({ ...event, id: inserted.id, createdAt: new Date(inserted.createdAt) })
      return inserted
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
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
      assertSamePlan(existing, plan)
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
    await this.db.update(replitGovernedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.state, 'proposal')))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(replitGovernedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.state, 'proposal')))
  }
  async claimExecution(scope: ExecutionScope, planHash: string) {
    const result = await this.db.update(replitGovernedActionPlans).set({ state: 'executing', updatedAt: new Date() })
      .where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.tenantId, scope.tenantId), eq(replitGovernedActionPlans.workspaceId, scope.workspaceId), eq(replitGovernedActionPlans.state, 'approved'))).returning({ planHash: replitGovernedActionPlans.planHash })
    return result.length === 1
  }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    // The local receipt uniqueness key is the frozen plan; this makes no claim
    // about provider-side idempotency and prevents multiple receipt identities per plan.
    if (receipt.idempotencyKey !== receipt.planHash) throw new Error('receipt_identity_conflict')
    await this.db.insert(replitExecutionReceipts).values({ ...receipt, createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onConflictDoNothing()
    const existing = await this.getReceipt(receipt.planHash)
    if (!existing) throw new Error('receipt_identity_conflict')
    const decision = receiptDecision(existing, receipt)
    const identity = and(eq(replitExecutionReceipts.id, receipt.id), eq(replitExecutionReceipts.planHash, receipt.planHash))
    if (decision === 'finalize') {
      await this.db.update(replitExecutionReceipts).set({ stage: 'reconciled', updatedAt: new Date(existing.updatedAt) }).where(and(identity, eq(replitExecutionReceipts.stage, 'verifying_readback')))
    } else if (decision === 'write') {
      await this.db.update(replitExecutionReceipts).set({ stage: receipt.stage, providerReceipt: receipt.providerReceipt, independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) })
        .where(and(identity, notInArray(replitExecutionReceipts.stage, protectedReceiptStages)))
    }
    return (await this.getReceipt(receipt.planHash))!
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
      if (!isDuplicateKey(error)) throw error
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
