import { randomUUID } from 'node:crypto'
import { and, asc, eq, notExists, notInArray, sql } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { executionReceipts, governedExecutionReceipts, governedActionPlans, syncJournalEvents, tenantConnectorBindings } from './schema'
import { replitExecutionReceipts, replitGovernedExecutionReceipts, replitGovernedActionPlans, replitSyncJournalEvents, replitTenantConnectorBindings } from './replit-schema'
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
  putReceipt: (scope: ExecutionScope, receipt: GovernedExecutionReceipt) => Promise<GovernedExecutionReceipt>
  getReceipt: (scope: ExecutionScope, planHash: string) => Promise<GovernedExecutionReceipt | null>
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

// SQL collations may equate distinct signed identifiers. Authorization uses the
// exact persisted tenant/workspace values; never normalize the caller's scope.
function hasExactScope(row: ExecutionScope, tenantId: string, workspaceId: string) {
  return row.tenantId === tenantId && row.workspaceId === workspaceId
}

function assertOwnedPlan(plan: GovernedActionPlan | null | undefined, scope: ExecutionScope): asserts plan is GovernedActionPlan {
  if (!plan || !hasExactScope(plan, scope.tenantId, scope.workspaceId)) throw new Error('plan_not_found')
}

function assertReceiptEvidence(evidence: unknown): asserts evidence is GovernedExecutionReceipt['evidence'] {
  if (evidence !== 'development_sample' && evidence !== 'observed') throw new Error('receipt_evidence_invalid')
}

// Scope is enforced by storage but deliberately omitted from the existing public DTO.
// Provider payload fields never supply the native server-owned evidence column.
function receiptFromRow(row: typeof governedExecutionReceipts.$inferSelect): GovernedExecutionReceipt {
  const { tenantId: _tenantId, workspaceId: _workspaceId, ...receipt } = row
  assertReceiptEvidence(receipt.evidence)
  return { ...receipt, stage: receipt.stage as GovernedExecutionReceipt['stage'],
    evidence: receipt.evidence, createdAt: iso(receipt.createdAt), updatedAt: iso(receipt.updatedAt) }
}

function isDuplicateKey(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const detail = error as { code?: unknown; message?: unknown; cause?: unknown }
  return ['ER_DUP_ENTRY', '23505', 1062].includes(detail.code as string | number) || /duplicate key|duplicate entry/i.test(String(detail.message)) || (detail.cause !== error && isDuplicateKey(detail.cause))
}

const protectedReceiptStages = ['verifying_readback', 'reconciled']
function receiptDecision(existing: GovernedExecutionReceipt, incoming: GovernedExecutionReceipt): 'write' | 'preserve' | 'finalize' {
  const identity = (receipt: GovernedExecutionReceipt) => JSON.stringify({ id: receipt.id, planHash: receipt.planHash,
    provider: receipt.provider, idempotencyKey: receipt.idempotencyKey, evidence: receipt.evidence,
    createdAt: receipt.createdAt })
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
    if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId || plan.state !== 'approved' || this.receipts.has(planHash)) return false
    plan.state = 'executing'
    plan.updatedAt = new Date().toISOString()
    return true
  }
  async putReceipt(scope: ExecutionScope, receipt: GovernedExecutionReceipt) {
    assertOwnedPlan(this.plans.get(receipt.planHash), scope)
    assertReceiptEvidence(receipt.evidence)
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
  async getReceipt(scope: ExecutionScope, planHash: string) {
    assertOwnedPlan(this.plans.get(planHash), scope)
    return this.receipts.get(planHash) ? structuredClone(this.receipts.get(planHash)!) : null
  }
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
    return (rows[0] && hasExactScope(rows[0], tenantId, workspaceId) ? rows[0] : null) as TenantConnectorBinding | null
  }
  async putBinding(binding: TenantConnectorBinding) {
    await this.db.insert(tenantConnectorBindings).values(binding).onDuplicateKeyUpdate({ set: { lifecycleStage: binding.lifecycleStage, readbackState: binding.readbackState, updatedAt: new Date() } })
    return binding
  }
  async listBindings(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(tenantConnectorBindings).where(and(eq(tenantConnectorBindings.tenantId, tenantId), eq(tenantConnectorBindings.workspaceId, workspaceId))).orderBy(asc(tenantConnectorBindings.id))
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)) as TenantConnectorBinding[]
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
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)).map(row => ({ ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedActionPlan).reverse()
  }
  async listReceipts(tenantId: string, workspaceId: string) {
    const rows = await this.db.select({ receipt: governedExecutionReceipts,
      parentTenantId: sql<string>`${governedActionPlans.tenantId}`.as('parent_tenant_id'),
      parentWorkspaceId: sql<string>`${governedActionPlans.workspaceId}`.as('parent_workspace_id'),
    }).from(governedExecutionReceipts).innerJoin(governedActionPlans, eq(governedExecutionReceipts.planHash, governedActionPlans.planHash))
      .where(and(eq(governedExecutionReceipts.tenantId, tenantId), eq(governedExecutionReceipts.workspaceId, workspaceId)))
      .orderBy(asc(governedExecutionReceipts.createdAt))
    // Even a legacy row without a corresponding new receipt must hold this scope.
    // Migration 0001 fixed the legacy hash column to utf8mb4_unicode_ci, while
    // governed plans inherit the database collation. Compare with the legacy
    // semantics explicitly: an implicit cross-collation join fails on MySQL 8,
    // and a binary comparison would miss aliases quarantined by getReceipt.
    const legacy = await this.db.select({ id: executionReceipts.id, tenantId: governedActionPlans.tenantId, workspaceId: governedActionPlans.workspaceId }).from(executionReceipts)
      .innerJoin(governedActionPlans, eq(executionReceipts.planHash, sql`convert(${governedActionPlans.planHash} using utf8mb4) collate utf8mb4_unicode_ci`))
      .where(and(eq(governedActionPlans.tenantId, tenantId), eq(governedActionPlans.workspaceId, workspaceId)))
    if (legacy.some(row => hasExactScope(row, tenantId, workspaceId))) throw new Error('legacy_governed_receipt_requires_review')
    // A case-insensitive FK can accept aliased receipt scope; quarantine it from
    // both the parent's exact scope and the receipt's differently cased scope.
    return rows.filter(row => hasExactScope(row.receipt, tenantId, workspaceId)
      && row.parentTenantId === tenantId && row.parentWorkspaceId === workspaceId)
      .map(row => receiptFromRow(row.receipt)).reverse()
  }
  private async assertNoLegacyReceipt(planHash: string) {
    const legacy = await this.db.select({ id: executionReceipts.id }).from(executionReceipts).where(eq(executionReceipts.planHash, planHash)).limit(1)
    if (legacy.length) throw new Error('legacy_governed_receipt_requires_review')
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.state, 'proposal')))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(governedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.state, 'proposal')))
  }
  async claimExecution(scope: ExecutionScope, planHash: string) {
    const plan = await this.getPlan(planHash)
    if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) return false
    // Validate new-table availability and reject ambiguous history before dispatch.
    if (await this.getReceipt(scope, planHash)) return false
    const result = await this.db.update(governedActionPlans).set({ state: 'executing', updatedAt: new Date() })
      .where(and(eq(governedActionPlans.planHash, planHash), eq(governedActionPlans.tenantId, scope.tenantId),
        eq(governedActionPlans.workspaceId, scope.workspaceId), eq(governedActionPlans.state, 'approved'),
        notExists(this.db.select({ id: executionReceipts.id }).from(executionReceipts).where(eq(executionReceipts.planHash, planHash))),
        notExists(this.db.select({ id: governedExecutionReceipts.id }).from(governedExecutionReceipts).where(and(eq(governedExecutionReceipts.planHash, planHash),
          eq(governedExecutionReceipts.tenantId, scope.tenantId), eq(governedExecutionReceipts.workspaceId, scope.workspaceId))))))
    const claimed = result[0].affectedRows === 1
    if (!claimed) await this.assertNoLegacyReceipt(planHash)
    return claimed
  }
  async putReceipt(scope: ExecutionScope, receipt: GovernedExecutionReceipt) {
    // Owned-plan, new-schema and legacy-hold checks precede every receipt write.
    await this.getReceipt(scope, receipt.planHash)
    assertReceiptEvidence(receipt.evidence)
    if (receipt.idempotencyKey !== receipt.planHash) throw new Error('receipt_identity_conflict')
    // Establish immutable identity first. A duplicate cannot overwrite another
    // receipt before its identity is checked, even when two writers start together.
    await this.db.insert(governedExecutionReceipts).values({ ...receipt, tenantId: scope.tenantId, workspaceId: scope.workspaceId, createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onDuplicateKeyUpdate({ set: { id: sql`${governedExecutionReceipts.id}` } })
    const existing = await this.getReceipt(scope, receipt.planHash)
    if (!existing) throw new Error('receipt_identity_conflict')
    const decision = receiptDecision(existing, receipt)
    const identity = and(eq(governedExecutionReceipts.id, receipt.id), eq(governedExecutionReceipts.planHash, receipt.planHash),
      eq(governedExecutionReceipts.tenantId, scope.tenantId), eq(governedExecutionReceipts.workspaceId, scope.workspaceId))
    if (decision === 'finalize') {
      // Finalization preserves the exact immutable observation and its timestamp.
      await this.db.update(governedExecutionReceipts).set({ stage: 'reconciled', updatedAt: new Date(existing.updatedAt) }).where(and(identity, eq(governedExecutionReceipts.stage, 'verifying_readback')))
    } else if (decision === 'write') {
      await this.db.update(governedExecutionReceipts).set({ stage: receipt.stage, providerReceipt: receipt.providerReceipt, independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) })
        .where(and(identity, notInArray(governedExecutionReceipts.stage, protectedReceiptStages)))
    }
    return (await this.getReceipt(scope, receipt.planHash))!
  }
  async getReceipt(scope: ExecutionScope, planHash: string) {
    assertOwnedPlan(await this.getPlan(planHash), scope)
    const rows = await this.db.select().from(governedExecutionReceipts).where(and(eq(governedExecutionReceipts.planHash, planHash),
      eq(governedExecutionReceipts.tenantId, scope.tenantId), eq(governedExecutionReceipts.workspaceId, scope.workspaceId))).limit(1)
    // Never silently read, copy or reinterpret an old onboarding receipt.
    await this.assertNoLegacyReceipt(planHash)
    if (rows[0] && !hasExactScope(rows[0], scope.tenantId, scope.workspaceId)) throw new Error('receipt_scope_conflict')
    return rows[0] ? receiptFromRow(rows[0]) : null
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    try {
      await this.db.insert(syncJournalEvents).values({ ...event, id: inserted.id, createdAt: new Date(inserted.createdAt) })
      return inserted
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      const rows = await this.db.select().from(syncJournalEvents).where(and(eq(syncJournalEvents.originEventId, event.originEventId), eq(syncJournalEvents.tenantId, event.tenantId), eq(syncJournalEvents.workspaceId, event.workspaceId), eq(syncJournalEvents.providerId, event.providerId), eq(syncJournalEvents.connectionId, event.connectionId))).limit(1)
      if (!rows[0] || !hasExactScope(rows[0], event.tenantId, event.workspaceId)) throw error
      return { ...rows[0], createdAt: iso(rows[0].createdAt) } as SyncJournalEvent
    }
  }
  async listSync(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(syncJournalEvents).where(and(eq(syncJournalEvents.tenantId, tenantId), eq(syncJournalEvents.workspaceId, workspaceId))).orderBy(asc(syncJournalEvents.createdAt))
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)).map(row => ({ ...row, createdAt: iso(row.createdAt) }) as SyncJournalEvent)
  }
}

class ReplitExecutionStore implements GovernedExecutionStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase
  constructor(client: postgres.Sql) { this.db = drizzlePostgres(client) }

  async getBinding(tenantId: string, workspaceId: string, bindingId: string) {
    const rows = await this.db.select().from(replitTenantConnectorBindings).where(and(eq(replitTenantConnectorBindings.id, bindingId), eq(replitTenantConnectorBindings.tenantId, tenantId), eq(replitTenantConnectorBindings.workspaceId, workspaceId))).limit(1)
    return (rows[0] && hasExactScope(rows[0], tenantId, workspaceId) ? rows[0] : null) as TenantConnectorBinding | null
  }
  async putBinding(binding: TenantConnectorBinding) {
    await this.db.insert(replitTenantConnectorBindings).values(binding).onConflictDoUpdate({ target: replitTenantConnectorBindings.id, set: { lifecycleStage: binding.lifecycleStage, readbackState: binding.readbackState, updatedAt: new Date() } })
    return binding
  }
  async listBindings(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitTenantConnectorBindings).where(and(eq(replitTenantConnectorBindings.tenantId, tenantId), eq(replitTenantConnectorBindings.workspaceId, workspaceId))).orderBy(asc(replitTenantConnectorBindings.id))
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)) as TenantConnectorBinding[]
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
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)).map(row => ({ ...row, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }) as GovernedActionPlan).reverse()
  }
  async listReceipts(tenantId: string, workspaceId: string) {
    const rows = await this.db.select({ receipt: replitGovernedExecutionReceipts,
      parentTenantId: sql<string>`${replitGovernedActionPlans.tenantId}`.as('parent_tenant_id'),
      parentWorkspaceId: sql<string>`${replitGovernedActionPlans.workspaceId}`.as('parent_workspace_id'),
    }).from(replitGovernedExecutionReceipts).innerJoin(replitGovernedActionPlans, eq(replitGovernedExecutionReceipts.planHash, replitGovernedActionPlans.planHash))
      .where(and(eq(replitGovernedExecutionReceipts.tenantId, tenantId), eq(replitGovernedExecutionReceipts.workspaceId, workspaceId)))
      .orderBy(asc(replitGovernedExecutionReceipts.createdAt))
    // Even a legacy row without a corresponding new receipt must hold this scope.
    const legacy = await this.db.select({ id: replitExecutionReceipts.id, tenantId: replitGovernedActionPlans.tenantId, workspaceId: replitGovernedActionPlans.workspaceId }).from(replitExecutionReceipts)
      .innerJoin(replitGovernedActionPlans, eq(replitExecutionReceipts.planHash, replitGovernedActionPlans.planHash))
      .where(and(eq(replitGovernedActionPlans.tenantId, tenantId), eq(replitGovernedActionPlans.workspaceId, workspaceId)))
    if (legacy.some(row => hasExactScope(row, tenantId, workspaceId))) throw new Error('legacy_governed_receipt_requires_review')
    // A case-insensitive FK can accept aliased receipt scope; quarantine it from
    // both the parent's exact scope and the receipt's differently cased scope.
    return rows.filter(row => hasExactScope(row.receipt, tenantId, workspaceId)
      && row.parentTenantId === tenantId && row.parentWorkspaceId === workspaceId)
      .map(row => receiptFromRow(row.receipt)).reverse()
  }
  private async assertNoLegacyReceipt(planHash: string) {
    const legacy = await this.db.select({ id: replitExecutionReceipts.id }).from(replitExecutionReceipts).where(eq(replitExecutionReceipts.planHash, planHash)).limit(1)
    if (legacy.length) throw new Error('legacy_governed_receipt_requires_review')
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(replitGovernedActionPlans).set({ state: 'approved', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.state, 'proposal')))
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    await this.db.update(replitGovernedActionPlans).set({ state: 'rejected', approvedBy, auditReason, updatedAt: new Date() }).where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.state, 'proposal')))
  }
  async claimExecution(scope: ExecutionScope, planHash: string) {
    const plan = await this.getPlan(planHash)
    if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) return false
    // Validate new-table availability and reject ambiguous history before dispatch.
    if (await this.getReceipt(scope, planHash)) return false
    const result = await this.db.update(replitGovernedActionPlans).set({ state: 'executing', updatedAt: new Date() })
      .where(and(eq(replitGovernedActionPlans.planHash, planHash), eq(replitGovernedActionPlans.tenantId, scope.tenantId),
        eq(replitGovernedActionPlans.workspaceId, scope.workspaceId), eq(replitGovernedActionPlans.state, 'approved'),
        notExists(this.db.select({ id: replitExecutionReceipts.id }).from(replitExecutionReceipts).where(eq(replitExecutionReceipts.planHash, planHash))),
        notExists(this.db.select({ id: replitGovernedExecutionReceipts.id }).from(replitGovernedExecutionReceipts).where(and(eq(replitGovernedExecutionReceipts.planHash, planHash),
          eq(replitGovernedExecutionReceipts.tenantId, scope.tenantId), eq(replitGovernedExecutionReceipts.workspaceId, scope.workspaceId)))))).returning({ planHash: replitGovernedActionPlans.planHash })
    const claimed = result.length === 1
    if (!claimed) await this.assertNoLegacyReceipt(planHash)
    return claimed
  }
  async putReceipt(scope: ExecutionScope, receipt: GovernedExecutionReceipt) {
    // Owned-plan, new-schema and legacy-hold checks precede every receipt write.
    await this.getReceipt(scope, receipt.planHash)
    assertReceiptEvidence(receipt.evidence)
    if (receipt.idempotencyKey !== receipt.planHash) throw new Error('receipt_identity_conflict')
    // Establish immutable identity first. A duplicate cannot overwrite another
    // receipt before its identity is checked, even when two writers start together.
    await this.db.insert(replitGovernedExecutionReceipts).values({ ...receipt, tenantId: scope.tenantId, workspaceId: scope.workspaceId, createdAt: new Date(receipt.createdAt), updatedAt: new Date(receipt.updatedAt) }).onConflictDoNothing()
    const existing = await this.getReceipt(scope, receipt.planHash)
    if (!existing) throw new Error('receipt_identity_conflict')
    const decision = receiptDecision(existing, receipt)
    const identity = and(eq(replitGovernedExecutionReceipts.id, receipt.id), eq(replitGovernedExecutionReceipts.planHash, receipt.planHash),
      eq(replitGovernedExecutionReceipts.tenantId, scope.tenantId), eq(replitGovernedExecutionReceipts.workspaceId, scope.workspaceId))
    if (decision === 'finalize') {
      // Finalization preserves the exact immutable observation and its timestamp.
      await this.db.update(replitGovernedExecutionReceipts).set({ stage: 'reconciled', updatedAt: new Date(existing.updatedAt) }).where(and(identity, eq(replitGovernedExecutionReceipts.stage, 'verifying_readback')))
    } else if (decision === 'write') {
      await this.db.update(replitGovernedExecutionReceipts).set({ stage: receipt.stage, providerReceipt: receipt.providerReceipt, independentReadback: receipt.independentReadback, canonicalVersion: receipt.canonicalVersion, updatedAt: new Date(receipt.updatedAt) })
        .where(and(identity, notInArray(replitGovernedExecutionReceipts.stage, protectedReceiptStages)))
    }
    return (await this.getReceipt(scope, receipt.planHash))!
  }
  async getReceipt(scope: ExecutionScope, planHash: string) {
    assertOwnedPlan(await this.getPlan(planHash), scope)
    const rows = await this.db.select().from(replitGovernedExecutionReceipts).where(and(eq(replitGovernedExecutionReceipts.planHash, planHash),
      eq(replitGovernedExecutionReceipts.tenantId, scope.tenantId), eq(replitGovernedExecutionReceipts.workspaceId, scope.workspaceId))).limit(1)
    // Never silently read, copy or reinterpret an old onboarding receipt.
    await this.assertNoLegacyReceipt(planHash)
    if (rows[0] && !hasExactScope(rows[0], scope.tenantId, scope.workspaceId)) throw new Error('receipt_scope_conflict')
    return rows[0] ? receiptFromRow(rows[0]) : null
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${randomUUID()}`, createdAt: new Date().toISOString() }
    try {
      await this.db.insert(replitSyncJournalEvents).values({ ...event, id: inserted.id, createdAt: new Date(inserted.createdAt) })
      return inserted
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      const rows = await this.db.select().from(replitSyncJournalEvents).where(and(eq(replitSyncJournalEvents.originEventId, event.originEventId), eq(replitSyncJournalEvents.tenantId, event.tenantId), eq(replitSyncJournalEvents.workspaceId, event.workspaceId), eq(replitSyncJournalEvents.providerId, event.providerId), eq(replitSyncJournalEvents.connectionId, event.connectionId))).limit(1)
      if (!rows[0] || !hasExactScope(rows[0], event.tenantId, event.workspaceId)) throw error
      return { ...rows[0], createdAt: iso(rows[0].createdAt) } as SyncJournalEvent
    }
  }
  async listSync(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitSyncJournalEvents).where(and(eq(replitSyncJournalEvents.tenantId, tenantId), eq(replitSyncJournalEvents.workspaceId, workspaceId))).orderBy(asc(replitSyncJournalEvents.createdAt))
    return rows.filter(row => hasExactScope(row, tenantId, workspaceId)).map(row => ({ ...row, createdAt: iso(row.createdAt) }) as SyncJournalEvent)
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
