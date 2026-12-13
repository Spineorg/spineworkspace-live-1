import type { readVersionedKnowledge } from '../../../services/knowledge/src/search/versioned-read'
type SharedKnowledgeRead = Awaited<ReturnType<typeof readVersionedKnowledge>>
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createKnowledgeReadRoutes, type KnowledgeAuthorityResult } from './routes/knowledge-read'
import type { KnowledgeAuthority } from '../../../services/knowledge/src/authority-contract'
import type { KnowledgeRecord, VersionedKnowledgeStore } from '../../../services/knowledge/src/sync/contracts'
import * as oneAuth from '../../../services/mcp-connector/src/auth'
import { callTool } from '../../../services/mcp-connector/src/handlers'
import { InvocationReceiptStore } from '../../../services/mcp-connector/src/receipts'
import { publicTools } from '../../../services/mcp-connector/src/registry'
import { applySyncPage, getResumePosition } from '../../../services/knowledge/src/sync/service'
import { JsonFixtureKnowledgeStore } from '../../../tools/fixtures/knowledge-json-store.mjs'

const authority: KnowledgeAuthority = { tenantId: 'tenant-fixture', workspaceId: 'workspace-fixture', userId: 'actor-fixture', role: 'member' }
const principal: oneAuth.McpPrincipal = { profile: 'external', tenantId: authority.tenantId, workspaceId: authority.workspaceId, subjectType: 'user', subjectId: authority.userId, preview: false, scopes: ['mcp.read'] }
const tools = [
  ['get_relevant_knowledge', { query: 'renewal', limit: 20 }],
  ['get_decisions', {}],
  ['get_permitted_memory', { scope: 'all' }],
  ['get_my_continuity', {}],
] as const

function record(id: string, overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  return {
    schemaVersion: 1, tenantId: authority.tenantId, workspaceId: authority.workspaceId,
    sourceId: 'fixture-source', id, revision: 1, approval: 'approved', category: 'decision',
    title: 'Renewal decision', text: 'Renewal approved for synthetic fixture only.',
    access: { scope: 'organization', ownerActorId: authority.userId, allowedActorIds: [authority.userId] },
    provenance: { sourceUrl: 'https://fixtures.invalid/source', sourceRevision: '1', link: `https://fixtures.invalid/records/${id}` },
    updatedAt: '2026-12-12T00:00:00.000Z', ...overrides,
  }
}

let records: KnowledgeRecord[]
let membershipActive: boolean
let store: VersionedKnowledgeStore
let resolveAuthority: ReturnType<typeof vi.fn<(request: Request) => Promise<KnowledgeAuthorityResult>>>

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('SPINE_GATEWAY_URL', 'https://platform.fixture.invalid')
  membershipActive = true
  records = [record('organization'), record('personal', { access: { scope: 'personal', ownerActorId: authority.userId, allowedActorIds: [] } })]
  store = { listLatest: vi.fn(async () => structuredClone(records)), transaction: vi.fn(async () => { throw new Error('Reads must not write') }) }
  resolveAuthority = vi.fn(async (request: Request): Promise<KnowledgeAuthorityResult> => {
    const token = request.headers.get('authorization')
    if (token === 'Bearer fixture-no-read-scope') return { ok: false, status: 403, code: 'insufficient_scope' }
    if (token !== 'Bearer fixture-reader') return { ok: false, status: 401, code: 'one_auth_required' }
    if (!membershipActive) return { ok: false, status: 403, code: 'membership_revoked' }
    return { ok: true, authority }
  })
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

function platformRead(app: ReturnType<typeof createKnowledgeReadRoutes>, tool: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return app.request('/api/knowledge/read', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fixture-reader', ...headers }, body: JSON.stringify({ tool, arguments: args }) })
}

function mcpRead(app: ReturnType<typeof createKnowledgeReadRoutes>, tool: string, args: Record<string, unknown> = {}, bearer = 'fixture-reader') {
  return callTool({ name: tool, args, principal, bearer, correlationId: 'fixture-correlation', receipts: new InvocationReceiptStore(), fetchImpl: async (input, init) => app.request(new Request(input, init)) })
}

describe('shared Platform and active Node MCP knowledge reads', () => {
  it('reads the same synced revision after fixture restart and duplicate overlap replay', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'platform-knowledge-fixture-'))
    try {
      const path = join(directory, 'knowledge.json')
      const source = { tenantId: authority.tenantId, workspaceId: authority.workspaceId, sourceId: 'fixture-source' }
      const first = { schemaVersion: 1, eventId: 'fixture-event-1', sourcePosition: 1, verification: { kind: 'synthetic_fixture', verified: true, fixtureId: 'platform-read-test' }, record: record('synced') }
      const initialStore = new JsonFixtureKnowledgeStore(path)
      expect(await applySyncPage(initialStore, { source, fromPosition: 0, throughPosition: 10, complete: true, events: [first] })).toEqual({ applied: 1, duplicates: 0, stale: 0 })
      const initialApp = createKnowledgeReadRoutes({ resolveAuthority, store: initialStore })
      const initial = await (await platformRead(initialApp, 'get_decisions')).json() as SharedKnowledgeRead
      expect(initial.records.map((item: { revision: number }) => item.revision)).toEqual([1])

      const restartedStore = new JsonFixtureKnowledgeStore(path)
      const resume = await getResumePosition(restartedStore, source)
      expect(resume).toEqual({ highWatermark: 10, fromPosition: 0 })
      const second = { ...first, eventId: 'fixture-event-2', sourcePosition: 15, record: record('synced', { revision: 2, text: 'Renewal updated after restart.', provenance: { ...first.record.provenance, sourceRevision: '2' } }) }
      expect(await applySyncPage(restartedStore, { source, fromPosition: resume.fromPosition, throughPosition: 20, complete: true, events: [first, second] })).toEqual({ applied: 1, duplicates: 1, stale: 0 })

      const readStore = new JsonFixtureKnowledgeStore(path)
      const app = createKnowledgeReadRoutes({ resolveAuthority, store: readStore })
      for (const [tool, args] of tools) {
        const direct = await (await platformRead(app, tool, args)).json() as SharedKnowledgeRead
        expect(direct.records).toHaveLength(1)
        expect(direct.records[0]).toMatchObject({ id: 'synced', revision: 2, provenance: { sourceRevision: '2' } })
        expect(direct.revision).not.toBe(initial.revision)
        expect((await mcpRead(app, tool, args)).result?.data).toEqual(direct)
      }
      const persisted = await readStore.snapshot()
      expect(persisted.records).toHaveLength(2)
      expect(persisted.receipts).toHaveLength(2)
      expect(persisted.checkpoints[0].highWatermark).toBe(20)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it.each(tools)('returns the same latest authorized revision through %s', async (tool, args) => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    const first = await (await platformRead(app, tool, args)).json() as SharedKnowledgeRead
    expect(first.records.map((item) => item.revision)).toEqual([1, 1])
    records = records.map(item => ({ ...item, revision: 2, text: 'Renewal updated in synthetic fixture.', provenance: { ...item.provenance, sourceRevision: '2' } }))
    const response = await platformRead(app, tool, args)
    const direct = await response.json() as SharedKnowledgeRead
    const mcp = await mcpRead(app, tool, args)
    expect(response.status).toBe(200)
    expect(direct.version).toBe('spine-knowledge-read.v1')
    expect(direct.evidence).toBe('synthetic_fixture')
    expect(direct.records.map((item) => item.revision)).toEqual([2, 2])
    expect(direct.records.every((item) => item.provenance.sourceRevision === '2')).toBe(true)
    expect(mcp.error).toBeUndefined()
    expect(mcp.result?.data).toEqual(direct)
    expect(mcp.result?.receipt).toMatchObject({ evidence: 'gateway_response', executionState: 'not_requested', dispatched: false })
    const forwarded = resolveAuthority.mock.calls.at(-1)![0]
    expect(forwarded.headers.get('authorization')).toBe('Bearer fixture-reader')
    expect(forwarded.headers.get('x-correlation-id')).toBe('fixture-correlation')
    for (const key of ['x-tenant-id', 'x-user-id', 'x-workspace-id', 'x-role']) expect(forwarded.headers.get(key)).toBeNull()
    expect(store.listLatest).toHaveBeenLastCalledWith({ tenantId: authority.tenantId, workspaceId: authority.workspaceId, actorId: authority.userId })
  })

  it('filters unapproved, revoked, deleted, cross-scope and unauthorized records identically', async () => {
    records.push(
      record('pending', { approval: 'pending' }), record('revoked'), record('revoked', { approval: 'revoked', revision: 2 }), record('deleted'), record('deleted', { approval: 'tombstone', revision: 2, text: '' }),
      record('other-tenant', { tenantId: 'other-tenant' }), record('other-workspace', { workspaceId: 'other-workspace' }),
      record('private-other', { access: { scope: 'personal', ownerActorId: 'other-actor', allowedActorIds: [authority.userId] } }),
      record('organization-other', { access: { scope: 'organization', ownerActorId: 'other-actor', allowedActorIds: ['other-actor'] } }),
    )
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    for (const [tool, args] of tools) {
      const direct = await (await platformRead(app, tool, args)).json() as SharedKnowledgeRead
      expect(direct.records.map((item) => item.id).sort()).toEqual(['organization', 'personal'])
      expect((await mcpRead(app, tool, args)).result?.data).toEqual(direct)
    }
  })

  it('applies memory scope and category without accepting identity overrides', async () => {
    records.push(record('note', { category: 'memory' }))
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    const personal = await (await platformRead(app, 'get_permitted_memory', { scope: 'personal', category: 'decision' })).json() as SharedKnowledgeRead
    expect(personal.records.map((item) => item.id)).toEqual(['personal'])
    const organization = await (await platformRead(app, 'get_permitted_memory', { scope: 'org', category: 'memory' })).json() as SharedKnowledgeRead
    expect(organization.records.map((item) => item.id)).toEqual(['note'])
    const decisions = await (await platformRead(app, 'get_decisions')).json() as SharedKnowledgeRead
    expect(decisions.records.every((item) => item.category === 'decision')).toBe(true)
    const forged = await platformRead(app, 'get_permitted_memory', { tenantId: 'other-tenant' })
    expect(forged.status).toBe(400)
    expect((await mcpRead(app, 'get_permitted_memory', { tenantId: 'other-tenant' })).error?.code).toBe('invalid_params')
  })

  it('rechecks current membership on each read, including Node MCP forwarding', async () => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    expect((await platformRead(app, 'get_decisions')).status).toBe(200)
    membershipActive = false
    expect((await platformRead(app, 'get_decisions')).status).toBe(403)
    const mcp = await mcpRead(app, 'get_decisions')
    expect(mcp.result).toBeUndefined()
    expect(mcp.error).toBeDefined()
    expect(resolveAuthority).toHaveBeenCalledTimes(3)
    expect(store.listLatest).toHaveBeenCalledTimes(1)
  })

  it.each([['', 401], ['Bearer fixture-no-read-scope', 403]])('denies missing or insufficient authentication %s', async (authorization, status) => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    const response = await platformRead(app, 'get_decisions', {}, { authorization, 'x-tenant-id': authority.tenantId, 'x-user-id': authority.userId, 'x-workspace-id': authority.workspaceId, 'x-role': 'owner' })
    expect(response.status).toBe(status)
    expect((await mcpRead(app, 'get_decisions', {}, authorization.replace('Bearer ', ''))).error).toBeDefined()
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('does not introduce a public tool or dispatch other tools through the read alias', async () => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    expect(publicTools).toHaveLength(29)
    for (const name of ['store_in_spine', 'approve_action', 'get_active_context', 'knowledge_search']) {
      const response = await app.request(`/api/v1/spine-network/tools/${name}`, { method: 'POST', headers: { authorization: 'Bearer fixture-reader', 'content-type': 'application/json' }, body: JSON.stringify({ arguments: {} }) })
      expect(response.status).toBe(404)
    }
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('rejects malformed envelopes and unchanged public argument-schema violations', async () => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    for (const body of [null, [], { tool: 'get_decisions', arguments: {}, role: 'owner' }, { tool: 'get_decisions', arguments: [] }, { tool: 'get_relevant_knowledge', arguments: { query: 'renewal', limit: 21 } }]) {
      const response = await app.request('/api/knowledge/read', { method: 'POST', headers: { authorization: 'Bearer fixture-reader', 'content-type': 'application/json' }, body: JSON.stringify(body) })
      expect(response.status).toBe(400)
    }
    const alias = await app.request('/api/v1/spine-network/tools/get_decisions', { method: 'POST', headers: { authorization: 'Bearer fixture-reader', 'content-type': 'application/json' }, body: JSON.stringify({ arguments: {}, tenantId: authority.tenantId }) })
    expect(alias.status).toBe(400)
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('returns unavailable instead of an empty success when the resolver or store fails', async () => {
    const unavailable = createKnowledgeReadRoutes({ resolveAuthority: async () => { throw new Error('private membership details') }, store })
    expect(await (await platformRead(unavailable, 'get_decisions')).json()).toEqual({ error: 'knowledge_authority_unavailable' })
    const noStore = createKnowledgeReadRoutes({ resolveAuthority })
    expect((await platformRead(noStore, 'get_decisions')).status).toBe(503)
    expect(await (await platformRead(noStore, 'get_decisions')).json()).toEqual({ error: 'knowledge_store_unconfigured' })
    const brokenStore = createKnowledgeReadRoutes({ resolveAuthority, store: { ...store, listLatest: async () => { throw new Error('private store details') } } })
    const response = await platformRead(brokenStore, 'get_decisions')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'knowledge_read_unavailable' })
  })

  it('denies an unresolved current role before reading the store', async () => {
    const app = createKnowledgeReadRoutes({ resolveAuthority: async () => ({ ok: true, authority: { ...authority, role: 'unknown' } }), store })
    const response = await platformRead(app, 'get_decisions', {}, { 'x-role': 'owner' })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'knowledge_authority_required' })
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('uses the public query schema within the bounded request size', async () => {
    const app = createKnowledgeReadRoutes({ resolveAuthority, store })
    expect((await platformRead(app, 'get_relevant_knowledge', { query: 'a'.repeat(8001) })).status).toBe(200)
    const oversized = await platformRead(app, 'get_relevant_knowledge', { query: 'a'.repeat(70_000) })
    expect(oversized.status).toBe(413)
    expect(store.listLatest).toHaveBeenCalledTimes(1)
  })
})

describe('unconfigured Knowledge authority', () => {
  it('authenticates One Auth but never treats token claims as current membership', async () => {
    const auth = vi.spyOn(oneAuth, 'authenticateOneAuth').mockResolvedValue({ ok: true, principal, bearer: 'fixture-reader' })
    const app = createKnowledgeReadRoutes({ store })
    const response = await platformRead(app, 'get_decisions')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'knowledge_authority_unconfigured' })
    expect(auth).toHaveBeenCalledTimes(1)
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('rejects the MCP development bypass even when Platform preview flags are enabled', async () => {
    vi.stubEnv('MCP_REQUIRE_OAUTH', '0')
    vi.stubEnv('MCP_SAMPLE_DATA', '1')
    vi.stubEnv('ORGANIZATION_MEMORY_PREVIEW', '1')
    const response = await platformRead(createKnowledgeReadRoutes({ store }), 'get_decisions')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'one_auth_required' })
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('preserves One Auth failures and requires the MCP read scope', async () => {
    const auth = vi.spyOn(oneAuth, 'authenticateOneAuth')
    auth.mockResolvedValueOnce({ ok: false, status: 401, error: 'one_auth_token_invalid', message: 'Invalid fixture token' })
    auth.mockResolvedValueOnce({ ok: true, principal: { ...principal, scopes: [] }, bearer: 'fixture-reader' })
    const app = createKnowledgeReadRoutes({ store })
    expect((await platformRead(app, 'get_decisions')).status).toBe(401)
    expect((await platformRead(app, 'get_decisions')).status).toBe(403)
    expect(store.listLatest).not.toHaveBeenCalled()
  })

  it('mounts both fail-closed read entry points in Platform boot', async () => {
    vi.stubEnv('MCP_REQUIRE_OAUTH', '1')
    vi.stubEnv('ONE_AUTH_JWKS_URL', '')
    vi.stubEnv('ONE_AUTH_ISSUER', '')
    vi.stubEnv('ONE_AUTH_AUDIENCE', '')
    const { default: app } = await import('./boot')
    for (const [path, body] of [
      ['/api/knowledge/read', { tool: 'get_decisions', arguments: {} }],
      ['/api/v1/spine-network/tools/get_decisions', { arguments: {} }],
    ] as const) {
      const response = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ error: 'one_auth_not_configured' })
    }
  })
})
