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
  /** Creates or updates the profile of exactly this tenant workspace. A profile row
   * that belongs to another tenant workspace is never changed. */
  putProfile: (profile: OrganizationProfile) => Promise<void>
  listEvents: (tenantId: string, workspaceId: string) => Promise<OrganizationMemoryEvent[]>
  appendEvent: (tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) => Promise<OrganizationMemoryEvent>
  appendEventOnce: (tenantId: string, workspaceId: string, originKey: string, input: OrganizationMemoryEventInput) => Promise<OrganizationMemoryEvent>
}

const provenanceKey = '_spineMemoryProvenance'
const digestPattern = /^sha256:[a-f0-9]{64}$/
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const digest = (value: unknown) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.entries(value as Record<string, unknown>).filter(([, child]) => child !== undefined).sort(([left], [right]) => left.localeCompare(right)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`
}
function timestamp(value: string) {
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime())) throw new Error('organization_memory_timestamp_invalid')
  // MySQL's existing TIMESTAMP column stores whole seconds. Both adapters hash
  // that common precision; the historical planHash algorithm remains untouched.
  return new Date(Math.floor(parsed.getTime() / 1000) * 1000).toISOString()
}
function validateInput(input: OrganizationMemoryEventInput) {
  if (!isObject(input.payload) || Object.hasOwn(input.payload, provenanceKey) || Object.hasOwn(input, 'eventHash') || Object.hasOwn(input, 'originEventId')) throw new Error('organization_memory_provenance_reserved')
  if (input.approvedPlanHash !== undefined && !digestPattern.test(input.approvedPlanHash)) throw new Error('organization_memory_approved_plan_invalid')
  // An owner marks personal memory. It is a trimmed principal identifier and only valid on User scope.
  const owner: unknown = input.payload.ownerPrincipalId
  if (owner !== undefined && (typeof owner !== 'string' || !owner || owner !== owner.trim() || owner.length > 128 || input.payload.scope !== 'User')) throw new Error('organization_memory_owner_invalid')
}
function originId(tenantId: string, workspaceId: string, originKey: string) {
  if (typeof originKey !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/.test(originKey)) throw new Error('organization_memory_origin_invalid')
  return `evt_${createHash('sha256').update(JSON.stringify([tenantId, workspaceId, originKey])).digest('hex')}`
}
function eventHashFor(tenantId: string, workspaceId: string, event: OrganizationMemoryEvent) {
  return digest({
    version: 'spine-memory-event.v1', tenantId, workspaceId,
    id: event.id, revision: event.revision, eventType: event.eventType, providerId: event.providerId,
    connectionId: event.connectionId, evidence: event.evidence, correlationId: event.correlationId,
    planHash: event.planHash, approvedPlanHash: event.approvedPlanHash ?? null, originEventId: event.originEventId ?? null,
    occurredAt: timestamp(event.occurredAt), payload: JSON.parse(canonical(event.payload)),
  })
}
function eventWithRevision(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput, revision: number, originKey?: string): OrganizationMemoryEvent {
  validateInput(input)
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
  const event: OrganizationMemoryEvent = { ...input, id: originKey ? originId(tenantId, workspaceId, originKey) : `evt_${randomUUID()}`, revision, occurredAt, planHash, ...(originKey ? { originEventId: originKey } : {}) }
  return { ...event, eventHash: eventHashFor(tenantId, workspaceId, event) }
}

function storedPayload(event: OrganizationMemoryEvent) {
  return { ...event.payload, [provenanceKey]: { version: 1, eventHash: event.eventHash, ...(event.approvedPlanHash ? { approvedPlanHash: event.approvedPlanHash } : {}), ...(event.originEventId ? { originEventId: event.originEventId } : {}) } }
}

type StoredEventRow = { id: string; revision: number; eventType: string; providerId: string; connectionId: string; evidence: string; correlationId: string; planHash: string; occurredAt: unknown; payload: unknown }
function restoredEvent(row: StoredEventRow, tenantId: string, workspaceId: string): OrganizationMemoryEvent {
  const raw: unknown = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
  if (!isObject(raw)) throw new Error('organization_memory_provenance_invalid')
  const payload = { ...raw }
  const metadata = payload[provenanceKey]
  const hasMetadata = Object.hasOwn(payload, provenanceKey)
  delete payload[provenanceKey]
  const event: OrganizationMemoryEvent = {
    id: row.id, revision: row.revision, eventType: row.eventType as OrganizationMemoryEvent['eventType'],
    providerId: row.providerId, connectionId: row.connectionId, evidence: row.evidence as OrganizationMemoryEvent['evidence'],
    correlationId: row.correlationId, planHash: row.planHash, occurredAt: iso(row.occurredAt), payload: payload as OrganizationMemoryEvent['payload'],
  }
  if (!hasMetadata) return event // Legacy approval provenance is unknown, never inferred.
  if (!isObject(metadata) || metadata.version !== 1 || Object.keys(metadata).some(key => !['version', 'eventHash', 'approvedPlanHash', 'originEventId'].includes(key)) ||
    typeof metadata.eventHash !== 'string' || !digestPattern.test(metadata.eventHash) ||
    (metadata.approvedPlanHash !== undefined && (typeof metadata.approvedPlanHash !== 'string' || !digestPattern.test(metadata.approvedPlanHash))) ||
    (metadata.originEventId !== undefined && (typeof metadata.originEventId !== 'string' || originId(tenantId, workspaceId, metadata.originEventId) !== event.id))) throw new Error('organization_memory_provenance_invalid')
  const restored = { ...event, eventHash: metadata.eventHash, ...(typeof metadata.approvedPlanHash === 'string' ? { approvedPlanHash: metadata.approvedPlanHash } : {}), ...(typeof metadata.originEventId === 'string' ? { originEventId: metadata.originEventId } : {}) }
  if (restored.eventHash !== eventHashFor(tenantId, workspaceId, restored)) throw new Error('organization_memory_provenance_invalid')
  return restored
}

function existingOrigin(events: OrganizationMemoryEvent[], tenantId: string, workspaceId: string, originKey: string, input: OrganizationMemoryEventInput) {
  validateInput(input)
  const id = originId(tenantId, workspaceId, originKey)
  const existing = events.find(event => event.id === id)
  if (!existing) return null
  const meaning = (event: OrganizationMemoryEventInput) => ({ eventType: event.eventType, providerId: event.providerId, connectionId: event.connectionId, evidence: event.evidence, correlationId: event.correlationId, approvedPlanHash: event.approvedPlanHash ?? null, payload: event.payload })
  if (existing.originEventId !== originKey || canonical(meaning(existing)) !== canonical(meaning(input)) || (input.occurredAt !== undefined && timestamp(input.occurredAt) !== timestamp(existing.occurredAt))) throw new Error('organization_memory_origin_conflict')
  return structuredClone(existing)
}

function iso(value: unknown) {
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

const profileText = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
/** Rejects values the organization_profiles columns cannot hold. */
function validateProfile(profile: OrganizationProfile) {
  if (!profileText(profile.tenantId, 64) || !profileText(profile.workspaceId, 64) || !profileText(profile.organization, 160) ||
      !['product', 'service', 'hybrid'].includes(profile.businessModel) || !profileText(profile.industry, 120) || !profileText(profile.role, 96) ||
      !Array.isArray(profile.objectives) || !Array.isArray(profile.applications)) throw new Error('organization_profile_invalid')
}
/** The seed convention: one profile row per tenant workspace, keyed `tenant:workspace`. */
export function organizationProfileId(scope: { tenantId: string; workspaceId: string }) {
  return `${scope.tenantId}:${scope.workspaceId}`
}

type ProfileQuery = (sql: string, params: readonly unknown[]) => Promise<Record<string, unknown>[]>
/**
 * PostgreSQL profile writer. It updates only rows whose tenant and workspace
 * equal the profile's, and inserts the seed-keyed row otherwise. An id already
 * held by another tenant workspace makes the insert a no-op and the write fails
 * with organization_profile_scope_conflict.
 */
export async function writeOrganizationProfile(query: ProfileQuery, profile: OrganizationProfile) {
  validateProfile(profile)
  const values = [profile.organization, profile.businessModel, profile.industry, profile.role, JSON.stringify(profile.objectives), JSON.stringify(profile.applications)]
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const updated = await query(`UPDATE organization_profiles SET organization = $3, business_model = $4, industry = $5, role = $6, objectives = $7::jsonb, applications = $8::jsonb, updated_at = CURRENT_TIMESTAMP
      WHERE tenant_id = $1 AND workspace_id = $2 RETURNING id`, [profile.tenantId, profile.workspaceId, ...values])
    if (updated.length) return
    const inserted = await query(`INSERT INTO organization_profiles (id, tenant_id, workspace_id, organization, business_model, industry, role, objectives, applications)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb) ON CONFLICT DO NOTHING RETURNING id`, [organizationProfileId(profile), profile.tenantId, profile.workspaceId, ...values])
    if (inserted.length) return
  }
  throw new Error('organization_profile_scope_conflict')
}

class MemoryOrganizationMemoryStore implements OrganizationMemoryStore {
  readonly kind = 'memory' as const
  private profiles = new Map<string, OrganizationProfile>()
  private events = new Map<string, OrganizationMemoryEvent[]>()
  private writes = new Map<string, Promise<void>>()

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

  async putProfile(profile: OrganizationProfile) {
    validateProfile(profile)
    this.profiles.set(`${profile.tenantId}:${profile.workspaceId}`, structuredClone(profile))
  }

  async listEvents(tenantId: string, workspaceId: string) {
    await this.getProfile(tenantId, workspaceId)
    return (this.events.get(`${tenantId}:${workspaceId}`) ?? []).map(event => structuredClone(event))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input)
  }

  async appendEventOnce(tenantId: string, workspaceId: string, originKey: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input, originKey)
  }

  private async append(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput, originKey?: string) {
    input = structuredClone(input)
    const scope = JSON.stringify([tenantId, workspaceId])
    const previous = this.writes.get(scope) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    this.writes.set(scope, gate)
    await previous
    try {
      const current = await this.listEvents(tenantId, workspaceId)
      const existing = originKey === undefined ? null : existingOrigin(current, tenantId, workspaceId, originKey, input)
      if (existing) return existing
      const event = eventWithRevision(tenantId, workspaceId, input, Math.max(0, ...current.map(item => item.revision)) + 1, originKey)
      this.events.set(`${tenantId}:${workspaceId}`, [...current, event])
      return structuredClone(event)
    } finally {
      release()
      if (this.writes.get(scope) === gate) this.writes.delete(scope)
    }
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

  // Legacy MySQL adapter: the scope check precedes the write; it is not a PostgreSQL migration path.
  async putProfile(profile: OrganizationProfile) {
    validateProfile(profile)
    const values = { organization: profile.organization, businessModel: profile.businessModel, industry: profile.industry, role: profile.role, objectives: profile.objectives, applications: profile.applications }
    const scope = and(eq(organizationProfiles.tenantId, profile.tenantId), eq(organizationProfiles.workspaceId, profile.workspaceId))
    const existing = await this.db.select({ id: organizationProfiles.id }).from(organizationProfiles).where(scope).limit(1)
    if (existing[0]) {
      await this.db.update(organizationProfiles).set(values).where(and(eq(organizationProfiles.id, existing[0].id), scope))
      return
    }
    const id = organizationProfileId(profile)
    if ((await this.db.select({ id: organizationProfiles.id }).from(organizationProfiles).where(eq(organizationProfiles.id, id)).limit(1))[0]) throw new Error('organization_profile_scope_conflict')
    await this.db.insert(organizationProfiles).values({ id, tenantId: profile.tenantId, workspaceId: profile.workspaceId, ...values })
  }

  async listEvents(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(organizationMemoryEvents).where(and(eq(organizationMemoryEvents.tenantId, tenantId), eq(organizationMemoryEvents.workspaceId, workspaceId))).orderBy(asc(organizationMemoryEvents.revision))
    return rows.map(row => restoredEvent(row, tenantId, workspaceId))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input)
  }

  async appendEventOnce(tenantId: string, workspaceId: string, originKey: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input, originKey)
  }

  private async append(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput, originKey?: string) {
    input = structuredClone(input)
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.listEvents(tenantId, workspaceId)
      const existing = originKey === undefined ? null : existingOrigin(current, tenantId, workspaceId, originKey, input)
      if (existing) return existing
      const event = eventWithRevision(tenantId, workspaceId, input, Math.max(0, ...current.map(item => item.revision)) + 1, originKey)
      // Persist the exact precision used by eventHashFor. A TIMESTAMP(0)
      // engine may otherwise round .500+ into a different second.
      const occurredAt = timestamp(event.occurredAt)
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
          payload: storedPayload(event),
          occurredAt: new Date(occurredAt),
        })
        return { ...event, occurredAt }
      } catch (error) {
        lastError = error
        if (!isRevisionConflict(error)) throw error
        if (originKey !== undefined) {
          const winner = existingOrigin(await this.listEvents(tenantId, workspaceId), tenantId, workspaceId, originKey, input)
          if (winner) return winner
        }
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
  private readonly client: postgres.Sql

  constructor(client: postgres.Sql) {
    this.client = client
    this.db = drizzlePostgres(client)
  }

  async putProfile(profile: OrganizationProfile) {
    await writeOrganizationProfile(async (sql, params) => await this.client.unsafe(sql, params as never[]) as unknown as Record<string, unknown>[], profile)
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
    return rows.map(row => restoredEvent(row, tenantId, workspaceId))
  }

  async appendEvent(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input)
  }

  async appendEventOnce(tenantId: string, workspaceId: string, originKey: string, input: OrganizationMemoryEventInput) {
    return this.append(tenantId, workspaceId, input, originKey)
  }

  private async append(tenantId: string, workspaceId: string, input: OrganizationMemoryEventInput, originKey?: string) {
    input = structuredClone(input)
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.listEvents(tenantId, workspaceId)
      const existing = originKey === undefined ? null : existingOrigin(current, tenantId, workspaceId, originKey, input)
      if (existing) return existing
      const event = eventWithRevision(tenantId, workspaceId, input, Math.max(0, ...current.map(item => item.revision)) + 1, originKey)
      // Persist the exact precision used by eventHashFor. A TIMESTAMP(0)
      // engine may otherwise round .500+ into a different second.
      const occurredAt = timestamp(event.occurredAt)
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
          payload: storedPayload(event),
          occurredAt: new Date(occurredAt),
        })
        return { ...event, occurredAt }
      } catch (error) {
        lastError = error
        if (!isRevisionConflict(error)) throw error
        if (originKey !== undefined) {
          const winner = existingOrigin(await this.listEvents(tenantId, workspaceId), tenantId, workspaceId, originKey, input)
          if (winner) return winner
        }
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
