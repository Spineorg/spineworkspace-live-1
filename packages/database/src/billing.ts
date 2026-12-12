import { and, desc, eq } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { billingAuditEvents, billingCustomers, billingEntitlements, billingInvoices, billingProviderEvents, billingSubscriptions } from './schema'
import { replitBillingAuditEvents, replitBillingCustomers, replitBillingEntitlements, replitBillingInvoices, replitBillingProviderEvents, replitBillingSubscriptions } from './replit-schema'
import type { BillingAuditEvent, BillingCustomer, BillingEntitlement, BillingInvoice, BillingProviderEvent, BillingProviderId, BillingScope, BillingSubscription } from '../../../apps/platform/contracts/billing'

export type BillingStore = {
  kind: 'memory' | 'mysql' | 'postgres'
  getCustomer: (scope: BillingScope, provider: BillingProviderId) => Promise<BillingCustomer | null>
  findCustomer: (provider: BillingProviderId, externalCustomerId: string) => Promise<BillingCustomer | null>
  putCustomer: (customer: BillingCustomer) => Promise<BillingCustomer>
  findSubscription: (provider: BillingProviderId, externalSubscriptionId: string) => Promise<BillingSubscription | null>
  putSubscription: (subscription: BillingSubscription) => Promise<BillingSubscription>
  listSubscriptions: (scope: BillingScope) => Promise<BillingSubscription[]>
  putInvoice: (invoice: BillingInvoice) => Promise<BillingInvoice>
  listInvoices: (scope: BillingScope) => Promise<BillingInvoice[]>
  getEntitlement: (scope: BillingScope) => Promise<BillingEntitlement | null>
  putEntitlement: (entitlement: BillingEntitlement) => Promise<BillingEntitlement>
  recordEvent: (event: BillingProviderEvent) => Promise<{ event: BillingProviderEvent; duplicate: boolean }>
  markEvent: (provider: BillingProviderId, externalEventId: string, processingState: BillingProviderEvent['processingState']) => Promise<void>
  appendAudit: (event: BillingAuditEvent) => Promise<BillingAuditEvent>
  listAudit: (scope: BillingScope, limit?: number) => Promise<BillingAuditEvent[]>
}

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)
const optionalIso = (value: unknown) => value ? iso(value) : null
const date = (value: string | null) => value ? new Date(value) : null

type CustomerRow = Omit<BillingCustomer, 'provider' | 'createdAt' | 'updatedAt'> & { provider: string; createdAt: unknown; updatedAt: unknown }
type SubscriptionRow = Omit<BillingSubscription, 'provider' | 'status' | 'reconciliationState' | 'currentPeriodStart' | 'currentPeriodEnd' | 'reconciledAt' | 'createdAt' | 'updatedAt'> & {
  provider: string; status: string; reconciliationState: string; currentPeriodStart: unknown; currentPeriodEnd: unknown; reconciledAt: unknown; createdAt: unknown; updatedAt: unknown
}
type InvoiceRow = Omit<BillingInvoice, 'provider' | 'collectionState' | 'periodStart' | 'periodEnd' | 'createdAt' | 'updatedAt'> & {
  provider: string; collectionState: string; periodStart: unknown; periodEnd: unknown; createdAt: unknown; updatedAt: unknown
}
type EntitlementRow = Omit<BillingEntitlement, 'state' | 'updatedAt'> & { state: string; updatedAt: unknown }
type EventRow = Omit<BillingProviderEvent, 'provider' | 'processingState' | 'evidence' | 'receivedAt' | 'processedAt'> & {
  provider: string; processingState: string; evidence: unknown; receivedAt: unknown; processedAt: unknown
}
type AuditRow = Omit<BillingAuditEvent, 'evidence' | 'createdAt'> & { evidence: unknown; createdAt: unknown }

function objectEvidence(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('billing_evidence_invalid')
  return value as Record<string, unknown>
}
function customerFromRow(row: CustomerRow): BillingCustomer {
  return { ...row, provider: row.provider as BillingProviderId, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }
}
function subscriptionFromRow(row: SubscriptionRow): BillingSubscription {
  return { ...row, provider: row.provider as BillingProviderId, status: row.status as BillingSubscription['status'], reconciliationState: row.reconciliationState as BillingSubscription['reconciliationState'], currentPeriodStart: optionalIso(row.currentPeriodStart), currentPeriodEnd: optionalIso(row.currentPeriodEnd), reconciledAt: optionalIso(row.reconciledAt), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }
}
function invoiceFromRow(row: InvoiceRow): BillingInvoice {
  return { ...row, provider: row.provider as BillingProviderId, collectionState: row.collectionState as BillingInvoice['collectionState'], periodStart: optionalIso(row.periodStart), periodEnd: optionalIso(row.periodEnd), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) }
}
function entitlementFromRow(row: EntitlementRow): BillingEntitlement {
  return { ...row, state: row.state as BillingEntitlement['state'], updatedAt: iso(row.updatedAt) }
}
function eventFromRow(row: EventRow): BillingProviderEvent {
  return { ...row, provider: row.provider as BillingProviderId, processingState: row.processingState as BillingProviderEvent['processingState'], evidence: objectEvidence(row.evidence), receivedAt: iso(row.receivedAt), processedAt: optionalIso(row.processedAt) }
}
function auditFromRow(row: AuditRow): BillingAuditEvent {
  return { ...row, evidence: objectEvidence(row.evidence), createdAt: iso(row.createdAt) }
}
function duplicateError(error: unknown) {
  return /duplicate key|duplicate entry/i.test(error instanceof Error ? error.message : String(error))
}
function retryableEvent(event: BillingProviderEvent) {
  return event.processingState === 'received' || event.processingState === 'failed' || event.processingState === 'pending_scope'
}
function eventForRetry(existing: BillingProviderEvent, incoming: BillingProviderEvent): BillingProviderEvent {
  return {
    ...existing,
    tenantId: incoming.tenantId,
    workspaceId: incoming.workspaceId,
    processingState: 'received',
    evidence: incoming.evidence,
    receivedAt: incoming.receivedAt,
    processedAt: null,
  }
}

class MemoryBillingStore implements BillingStore {
  readonly kind = 'memory' as const
  private readonly customers = new Map<string, BillingCustomer>()
  private readonly subscriptions = new Map<string, BillingSubscription>()
  private readonly invoices = new Map<string, BillingInvoice>()
  private readonly entitlements = new Map<string, BillingEntitlement>()
  private readonly events = new Map<string, BillingProviderEvent>()
  private readonly audit: BillingAuditEvent[] = []

  reset() {
    this.customers.clear(); this.subscriptions.clear(); this.invoices.clear(); this.entitlements.clear(); this.events.clear(); this.audit.splice(0)
  }
  async getCustomer(scope: BillingScope, provider: BillingProviderId) {
    return [...this.customers.values()].filter(item => item.tenantId === scope.tenantId && item.workspaceId === scope.workspaceId && item.provider === provider).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
  }
  async findCustomer(provider: BillingProviderId, externalCustomerId: string) { return this.customers.get(`${provider}:${externalCustomerId}`) ?? null }
  async putCustomer(customer: BillingCustomer) { this.customers.set(`${customer.provider}:${customer.externalCustomerId}`, structuredClone(customer)); return structuredClone(customer) }
  async findSubscription(provider: BillingProviderId, externalSubscriptionId: string) { return this.subscriptions.get(`${provider}:${externalSubscriptionId}`) ?? null }
  async putSubscription(subscription: BillingSubscription) { this.subscriptions.set(`${subscription.provider}:${subscription.externalSubscriptionId}`, structuredClone(subscription)); return structuredClone(subscription) }
  async listSubscriptions(scope: BillingScope) { return [...this.subscriptions.values()].filter(item => item.tenantId === scope.tenantId && item.workspaceId === scope.workspaceId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(item => structuredClone(item)) }
  async putInvoice(invoice: BillingInvoice) { this.invoices.set(`${invoice.provider}:${invoice.externalInvoiceId}`, structuredClone(invoice)); return structuredClone(invoice) }
  async listInvoices(scope: BillingScope) { return [...this.invoices.values()].filter(item => item.tenantId === scope.tenantId && item.workspaceId === scope.workspaceId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(item => structuredClone(item)) }
  async getEntitlement(scope: BillingScope) { return this.entitlements.get(`${scope.tenantId}:${scope.workspaceId}`) ?? null }
  async putEntitlement(entitlement: BillingEntitlement) { this.entitlements.set(`${entitlement.tenantId}:${entitlement.workspaceId}`, structuredClone(entitlement)); return structuredClone(entitlement) }
  async recordEvent(event: BillingProviderEvent) {
    const key = `${event.provider}:${event.externalEventId}`
    const existing = this.events.get(key)
    if (existing) {
      if (existing.payloadSha256 !== event.payloadSha256) throw new Error('billing_event_hash_conflict')
      if (!retryableEvent(existing)) return { event: structuredClone(existing), duplicate: true }
      const retry = eventForRetry(existing, event)
      this.events.set(key, structuredClone(retry))
      return { event: structuredClone(retry), duplicate: false }
    }
    this.events.set(key, structuredClone(event)); return { event: structuredClone(event), duplicate: false }
  }
  async markEvent(provider: BillingProviderId, externalEventId: string, processingState: BillingProviderEvent['processingState']) {
    const event = this.events.get(`${provider}:${externalEventId}`)
    if (event) { event.processingState = processingState; event.processedAt = new Date().toISOString() }
  }
  async appendAudit(event: BillingAuditEvent) { this.audit.push(structuredClone(event)); return structuredClone(event) }
  async listAudit(scope: BillingScope, limit = 30) { return this.audit.filter(item => item.tenantId === scope.tenantId && item.workspaceId === scope.workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(item => structuredClone(item)) }
}

const previewStore = new MemoryBillingStore()
export function resetBillingPreview() { previewStore.reset() }

class MysqlBillingStore implements BillingStore {
  readonly kind = 'mysql' as const
  private readonly db: MySql2Database
  constructor(pool: Pool) { this.db = drizzleMysql(pool) }

  async getCustomer(scope: BillingScope, provider: BillingProviderId) {
    const rows = await this.db.select().from(billingCustomers).where(and(eq(billingCustomers.tenantId, scope.tenantId), eq(billingCustomers.workspaceId, scope.workspaceId), eq(billingCustomers.provider, provider))).limit(1)
    return rows[0] ? customerFromRow(rows[0]) : null
  }
  async findCustomer(provider: BillingProviderId, externalCustomerId: string) {
    const rows = await this.db.select().from(billingCustomers).where(and(eq(billingCustomers.provider, provider), eq(billingCustomers.externalCustomerId, externalCustomerId))).limit(1)
    return rows[0] ? customerFromRow(rows[0]) : null
  }
  async putCustomer(customer: BillingCustomer) {
    await this.db.insert(billingCustomers).values({ ...customer, createdAt: new Date(customer.createdAt), updatedAt: new Date(customer.updatedAt) }).onDuplicateKeyUpdate({ set: { email: customer.email, updatedAt: new Date(customer.updatedAt) } })
    return customer
  }
  async findSubscription(provider: BillingProviderId, externalSubscriptionId: string) {
    const rows = await this.db.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.provider, provider), eq(billingSubscriptions.externalSubscriptionId, externalSubscriptionId))).limit(1)
    return rows[0] ? subscriptionFromRow(rows[0]) : null
  }
  async putSubscription(subscription: BillingSubscription) {
    const values = { ...subscription, currentPeriodStart: date(subscription.currentPeriodStart), currentPeriodEnd: date(subscription.currentPeriodEnd), reconciledAt: date(subscription.reconciledAt), createdAt: new Date(subscription.createdAt), updatedAt: new Date(subscription.updatedAt) }
    const { id: _id, createdAt: _createdAt, ...updates } = values
    await this.db.insert(billingSubscriptions).values(values).onDuplicateKeyUpdate({ set: updates })
    return subscription
  }
  async listSubscriptions(scope: BillingScope) {
    const rows = await this.db.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.tenantId, scope.tenantId), eq(billingSubscriptions.workspaceId, scope.workspaceId))).orderBy(desc(billingSubscriptions.updatedAt))
    return rows.map(row => subscriptionFromRow(row))
  }
  async putInvoice(invoice: BillingInvoice) {
    const values = { ...invoice, periodStart: date(invoice.periodStart), periodEnd: date(invoice.periodEnd), createdAt: new Date(invoice.createdAt), updatedAt: new Date(invoice.updatedAt) }
    const { id: _id, createdAt: _createdAt, ...updates } = values
    await this.db.insert(billingInvoices).values(values).onDuplicateKeyUpdate({ set: updates })
    return invoice
  }
  async listInvoices(scope: BillingScope) {
    const rows = await this.db.select().from(billingInvoices).where(and(eq(billingInvoices.tenantId, scope.tenantId), eq(billingInvoices.workspaceId, scope.workspaceId))).orderBy(desc(billingInvoices.updatedAt))
    return rows.map(row => invoiceFromRow(row))
  }
  async getEntitlement(scope: BillingScope) {
    const rows = await this.db.select().from(billingEntitlements).where(and(eq(billingEntitlements.tenantId, scope.tenantId), eq(billingEntitlements.workspaceId, scope.workspaceId))).limit(1)
    return rows[0] ? entitlementFromRow(rows[0]) : null
  }
  async putEntitlement(entitlement: BillingEntitlement) {
    await this.db.insert(billingEntitlements).values({ ...entitlement, updatedAt: new Date(entitlement.updatedAt) }).onDuplicateKeyUpdate({ set: { state: entitlement.state, reason: entitlement.reason, planKey: entitlement.planKey, externalSubscriptionId: entitlement.externalSubscriptionId, sourceEventId: entitlement.sourceEventId, updatedAt: new Date(entitlement.updatedAt) } })
    return entitlement
  }
  async recordEvent(event: BillingProviderEvent) {
    try {
      await this.db.insert(billingProviderEvents).values({ ...event, receivedAt: new Date(event.receivedAt), processedAt: date(event.processedAt) })
      return { event, duplicate: false }
    } catch (error) {
      if (!duplicateError(error)) throw error
      const rows = await this.db.select().from(billingProviderEvents).where(and(eq(billingProviderEvents.provider, event.provider), eq(billingProviderEvents.externalEventId, event.externalEventId))).limit(1)
      if (!rows[0]) throw error
      const existing = eventFromRow(rows[0])
      if (existing.payloadSha256 !== event.payloadSha256) throw new Error('billing_event_hash_conflict')
      if (!retryableEvent(existing)) return { event: existing, duplicate: true }
      const retry = eventForRetry(existing, event)
      await this.db.update(billingProviderEvents).set({
        tenantId: retry.tenantId, workspaceId: retry.workspaceId, processingState: 'received',
        evidence: retry.evidence, receivedAt: new Date(retry.receivedAt), processedAt: null,
      }).where(and(eq(billingProviderEvents.provider, event.provider), eq(billingProviderEvents.externalEventId, event.externalEventId)))
      return { event: retry, duplicate: false }
    }
  }
  async markEvent(provider: BillingProviderId, externalEventId: string, processingState: BillingProviderEvent['processingState']) {
    await this.db.update(billingProviderEvents).set({ processingState, processedAt: new Date() }).where(and(eq(billingProviderEvents.provider, provider), eq(billingProviderEvents.externalEventId, externalEventId)))
  }
  async appendAudit(event: BillingAuditEvent) {
    await this.db.insert(billingAuditEvents).values({ ...event, createdAt: new Date(event.createdAt) })
    return event
  }
  async listAudit(scope: BillingScope, limit = 30) {
    const rows = await this.db.select().from(billingAuditEvents).where(and(eq(billingAuditEvents.tenantId, scope.tenantId), eq(billingAuditEvents.workspaceId, scope.workspaceId))).orderBy(desc(billingAuditEvents.createdAt)).limit(limit)
    return rows.map(row => auditFromRow(row))
  }
}

class ReplitBillingStore implements BillingStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase
  constructor(client: postgres.Sql) { this.db = drizzlePostgres(client) }

  async getCustomer(scope: BillingScope, provider: BillingProviderId) {
    const rows = await this.db.select().from(replitBillingCustomers).where(and(eq(replitBillingCustomers.tenantId, scope.tenantId), eq(replitBillingCustomers.workspaceId, scope.workspaceId), eq(replitBillingCustomers.provider, provider))).limit(1)
    return rows[0] ? customerFromRow(rows[0]) : null
  }
  async findCustomer(provider: BillingProviderId, externalCustomerId: string) {
    const rows = await this.db.select().from(replitBillingCustomers).where(and(eq(replitBillingCustomers.provider, provider), eq(replitBillingCustomers.externalCustomerId, externalCustomerId))).limit(1)
    return rows[0] ? customerFromRow(rows[0]) : null
  }
  async putCustomer(customer: BillingCustomer) {
    await this.db.insert(replitBillingCustomers).values({ ...customer, createdAt: new Date(customer.createdAt), updatedAt: new Date(customer.updatedAt) }).onConflictDoUpdate({ target: [replitBillingCustomers.provider, replitBillingCustomers.externalCustomerId], set: { email: customer.email, updatedAt: new Date(customer.updatedAt) } })
    return customer
  }
  async findSubscription(provider: BillingProviderId, externalSubscriptionId: string) {
    const rows = await this.db.select().from(replitBillingSubscriptions).where(and(eq(replitBillingSubscriptions.provider, provider), eq(replitBillingSubscriptions.externalSubscriptionId, externalSubscriptionId))).limit(1)
    return rows[0] ? subscriptionFromRow(rows[0]) : null
  }
  async putSubscription(subscription: BillingSubscription) {
    const values = { ...subscription, currentPeriodStart: date(subscription.currentPeriodStart), currentPeriodEnd: date(subscription.currentPeriodEnd), reconciledAt: date(subscription.reconciledAt), createdAt: new Date(subscription.createdAt), updatedAt: new Date(subscription.updatedAt) }
    const { id: _id, createdAt: _createdAt, ...updates } = values
    await this.db.insert(replitBillingSubscriptions).values(values).onConflictDoUpdate({ target: [replitBillingSubscriptions.provider, replitBillingSubscriptions.externalSubscriptionId], set: updates })
    return subscription
  }
  async listSubscriptions(scope: BillingScope) {
    const rows = await this.db.select().from(replitBillingSubscriptions).where(and(eq(replitBillingSubscriptions.tenantId, scope.tenantId), eq(replitBillingSubscriptions.workspaceId, scope.workspaceId))).orderBy(desc(replitBillingSubscriptions.updatedAt))
    return rows.map(row => subscriptionFromRow(row))
  }
  async putInvoice(invoice: BillingInvoice) {
    const values = { ...invoice, periodStart: date(invoice.periodStart), periodEnd: date(invoice.periodEnd), createdAt: new Date(invoice.createdAt), updatedAt: new Date(invoice.updatedAt) }
    const { id: _id, createdAt: _createdAt, ...updates } = values
    await this.db.insert(replitBillingInvoices).values(values).onConflictDoUpdate({ target: [replitBillingInvoices.provider, replitBillingInvoices.externalInvoiceId], set: updates })
    return invoice
  }
  async listInvoices(scope: BillingScope) {
    const rows = await this.db.select().from(replitBillingInvoices).where(and(eq(replitBillingInvoices.tenantId, scope.tenantId), eq(replitBillingInvoices.workspaceId, scope.workspaceId))).orderBy(desc(replitBillingInvoices.updatedAt))
    return rows.map(row => invoiceFromRow(row))
  }
  async getEntitlement(scope: BillingScope) {
    const rows = await this.db.select().from(replitBillingEntitlements).where(and(eq(replitBillingEntitlements.tenantId, scope.tenantId), eq(replitBillingEntitlements.workspaceId, scope.workspaceId))).limit(1)
    return rows[0] ? entitlementFromRow(rows[0]) : null
  }
  async putEntitlement(entitlement: BillingEntitlement) {
    await this.db.insert(replitBillingEntitlements).values({ ...entitlement, updatedAt: new Date(entitlement.updatedAt) }).onConflictDoUpdate({ target: [replitBillingEntitlements.tenantId, replitBillingEntitlements.workspaceId], set: { state: entitlement.state, reason: entitlement.reason, planKey: entitlement.planKey, externalSubscriptionId: entitlement.externalSubscriptionId, sourceEventId: entitlement.sourceEventId, updatedAt: new Date(entitlement.updatedAt) } })
    return entitlement
  }
  async recordEvent(event: BillingProviderEvent) {
    try {
      await this.db.insert(replitBillingProviderEvents).values({ ...event, receivedAt: new Date(event.receivedAt), processedAt: date(event.processedAt) })
      return { event, duplicate: false }
    } catch (error) {
      if (!duplicateError(error)) throw error
      const rows = await this.db.select().from(replitBillingProviderEvents).where(and(eq(replitBillingProviderEvents.provider, event.provider), eq(replitBillingProviderEvents.externalEventId, event.externalEventId))).limit(1)
      if (!rows[0]) throw error
      const existing = eventFromRow(rows[0])
      if (existing.payloadSha256 !== event.payloadSha256) throw new Error('billing_event_hash_conflict')
      if (!retryableEvent(existing)) return { event: existing, duplicate: true }
      const retry = eventForRetry(existing, event)
      await this.db.update(replitBillingProviderEvents).set({
        tenantId: retry.tenantId, workspaceId: retry.workspaceId, processingState: 'received',
        evidence: retry.evidence, receivedAt: new Date(retry.receivedAt), processedAt: null,
      }).where(and(eq(replitBillingProviderEvents.provider, event.provider), eq(replitBillingProviderEvents.externalEventId, event.externalEventId)))
      return { event: retry, duplicate: false }
    }
  }
  async markEvent(provider: BillingProviderId, externalEventId: string, processingState: BillingProviderEvent['processingState']) {
    await this.db.update(replitBillingProviderEvents).set({ processingState, processedAt: new Date() }).where(and(eq(replitBillingProviderEvents.provider, provider), eq(replitBillingProviderEvents.externalEventId, externalEventId)))
  }
  async appendAudit(event: BillingAuditEvent) {
    await this.db.insert(replitBillingAuditEvents).values({ ...event, createdAt: new Date(event.createdAt) })
    return event
  }
  async listAudit(scope: BillingScope, limit = 30) {
    const rows = await this.db.select().from(replitBillingAuditEvents).where(and(eq(replitBillingAuditEvents.tenantId, scope.tenantId), eq(replitBillingAuditEvents.workspaceId, scope.workspaceId))).orderBy(desc(replitBillingAuditEvents.createdAt)).limit(limit)
    return rows.map(row => auditFromRow(row))
  }
}

const persistentStores = new Map<string, BillingStore>()

export function createBillingStore(): BillingStore {
  const persistence = process.env.BILLING_PERSISTENCE || 'auto'
  const url = process.env.DATABASE_URL || process.env.DEV_DATABASE_URL || ''
  if (persistence === 'memory' || (!url && process.env.NODE_ENV !== 'production')) {
    if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('billing_persistent_store_required')
    return previewStore
  }
  if (!url) throw new Error('DATABASE_URL is required for billing persistence')
  const key = `${persistence}:${url}`
  const existing = persistentStores.get(key)
  if (existing) return existing
  const store = persistence === 'postgres' || url.startsWith('postgres://') || url.startsWith('postgresql://')
    ? new ReplitBillingStore(postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false }))
    : new MysqlBillingStore(createPool({ uri: url, connectionLimit: 5, enableKeepAlive: true }))
  persistentStores.set(key, store)
  return store
}
