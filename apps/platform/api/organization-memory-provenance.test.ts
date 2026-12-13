import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { getTableName, type SQL } from 'drizzle-orm'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import { developmentOrganizationEvents, developmentOrganizationProfile } from '../../../contracts/organization-memory-seed'
import type { OrganizationMemoryEventInput } from '../../../contracts/organization-memory'
import { createOrganizationMemoryStore, resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { getOrganizationMemoryProjection } from './services/organization-memory'
import { customerZeroTenantId } from '../../../contracts/customer-zero-blueprint'

type Row = Record<string, any>
type SqlFixture = { dialect: 'mysql' | 'postgres'; rows: Row[]; profiles: Row[]; inserts: number; insertedTimestamps: string[] }
const fixtures = vi.hoisted(() => new Map<string, SqlFixture>())

// These are isolated Drizzle/driver fixtures, not database connections. The real
// adapters still choose columns, serialize payloads, restore events and retry.
vi.mock('mysql2/promise', () => ({ createPool: (options: { uri: string }) => ({ fixtureUrl: options.uri }) }))
vi.mock('../../../packages/database/node_modules/postgres/src/index.js', () => ({ default: (url: string) => ({ fixtureUrl: url }) }))
vi.mock('drizzle-orm/mysql2', () => ({ drizzle: (client: { fixtureUrl: string }) => fixtureDatabase(client.fixtureUrl) }))
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: (client: { fixtureUrl: string }) => fixtureDatabase(client.fixtureUrl) }))

function fixtureDatabase(url: string) {
  const fixture = fixtures.get(url)
  if (!fixture) throw new Error('unregistered_sql_fixture')
  return {
    select: () => ({ from: (table: Parameters<typeof getTableName>[0]) => ({ where: (condition: SQL) => {
      const [tenantId, workspaceId] = new MySqlDialect().sqlToQuery(condition).params
      const selected = () => (getTableName(table) === 'organization_profiles' ? fixture.profiles : fixture.rows)
        .filter(row => row.tenantId === tenantId && row.workspaceId === workspaceId)
        .map(row => {
          const clone = structuredClone(row)
          if ('payloadJson' in clone) {
            clone.payload = fixture.dialect === 'mysql' ? clone.payloadJson : JSON.parse(clone.payloadJson)
            delete clone.payloadJson
          }
          return clone
        })
      return { orderBy: async () => selected().sort((left, right) => left.revision - right.revision), limit: async (limit: number) => selected().slice(0, limit) }
    } }) }),
    insert: (table: Parameters<typeof getTableName>[0]) => ({ values: async (row: Row) => {
      expect(getTableName(table)).toBe('organization_memory_events')
      expect(Object.keys(row).sort()).toEqual(['connectionId', 'correlationId', 'eventType', 'evidence', 'id', 'occurredAt', 'payload', 'planHash', 'providerId', 'revision', 'tenantId', 'workspaceId'].sort())
      if (fixture.rows.some(existing => existing.id === row.id || (existing.tenantId === row.tenantId && existing.workspaceId === row.workspaceId && existing.revision === row.revision))) {
        throw Object.assign(new Error('duplicate key fixture'), { code: fixture.dialect === 'mysql' ? 'ER_DUP_ENTRY' : '23505' })
      }
      fixture.inserts++
      fixture.insertedTimestamps.push(row.occurredAt.toISOString())
      const { payload, ...rest } = row
      // TIMESTAMP(0) can round a fractional input up; the adapter must submit the
      // exact whole-second value it hashes rather than rely on engine coercion.
      const occurredAt = fixture.dialect === 'mysql' ? new Date(Math.round(row.occurredAt.getTime() / 1000) * 1000) : new Date(row.occurredAt)
      fixture.rows.push({ ...structuredClone(rest), occurredAt, payloadJson: JSON.stringify(payload) })
    } }),
  }
}

const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
const approvedPlanHash = `sha256:${'a'.repeat(64)}`
const origin = `${approvedPlanHash}:projection`
const input = (): OrganizationMemoryEventInput => ({
  eventType: 'connector.readback', providerId: 'salesforce', connectionId: 'conn_salesforce_revenue', evidence: 'development_sample',
  correlationId: 'corr-provenance-fixture', planHash: approvedPlanHash, approvedPlanHash,
  occurredAt: '2026-12-13T12:34:56.123Z', payload: { name: 'Salesforce fixture', scope: 'Workspace', state: 'readback_sample', readback: 'matched_sample', dispatched: true },
})

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('REPLIT_DEPLOYMENT', '0')
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('DEV_DATABASE_URL', '')
  vi.stubEnv('ORGANIZATION_MEMORY_PERSISTENCE', 'memory')
  resetOrganizationMemoryPreview()
  fixtures.clear()
})
afterEach(() => vi.unstubAllEnvs())

describe('organization memory approval provenance in memory', () => {
  it('preserves the explicit approved plan through event storage and the current projection', async () => {
    const store = createOrganizationMemoryStore()
    const event = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())
    const listed = (await store.listEvents(scope.tenantId, scope.workspaceId)).find(item => item.id === event.id)
    expect(listed).toEqual(event)
    expect(event.approvedPlanHash).toBe(approvedPlanHash)
    expect(event.originEventId).toBe(origin)
    expect(event.eventHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(event.planHash).not.toBe(approvedPlanHash)
    expect(event.eventHash).not.toBe(event.planHash)
    const legacyHash = `sha256:${createHash('sha256').update(JSON.stringify({ revision: event.revision, eventType: event.eventType, providerId: event.providerId, connectionId: event.connectionId, correlationId: event.correlationId, payload: event.payload, occurredAt: event.occurredAt })).digest('hex')}`
    expect(event.planHash).toBe(legacyHash)
    const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)
    expect(projection.recentEvents[0]).toEqual(event)
    expect(projection.connectors.find(connector => connector.connectionId === event.connectionId)).toMatchObject({ approvedPlanHash, eventHash: event.eventHash, originEventId: origin, revision: event.revision })
  })

  it('does not infer approval or an event digest from historical labels or new unapproved events', async () => {
    const store = createOrganizationMemoryStore()
    const historical = await store.listEvents(scope.tenantId, scope.workspaceId)
    expect(historical).toEqual(developmentOrganizationEvents)
    expect(historical.every(event => event.approvedPlanHash === undefined && event.eventHash === undefined)).toBe(true)
    const unapproved = input()
    delete unapproved.approvedPlanHash
    const event = await store.appendEvent(scope.tenantId, scope.workspaceId, unapproved)
    expect(event.approvedPlanHash).toBeUndefined()
    expect(event.eventHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect((await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)).connectors.find(connector => connector.connectionId === event.connectionId)?.approvedPlanHash).toBeUndefined()
  })

  it('keeps committed event data independent of later caller mutation', async () => {
    const store = createOrganizationMemoryStore()
    const supplied = input()
    supplied.payload.evidenceRefs = ['fixture-evidence']
    const pending = store.appendEvent(scope.tenantId, scope.workspaceId, supplied)
    supplied.payload.name = 'Changed after append'
    supplied.payload.evidenceRefs.push('changed-after-append')
    const event = await pending
    expect(event.payload.name).toBe('Salesforce fixture')
    expect(event.payload.evidenceRefs).toEqual(['fixture-evidence'])
    expect((await store.listEvents(scope.tenantId, scope.workspaceId)).find(item => item.id === event.id)).toEqual(event)
  })

  it('returns one immutable event for concurrent append-once calls and rejects conflicting replay', async () => {
    const store = createOrganizationMemoryStore()
    const results = await Promise.all(Array.from({ length: 8 }, () => store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())))
    expect(new Set(results.map(event => event.id)).size).toBe(1)
    expect(new Set(results.map(event => event.eventHash)).size).toBe(1)
    expect((await store.listEvents(scope.tenantId, scope.workspaceId)).length).toBe(developmentOrganizationEvents.length + 1)
    for (const changed of [
      { ...input(), approvedPlanHash: `sha256:${'b'.repeat(64)}` },
      { ...input(), correlationId: 'different-correlation' },
      { ...input(), payload: { ...input().payload, dispatched: false } },
      { ...input(), occurredAt: '2026-12-13T12:34:57.000Z' },
    ]) await expect(store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, changed)).rejects.toThrow('organization_memory_origin_conflict')
  })

  it('scopes append-once identity and event hashes to the tenant and workspace', async () => {
    const store = createOrganizationMemoryStore()
    const development = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())
    const customerZero = await store.appendEventOnce(customerZeroTenantId, 'workspace-customer-zero', origin, input())
    expect(development.id).not.toBe(customerZero.id)
    expect(development.eventHash).not.toBe(customerZero.eventHash)
    expect(development.approvedPlanHash).toBe(customerZero.approvedPlanHash)
  })

  it('rejects forged store provenance and invalid explicit plan hashes', async () => {
    const store = createOrganizationMemoryStore()
    for (const value of [
      { ...input(), eventHash: `sha256:${'b'.repeat(64)}` },
      { ...input(), originEventId: origin },
      { ...input(), payload: { ...input().payload, _spineMemoryProvenance: { version: 1, approvedPlanHash } } },
    ]) await expect(store.appendEvent(scope.tenantId, scope.workspaceId, value)).rejects.toThrow('organization_memory_provenance_reserved')
    await expect(store.appendEvent(scope.tenantId, scope.workspaceId, { ...input(), approvedPlanHash: 'sha256:legacy-label' })).rejects.toThrow('organization_memory_approved_plan_invalid')
    await expect(store.appendEventOnce(scope.tenantId, scope.workspaceId, '', input())).rejects.toThrow('organization_memory_origin_invalid')
  })
})

describe.each(['mysql', 'postgres'] as const)('%s adapter JSON round trips with an isolated driver fixture', dialect => {
  function sqlStore() {
    const url = `${dialect === 'mysql' ? 'mysql' : 'postgres'}://fixture.invalid/${randomUUID()}`
    const fixture: SqlFixture = { dialect, rows: [], profiles: [structuredClone(developmentOrganizationProfile)], inserts: 0, insertedTimestamps: [] }
    fixtures.set(url, fixture)
    vi.stubEnv('ORGANIZATION_MEMORY_PERSISTENCE', dialect)
    vi.stubEnv('DATABASE_URL', url)
    return { fixture, store: createOrganizationMemoryStore() }
  }

  it('persists explicit provenance in existing JSON and restores it through the actual adapter and projection', async () => {
    const { fixture, store } = sqlStore()
    const event = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())
    const metadata = JSON.parse(fixture.rows[0].payloadJson)._spineMemoryProvenance
    expect(metadata).toEqual({ version: 1, eventHash: event.eventHash, approvedPlanHash, originEventId: origin })
    const restored = (await store.listEvents(scope.tenantId, scope.workspaceId))[0]
    expect(restored).toMatchObject({ id: event.id, planHash: event.planHash, approvedPlanHash, eventHash: event.eventHash, originEventId: origin, payload: input().payload })
    expect('_spineMemoryProvenance' in restored.payload).toBe(false)
    expect(restored.occurredAt).toBe('2026-12-13T12:34:56.000Z')
    const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)
    expect(projection.recentEvents[0]).toEqual(restored)
    expect(projection.connectors[0]).toMatchObject({ approvedPlanHash, eventHash: event.eventHash, originEventId: origin })
    const replay = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())
    expect(replay.id).toBe(event.id)
    expect(fixture.inserts).toBe(1)
  })

  it.each([
    ['2026-12-13T12:34:56.500Z', '2026-12-13T12:34:56.000Z'],
    ['2026-12-13T12:34:56.999Z', '2026-12-13T12:34:56.000Z'],
    ['2026-12-13T12:34:59.999Z', '2026-12-13T12:34:59.000Z'],
  ])('submits the hashed whole-second timestamp for %s without engine rounding', async (occurredAt, normalized) => {
    const { fixture, store } = sqlStore()
    const supplied = { ...input(), occurredAt }
    const event = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, supplied)
    expect(fixture.insertedTimestamps).toEqual([normalized])
    const legacyHash = `sha256:${createHash('sha256').update(JSON.stringify({ revision: event.revision,
      eventType: supplied.eventType, providerId: supplied.providerId, connectionId: supplied.connectionId,
      correlationId: supplied.correlationId, payload: supplied.payload, occurredAt })).digest('hex')}`
    expect(event.planHash).toBe(legacyHash)
    const restored = (await store.listEvents(scope.tenantId, scope.workspaceId))[0]
    expect(restored).toEqual(event)
    expect(restored).toMatchObject({ occurredAt: normalized, approvedPlanHash })
    expect(await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, supplied)).toEqual(restored)
    expect(fixture.inserts).toBe(1)
    expect(supplied.occurredAt).toBe(occurredAt)
  })

  it('rereads the same primary-key winner under concurrent calls without duplicating revisions', async () => {
    const { fixture, store } = sqlStore()
    const results = await Promise.all(Array.from({ length: 5 }, () => store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())))
    expect(new Set(results.map(event => event.id)).size).toBe(1)
    expect(new Set(results.map(event => event.eventHash)).size).toBe(1)
    expect(fixture.rows).toHaveLength(1)
    expect(fixture.inserts).toBe(1)
    await expect(store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, { ...input(), approvedPlanHash: `sha256:${'c'.repeat(64)}` })).rejects.toThrow('organization_memory_origin_conflict')
  })

  it('retries unrelated scope revision conflicts while retaining each event origin', async () => {
    const { fixture, store } = sqlStore()
    const events = await Promise.all(['origin-one', 'origin-two'].map(key => store.appendEventOnce(scope.tenantId, scope.workspaceId, key, input())))
    expect(events.map(event => event.revision).sort()).toEqual([1, 2])
    expect(new Set(events.map(event => event.id)).size).toBe(2)
    expect(fixture.rows).toHaveLength(2)
  })

  it('leaves legacy rows unchanged and fails closed on tampered versioned metadata', async () => {
    const { fixture, store } = sqlStore()
    const legacy = developmentOrganizationEvents[0]
    fixture.rows.push({ ...structuredClone(legacy), ...scope, occurredAt: new Date(legacy.occurredAt), payloadJson: JSON.stringify(legacy.payload) })
    const historical = (await store.listEvents(scope.tenantId, scope.workspaceId))[0]
    expect(historical).toEqual(legacy)
    expect(historical.approvedPlanHash).toBeUndefined()
    const event = await store.appendEventOnce(scope.tenantId, scope.workspaceId, origin, input())
    const row = fixture.rows.find(item => item.id === event.id)!
    const original = row.payloadJson
    for (const tamper of [
      (payload: Row) => { payload._spineMemoryProvenance.approvedPlanHash = `sha256:${'b'.repeat(64)}` },
      (payload: Row) => { payload._spineMemoryProvenance.version = 2 },
      (payload: Row) => { payload._spineMemoryProvenance.extra = 'unrecognized' },
      (payload: Row) => { payload.name = 'Changed persisted business fields' },
    ]) {
      const payload = JSON.parse(original)
      tamper(payload)
      row.payloadJson = JSON.stringify(payload)
      await expect(store.listEvents(scope.tenantId, scope.workspaceId)).rejects.toThrow('organization_memory_provenance_invalid')
    }
  })
})
