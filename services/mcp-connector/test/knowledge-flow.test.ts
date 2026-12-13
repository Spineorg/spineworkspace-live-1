import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcpApp } from '../src/index'
import { authenticateOneAuth } from '../src/auth'
import { publicTools } from '../src/registry'
import { createKnowledgeReadRoutes, type KnowledgeAuthorityResult } from '../../../apps/platform/api/routes/knowledge-read'
import { createRepositorySyncRoutes } from '../../../apps/platform/api/routes/repository-sync'
import { createKnowledgeClient, KnowledgeReadError } from '../../../apps/platform/src/workbench/knowledge-client'
import { JsonFixtureKnowledgeStore } from '../../../tools/fixtures/knowledge-json-store.mjs'
import { createRepositorySource } from '../../../tools/knowledge/repository-source.mjs'
import type { KnowledgeTransaction } from '../../knowledge/src/sync/contracts'

const fixtureHead = '073fdfd122323a63e11cc72ef6b08d809e9d6b2b'
const fixturePath = 'tests/fixtures/knowledge/repository-document.md'
const repositoryPath = fileURLToPath(new URL('../../../', import.meta.url))
const source = { tenantId: 'tenant-http-fixture', workspaceId: 'workspace-http-fixture', sourceId: 'repository-http-fixture' }
const actorId = 'reader-http-fixture'
const environmentKeys = ['NODE_ENV', 'MCP_REQUIRE_OAUTH', 'MCP_SAMPLE_DATA', 'MCP_ALLOWED_ORIGINS', 'SPINE_GATEWAY_URL', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE']

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture_listener_unavailable')
  return `http://127.0.0.1:${address.port}`
}

async function close(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}

test('authorized repository document reaches Workbench and an independent MCP host over authenticated HTTP', { timeout: 90_000 }, async t => {
  const savedEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
  const directory = await mkdtemp(join(tmpdir(), 'spine-knowledge-http-'))
  const servers: Server[] = []
  const clients: Client[] = []
  t.after(async () => {
    await Promise.all(clients.map(client => client.close().catch(() => undefined)))
    await Promise.all(servers.map(server => close(server)))
    await rm(directory, { recursive: true, force: true })
    for (const key of environmentKeys) {
      const value = savedEnvironment[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const pair = await generateKeyPair('ES256')
  const publicJwk = await exportJWK(pair.publicKey)
  let jwksReads = 0
  const jwksServer = createServer((request, response) => {
    if (request.url !== '/jwks') { response.writeHead(404).end(); return }
    jwksReads++
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ keys: [{ ...publicJwk, kid: 'knowledge-http-fixture', alg: 'ES256', use: 'sig' }] }))
  })
  servers.push(jwksServer)
  const issuer = await listen(jwksServer)
  Object.assign(process.env, { NODE_ENV: 'test', MCP_REQUIRE_OAUTH: '1', MCP_SAMPLE_DATA: '0', MCP_ALLOWED_ORIGINS: '', ONE_AUTH_JWKS_URL: `${issuer}/jwks`, ONE_AUTH_ISSUER: issuer, ONE_AUTH_AUDIENCE: 'spine-http-fixture' })

  async function token(claims: Record<string, unknown> = {}, key = pair.privateKey, expires = '5m') {
    return new SignJWT({ runtime_profile: 'external', profile_verified: true, tenant_id: source.tenantId, workspace_id: source.workspaceId, binding_subject_type: 'user', scope: 'mcp.read', ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: 'knowledge-http-fixture' }).setSubject(actorId).setIssuer(issuer).setAudience('spine-http-fixture').setIssuedAt().setExpirationTime(expires).sign(key)
  }
  const bearer = await token()
  let memberActive = true
  let authorityReads = 0
  const forwardedHeaders: Array<Pick<Headers, 'get'>> = []
  const resolveAuthority = async (request: Request): Promise<KnowledgeAuthorityResult> => {
    authorityReads++
    const auth = await authenticateOneAuth(request)
    if (!auth.ok) return { ok: false, status: auth.status, code: auth.error }
    if (!auth.bearer || auth.principal.preview || auth.principal.subjectType !== 'user') return { ok: false, status: 403, code: 'runtime_scope_required' }
    if (!auth.principal.scopes.includes('mcp.read')) return { ok: false, status: 403, code: 'insufficient_scope' }
    // A mutable server-owned membership fixture is checked for every request.
    // No JWT role or request header/body grants current membership.
    if (!memberActive || auth.principal.subjectId !== actorId || auth.principal.tenantId !== source.tenantId || auth.principal.workspaceId !== source.workspaceId) return { ok: false, status: 403, code: 'knowledge_membership_denied' }
    return { ok: true, authority: { tenantId: source.tenantId, workspaceId: source.workspaceId, userId: actorId, role: 'member' } }
  }

  let approval: 'approved' | 'revoked' | null = null
  let approvalRevision = 1
  const getSnapshot = () => createRepositorySource({
    repositoryPath, ref: fixtureHead, expectedHeadSha: fixtureHead, source, allowedPaths: [fixturePath],
    access: { scope: 'organization', ownerActorId: actorId, allowedActorIds: [] }, category: 'decision',
    approvalResolver: async binding => approval ? { state: approval, revision: approvalRevision, binding } : null,
  })
  const adapter = await getSnapshot()
  assert.equal(adapter.manifest.repository, 'SpineInnovTech/spineworkspace-live-1')
  assert.equal(adapter.manifest.headSha, fixtureHead)
  const position = adapter.manifest.commits.indexOf(fixtureHead) + 1
  assert(position > 0)
  const storePath = join(directory, 'knowledge.json')
  let store = new JsonFixtureKnowledgeStore(storePath)
  const readStore = { listLatest: (scope: Parameters<JsonFixtureKnowledgeStore['listLatest']>[0]) => store.listLatest(scope) }
  const syncStore = {
    ...readStore,
    transaction: <T>(work: (transaction: KnowledgeTransaction) => Promise<T> | T) => store.transaction(work),
  }
  const platform = new Hono()
  platform.use('/api/v1/spine-network/tools/*', async (c, next) => { forwardedHeaders.push(c.req.raw.headers); await next() })
  platform.route('/', createKnowledgeReadRoutes({ resolveAuthority, store: readStore }))
  platform.route('/', createRepositorySyncRoutes({ resolveAuthority, authorizeActor: async (scope, actor) => memberActive && actor === actorId && scope.tenantId === source.tenantId && scope.workspaceId === source.workspaceId && scope.sourceId === source.sourceId, store: syncStore, sources: [{ source, synchronizerActorIds: [actorId], getSnapshot }] }))
  const platformServer = createAdaptorServer({ fetch: platform.fetch, overrideGlobalObjects: false }) as Server
  servers.push(platformServer)
  const platformUrl = await listen(platformServer)
  process.env.SPINE_GATEWAY_URL = platformUrl
  const mcpServer = createAdaptorServer({ fetch: createMcpApp().fetch, overrideGlobalObjects: false }) as Server
  servers.push(mcpServer)
  const mcpUrl = await listen(mcpServer)

  const sdk = new Client({ name: 'independent-knowledge-host-fixture', version: '1.0.0' })
  clients.push(sdk)
  await sdk.connect(new StreamableHTTPClientTransport(new URL(`${mcpUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }))
  assert.equal(sdk.getServerVersion()?.name, 'spineworkspace-network')
  assert.deepEqual((await sdk.listTools()).tools, publicTools)
  assert.equal((await sdk.listTools()).tools.length, 29)
  const workbench = createKnowledgeClient({ baseUrl: platformUrl, getSessionToken: async () => bearer })

  async function sourceRequest(operation: 'sync' | 'reconcile', body: Record<string, unknown>) {
    const response = await fetch(`${platformUrl}/api/knowledge/sources/${source.sourceId}/${operation}`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const payload = await response.json() as Record<string, unknown>
    assert.equal(response.status, 200, String(payload.error ?? 'repository request failed'))
    return payload
  }
  const initial = await sourceRequest('sync', { headSha: fixtureHead, pageSize: 50, maxPages: 25 })
  assert.equal(initial.snapshotComplete, true)
  assert.equal(initial.applied, 1)
  assert.equal(initial.liveProviderVerified, false)
  assert.equal((await workbench.read('get_permitted_memory', { scope: 'all' })).count, 0)
  const pendingMcp = await sdk.callTool({ name: 'get_permitted_memory', arguments: { scope: 'all' } })
  assert.equal((pendingMcp.structuredContent as { data: { count: number } }).data.count, 0)

  approval = 'approved'
  const approved = await sourceRequest('reconcile', { headSha: fixtureHead, positions: [position] })
  assert.equal(approved.applied, 1)
  store = new JsonFixtureKnowledgeStore(storePath)
  const reads = [
    ['get_relevant_knowledge', { query: 'Platform', limit: 20 }],
    ['get_decisions', {}],
    ['get_permitted_memory', { scope: 'all' }],
    ['get_my_continuity', {}],
  ] as const
  for (const [tool, args] of reads) {
    const direct = await workbench.read(tool, args)
    const called = await sdk.callTool({ name: tool, arguments: args })
    assert.equal(called.isError, undefined)
    const structured = called.structuredContent as { data: unknown; receipt: { evidence: string; executionState: string; dispatched: boolean } }
    assert.deepEqual(structured.data, direct)
    assert.equal(direct.count, 1)
    assert.equal(direct.records[0].revision, position * 1000 + approvalRevision)
    assert.equal(direct.records[0].title, 'Synthetic Platform knowledge flow')
    assert(direct.records[0].text.includes('exactly 29 tools'))
    assert(direct.records[0].provenance.sourceRevision.startsWith(`${fixtureHead}:`))
    assert.equal(direct.records[0].provenance.link, `https://github.com/SpineInnovTech/spineworkspace-live-1/blob/${fixtureHead}/${fixturePath}`)
    assert.equal(structured.receipt.evidence, 'gateway_response')
    assert.equal(structured.receipt.executionState, 'not_requested')
    assert.equal(structured.receipt.dispatched, false)
  }
  assert(jwksReads > 0)
  assert(authorityReads >= reads.length * 2)
  assert(forwardedHeaders.length >= reads.length)
  for (const headers of forwardedHeaders) {
    assert.equal(headers.get('authorization') === `Bearer ${bearer}`, true)
    for (const header of ['x-tenant-id', 'x-user-id', 'x-workspace-id', 'x-role']) assert.equal(headers.get(header), null)
  }

  const replay = await sourceRequest('sync', { headSha: fixtureHead, overlap: 10, pageSize: 50, maxPages: 25 })
  assert.equal(replay.applied, 0)
  assert.equal(replay.duplicates, 1)
  const persisted = await store.snapshot()
  assert.equal(persisted.records.length, 2)
  assert.equal(persisted.checkpoints[0].highWatermark, adapter.manifest.totalPositions)

  const forgedInput = await fetch(`${platformUrl}/api/knowledge/sources/${source.sourceId}/reconcile`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify({ headSha: fixtureHead, positions: [position], approval: 'approved', tenantId: 'forged' }) })
  assert.equal(forgedInput.status, 400)
  await assert.rejects(sdk.callTool({ name: 'get_permitted_memory', arguments: { scope: 'all', tenant_id: 'forged' } }), /public contract/)

  const badTokens = [await token({ scope: '' }), await token({ tenant_id: 'other-tenant', role: 'owner' }), await token({}, pair.privateKey, '-1m'), await token({}, (await generateKeyPair('ES256')).privateKey)]
  for (const deniedBearer of badTokens) {
    const deniedWorkbench = createKnowledgeClient({ baseUrl: platformUrl, getSessionToken: async () => deniedBearer })
    await assert.rejects(deniedWorkbench.read('get_decisions', {}), error => error instanceof KnowledgeReadError && [401, 403].includes(error.status))
    const response = await fetch(`${mcpUrl}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${deniedBearer}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'get_decisions', arguments: {} } }) })
    const result = await response.json() as { result?: unknown; error?: unknown }
    assert.equal(result.result, undefined)
    assert(result.error)
  }

  memberActive = false
  await assert.rejects(workbench.read('get_decisions', {}), error => error instanceof KnowledgeReadError && error.status === 403)
  await assert.rejects(sdk.callTool({ name: 'get_decisions', arguments: {} }), /Gateway rejected/)
  memberActive = true
  approval = 'revoked'
  approvalRevision = 2
  assert.equal((await sourceRequest('reconcile', { headSha: fixtureHead, positions: [position] })).applied, 1)
  assert.equal((await workbench.read('get_decisions', {})).count, 0)
  assert.equal(((await sdk.callTool({ name: 'get_decisions', arguments: {} })).structuredContent as { data: { count: number } }).data.count, 0)
  t.diagnostic(JSON.stringify({ repository: adapter.manifest.repository, headSha: fixtureHead, path: fixturePath, sourcePositions: adapter.manifest.totalPositions, transport: 'real_loopback_http_mcp_sdk', jwksVerified: jwksReads > 0, currentMembershipRechecked: true, restoredFromDisk: true, duplicateReplay: true, revisionBoundApprovalAndRevocation: true, liveProviderVerified: false }))
})
