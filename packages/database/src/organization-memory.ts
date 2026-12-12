import { createHash, randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { customerZeroOrganizationEvents, customerZeroOrganizationProfile, developmentOrganizationEvents, developmentOrganizationProfile } from '../../../contracts/organization-memory-seed'
import type { OrganizationMemoryEvent, OrganizationMemoryEventInput, OrganizationProfile } from '../../../contracts/organization-memory'
import { organizationMemoryEvents, organizationProfiles } from './schema'
import { replitOrganizationMemoryEvents, replitOrganizationProfiles } from './replit-schema'

export type OrganizationMemoryStoreKind = 'memory' | 'mysql' | 'postgres'

export type OrganizationMemoryStore = {
  kind: OrganizationMemoryStoreKind
  getProfile: (tenantId: string, workspaceId: string) => Promise<OrganizationProfile>
  listEvents: (tenantId: string, workspaceId: string) => Promise<OrganizationMemoryEvent[]>
  appendEvent: (tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) => Promise<OrganizationMemoryEvent>
}

function eventWithRevision(input: OrganizationMemoryEventInput, revision: number): OrganizationMemoryEvent {
  const occurredAt = input.occurredAt ?? new Date().toISOString()
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify({
    revision,
    eventType: input.eventType,
    providerId: input.providerId,
    connectionId: input.connectionId,
    correlationId: input.correlationId,
    payload: input.payload,
    occurredAt,
  })).digest('hex')}`
  return { ...input, id: `evt_${randomUUID()}`, revision, occurredAt, planHash }
}

function iso(value: unknown) {
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

class MemoryOrganizationMemoryStore implements OrganizationMemoryStore {
  readonly kind = 'memory' as const
  private profiles = new Map<string, OrganizationProfile>()
  private events = new Map<string, OrganizationMemoryEvent[]>()

  constructor() {
    this.reset()
  }

  reset() {
    this.profiles = new Map([
      [`${developmentOrganizationProfile.tenantId}:${developmentOrganizationProfile.workspaceId}`, developmentOrganizationProfile],
      [`${customerZeroOrganizationProfile.tenantId}:${customerZeroOrganizationProfile.workspaceId}`, customerZeroOrganizationProfile],
    ])
    this.events = new Map([
      [`${developmentOrganizationProfile.tenantId}:${developmentOrganizationProfile.workspaceId}`, developmentOrganizationEvents.map(event => ({ ...event, payload: { ...event.payload } }))],
      [`${customerZeroOrganizationProfile.tenantId}:${customerZeroOrganizationProfile.workspaceId}`, customerZeroOrganizationEvents.map(event => ({ ...event, payload: { ...event.payload } }))],
    ])
  }

  async getProfile(tenantId: string, workspaceId: string) {
    const profile = this.profiles.get(`${tenantId}:${workspaceId}`)
    if (!profile) throw new Error('organization_profile_not_found')
    return structuredClone(profile)
  }

  async listEvents(tenantId: string, workspaceId: string) {
    await this.getProfile(tenantId, workspaceId)
    return (this.events.get(`${tenantId}:${workspaceId}`) ?? []).map(event => structuredClone(event))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    const current = await this.listEvents(tenantId, workspaceId)
    const event = eventWithRevision(input, Math.max(0, ...current.map(item => item.revision)) + 1)
    this.events.set(`${tenantId}:${workspaceId}`, [...current, event])
    return structuredClone(event)
  }
}

class MysqlOrganizationMemoryStore implements OrganizationMemoryStore {
  readonly kind = 'mysql' as const
  private readonly db: MySql2Database

  constructor(pool: Pool) {
    this.db = drizzleMysql(pool)
  }

  async getProfile(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(organizationProfiles).where(and(eq(organizationProfiles.tenantId, tenantId), eq(organizationProfiles.workspaceId, workspaceId))).limit(1)
    const row = rows[0]
    if (!row) throw new Error('organization_profile_not_found')
    return {
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      organization: row.organization,
      businessModel: row.businessModel as OrganizationProfile['businessModel'],
      industry: row.industry,
      role: row.role,
      objectives: row.objectives as OrganizationProfile['objectives'],
      applications: row.applications as OrganizationProfile['applications'],
    }
  }

  async listEvents(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(organizationMemoryEvents).where(and(eq(organizationMemoryEvents.tenantId, tenantId), eq(organizationMemoryEvents.workspaceId, workspaceId))).orderBy(asc(organizationMemoryEvents.revision))
    return rows.map(row => ({
      id: row.id,
      revision: row.revision,
      eventType: row.eventType as OrganizationMemoryEvent['eventType'],
      providerId: row.providerId,
      connectionId: row.connectionId,
      evidence: row.evidence as OrganizationMemoryEvent['evidence'],
      correlationId: row.correlationId,
      planHash: row.planHash,
      occurredAt: iso(row.occurredAt),
      payload: row.payload as OrganizationMemoryEvent['payload'],
    }))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.listEvents(tenantId, workspaceId)
      const event = eventWithRevision(input, Math.max(0, ...current.map(item => item.revision)) + 1)
      try {
        await this.db.insert(organizationMemoryEvents).values({
          id: event.id,
          tenantId,
          workspaceId,
          revision: event.revision,
          eventType: event.eventType,
          providerId: event.providerId,
          connectionId: event.connectionId,
          evidence: event.evidence,
          correlationId: event.correlationId,
          planHash: event.planHash,
          payload: event.payload,
          occurredAt: new Date(event.occurredAt),
        })
        return event
      } catch (error) {
        lastError = error
        if (!isRevisionConflict(error)) throw error
      }
    }
    throw lastError
  }
}

const sharedMemoryStore = new MemoryOrganizationMemoryStore()

export function resetOrganizationMemoryPreview() {
  sharedMemoryStore.reset()
}

class ReplitOrganizationMemoryStore implements OrganizationMemoryStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase

  constructor(client: postgres.Sql) {
    this.db = drizzlePostgres(client)
  }

  async getProfile(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitOrganizationProfiles).where(and(eq(replitOrganizationProfiles.tenantId, tenantId), eq(replitOrganizationProfiles.workspaceId, workspaceId))).limit(1)
    const row = rows[0]
    if (!row) throw new Error('organization_profile_not_found')
    return {
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      organization: row.organization,
      businessModel: row.businessModel as OrganizationProfile['businessModel'],
      industry: row.industry,
      role: row.role,
      objectives: row.objectives as OrganizationProfile['objectives'],
      applications: row.applications as OrganizationProfile['applications'],
    }
  }

  async listEvents(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitOrganizationMemoryEvents).where(and(eq(replitOrganizationMemoryEvents.tenantId, tenantId), eq(replitOrganizationMemoryEvents.workspaceId, workspaceId))).orderBy(asc(replitOrganizationMemoryEvents.revision))
    return rows.map(row => ({
      id: row.id,
      revision: row.revision,
      eventType: row.eventType as OrganizationMemoryEvent['eventType'],
      providerId: row.providerId,
      connectionId: row.connectionId,
      evidence: row.evidence as OrganizationMemoryEvent['evidence'],
      correlationId: row.correlationId,
      planHash: row.planHash,
      occurredAt: iso(row.occurredAt),
      payload: row.payload as OrganizationMemoryEvent['payload'],
    }))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.listEvents(tenantId, workspaceId)
      const event = eventWithRevision(input, Math.max(0, ...current.map(item => item.revision)) + 1)
      try {
        await this.db.insert(replitOrganizationMemoryEvents).values({
          id: event.id,
          tenantId,
          workspaceId,
          revision: event.revision,
          eventType: event.eventType,
          providerId: event.providerId,
          connectionId: event.connectionId,
          evidence: event.evidence,
          correlationId: event.correlationId,
          planHash: event.planHash,
          payload: event.payload,
          occurredAt: new Date(event.occurredAt),
        })
        return event
      } catch (error) {
        lastError = error
        if (!isRevisionConflict(error)) throw error
      }
    }
    throw lastError
  }
}

const persistentStores = new Map<string, OrganizationMemoryStore>()
const isRevisionConflict = (error: unknown) => ['1062', '23505', 'ER_DUP_ENTRY'].includes(String((error as { code?: string })?.code ?? '')) || /duplicate key|duplicate entry/i.test(error instanceof Error ? error.message : String(error))

export function createOrganizationMemoryStore(): OrganizationMemoryStore {
  const persistence = process.env.ORGANIZATION_MEMORY_PERSISTENCE || 'auto'
  const url = process.env.DATABASE_URL || process.env.DEV_DATABASE_URL || ''
  if (persistence === 'memory' || (!url && process.env.NODE_ENV !== 'production')) {
    if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('organization_memory_persistent_store_required')
    return sharedMemoryStore
  }
  if (!url) throw new Error('DATABASE_URL is required for organization memory persistence')
  const key = `${persistence}:${url}`
  const existing = persistentStores.get(key)
  if (existing) return existing
  let store: OrganizationMemoryStore
  if (persistence === 'postgres' || url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const client = postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false })
    store = new ReplitOrganizationMemoryStore(client)
  } else {
    store = new MysqlOrganizationMemoryStore(createPool({ uri: url, connectionLimit: 5, enableKeepAlive: true }))
  }
  persistentStores.set(key, store)
  return store
}
