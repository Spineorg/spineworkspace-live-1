import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { readKnowledgeMysqlScope } from '../../../tests/helpers/knowledge-mysql-scope.mjs'
import { createPlatformApp } from '../../../apps/platform/api/boot'
import { createKnowledgeRuntime } from '../../../apps/platform/api/services/knowledge-runtime'
import { createPlatformKnowledgeAuthority } from '../../../apps/platform/api/services/knowledge-authority'
import { syntheticEffectiveActor, syntheticApprovalClaims } from '../../../apps/platform/api/test-support/current-authority'
import { ExecutionAuthorityError, type ExecutionAuthorityOptions } from '../../../apps/platform/api/services/execution-authority'
import { createGovernedExecutionStore } from '../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore } from '../../../packages/database/src/organization-memory'
import { MysqlVersionedKnowledgeStore } from '../../../packages/database/src/knowledge'
import { MysqlKnowledgeDeliveryQueue } from '../../../packages/database/src/knowledge-delivery'
import { prepareKnowledgeDelivery, runKnowledgeDeliveryWake, type DeliverySourceRegistration } from '../../knowledge/src/sync/delivery'
import { applySyncPage, getResumePosition, enqueueRetry, runDueRetries } from '../../knowledge/src/sync/service'
import type { KnowledgeSource, KnowledgeSyncPage } from '../../knowledge/src/sync/contracts'
import { createRepositorySource, createSyntheticRepositorySource } from '../../../tools/knowledge/repository-source.mjs'
import { createKnowledgeClient, KnowledgeReadError } from '../../../apps/platform/src/workbench/knowledge-client'
import { createGovernedClient, GovernedRequestError } from '../../../apps/platform/src/workbench/governed-client'
import { buildWorkbenchFixtureBundle, workbenchFixtureHtml, exerciseWorkbenchBrowser } from './helpers/workbench-execution-browser'
import { createMcpApp } from '../src/index'
import { publicTools } from '../src/registry'

const enabled = process.env.RUN_MYSQL_KNOWLEDGE_TEST === '1'
const phase = process.env.MYSQL_KNOWLEDGE_TEST_PHASE ?? 'not_enabled'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const repositoryHead = '073fdfd122323a63e11cc72ef6b08d809e9d6b2b'
const repositoryDocument = 'tests/fixtures/knowledge/repository-document.md'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type Pool = Parameters<typeof createKnowledgeRuntime>[0]['pool']
const environmentKeys = ['NODE_ENV', 'MCP_REQUIRE_OAUTH', 'MCP_SAMPLE_DATA', 'MCP_ALLOWED_ORIGINS', 'SPINE_GATEWAY_URL', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE']
async function listen(server: Server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('native_fixture_listener_unavailable')
  return `http://127.0.0.1:${address.port}`
}
async function until(work: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (await work()) return
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  assert.fail(`bounded_fixture_timeout:${description}`)
}

// Identity, current authority and provider decisions are synthetic; SQL,
// app composition, HTTP, MCP SDK and browser clients are their real implementations.
test(`native MySQL knowledge and authority ${phase}`, { skip: !enabled, timeout: 150_000 }, async t => {
  const { manifest, url } = readKnowledgeMysqlScope()
  assert(['before-restart', 'after-restart'].includes(phase))
  const mysql = createRequire(join(root, 'packages/database/package.json'))('mysql2/promise') as { createPool(options: Record<string, unknown>): Pool }
  const pool = mysql.createPool({ uri: url, connectionLimit: 8, timezone: 'Z', multipleStatements: false })
  const scope = { tenantId: manifest.tenantId, workspaceId: manifest.workspaceId }
  const source = { ...scope, sourceId: manifest.sourceId }
  const eventSource = { ...scope, sourceId: `${manifest.sourceId}.events` }
  const fixtureDirectory = join(dirname(process.env.MYSQL_KNOWLEDGE_SCOPE_FILE!), 'repository')
  const fixtureFile = 'knowledge.md', fixtureOrigin = 'https://fixtures.example.test/native-knowledge'
  const fixtureIdentity = { kind: 'synthetic_local_git' as const, repository: 'fixture/native-knowledge', origin: fixtureOrigin }
  const webhookSecret = randomBytes(32).toString('hex')
  const stateFile = join(dirname(process.env.MYSQL_KNOWLEDGE_SCOPE_FILE!), 'proof-state.json')
  const servers: Server[] = [], clients: Client[] = []
  const savedEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
  let memberActive = true, currentRole = 'owner', approveAllowed = true, revokeDuringApproval = false
  let repositoryApproval: 'approved' | 'revoked' | null = phase === 'after-restart' ? 'revoked' : null
  let approvalRevision = phase === 'after-restart' ? 2 : 1
  let currentHead = '', platformUrl = ''
  let jwksReads = 0, membershipReads = 0, providerDispatches = 0, providerReads = 0
  let runtime: ReturnType<typeof createKnowledgeRuntime> | undefined
  let governanceStore: ReturnType<typeof createGovernedExecutionStore> | undefined
  let organizationStore: ReturnType<typeof createOrganizationMemoryStore> | undefined
  t.after(async () => {
    await runtime?.close()
    await Promise.all(clients.map(client => client.close().catch(() => undefined)))
    await Promise.all(servers.map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })))
    const ownedPools = [governanceStore, organizationStore].map(store => (store as unknown as { db?: { $client?: Pool } })?.db?.$client).filter(Boolean) as Pool[]
    await Promise.all([...new Set(ownedPools)].map(client => client.end()))
    await pool.end()
    for (const key of environmentKeys) {
      if (savedEnvironment[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnvironment[key]
    }
  })
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params))[0] as Record<string, unknown>[]
  const gitEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  Object.assign(gitEnvironment, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Synthetic fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Synthetic fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' })
  const git = (args: string[], date?: string) => execFileSync('git', ['-C', fixtureDirectory, ...args], {
    env: { ...gitEnvironment, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000,
  }).trim()
  async function commitDocument(text: string | null, number: number) {
    if (text === null) await rm(join(fixtureDirectory, fixtureFile))
    else await writeFile(join(fixtureDirectory, fixtureFile), `# Synthetic native MySQL knowledge\n\n${text}\n`)
    git(['add', fixtureFile]); git(['-c', 'commit.gpgsign=false', 'commit', '-m', `Synthetic document revision ${number}`], `2026-12-13T02:00:0${number}Z`)
    currentHead = git(['rev-parse', 'HEAD']); return currentHead
  }
  if (phase === 'before-restart') {
    await mkdir(fixtureDirectory)
    git(['init', '--initial-branch=main']); git(['remote', 'add', 'origin', fixtureOrigin])
    await commitDocument('Native MySQL knowledge revision one.', 1)
  } else {
    const persisted = JSON.parse(await readFile(stateFile, 'utf8')) as { currentHead: string }
    currentHead = persisted.currentHead
    assert.equal(git(['rev-parse', 'HEAD']), currentHead)
  }
  const pair = await generateKeyPair('ES256'), publicJwk = await exportJWK(pair.publicKey)
  const jwksServer = createServer((request, response) => {
    if (request.url !== '/jwks') { response.writeHead(404).end(); return }
    jwksReads++; response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [{ ...publicJwk, kid: 'native-knowledge-fixture', alg: 'ES256' }] }))
  })
  servers.push(jwksServer)
  const issuer = await listen(jwksServer)
  Object.assign(process.env, { NODE_ENV: 'test', MCP_REQUIRE_OAUTH: '1', MCP_SAMPLE_DATA: '0', MCP_ALLOWED_ORIGINS: '',
    ONE_AUTH_JWKS_URL: `${issuer}/jwks`, ONE_AUTH_ISSUER: issuer, ONE_AUTH_AUDIENCE: `native-${manifest.runId}` })
  async function token(claims: Record<string, unknown> = {}, actorId = manifest.actorId) {
    return new SignJWT({ runtime_profile: 'external', profile_verified: true, tenant_id: scope.tenantId, workspace_id: scope.workspaceId,
      binding_subject_id: actorId, binding_subject_type: 'user', scope: 'mcp.read mcp.propose mcp.approve', ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: 'native-knowledge-fixture' }).setSubject(actorId).setIssuer(issuer)
      .setAudience(`native-${manifest.runId}`).setIssuedAt().setExpirationTime('10m').sign(pair.privateKey)
  }
  const bearer = await token()
  let browserSessionBearer = bearer, browserSessionTenant = scope.tenantId
  const executionAuthority: ExecutionAuthorityOptions = {
    membership: async ({ identity }) => {
      membershipReads++
      if (!memberActive || identity.principalId !== manifest.actorId || identity.tenantId !== scope.tenantId || identity.workspaceId !== scope.workspaceId) {
        return { ok: false, status: 403, code: 'synthetic_membership_not_granted' }
      }
      return { ok: true, workspaceId: scope.workspaceId, actor: syntheticEffectiveActor({ ...scope,
        principalId: identity.principalId, credentialExpiresAt: identity.credentialExpiresAt, role: currentRole }) }
    },
    approveFrozenPlan: async ({ authority, plan, binding }) => {
      if (!approveAllowed) throw new ExecutionAuthorityError('synthetic_approval_denied', 403)
      if (revokeDuringApproval) memberActive = false
      return syntheticApprovalClaims({ principalId: authority.identity.principalId, plan, binding })
    },
  }
  const authorizeActor = async (input: KnowledgeSource, actorId: string) => memberActive && actorId === manifest.actorId
    && input.tenantId === scope.tenantId && input.workspaceId === scope.workspaceId
  const registrations: DeliverySourceRegistration[] = [
    { source, synchronizerActorIds: [manifest.actorId], getSnapshot: async (head = repositoryHead) => {
      assert.equal(head, repositoryHead)
      return createRepositorySource({ repositoryPath: root, ref: head, expectedHeadSha: head, source,
        allowedPaths: [repositoryDocument], access: { scope: 'organization', ownerActorId: manifest.actorId, allowedActorIds: [] }, category: 'decision',
        approvalResolver: binding => repositoryApproval ? { state: repositoryApproval, revision: approvalRevision, binding } : null })
    } },
    { source: eventSource, synchronizerActorIds: [manifest.actorId],
      github: { repositoryId: 1, repositoryFullName: fixtureIdentity.repository, ref: 'refs/heads/main', actorId: manifest.actorId, secret: async () => webhookSecret },
      getSnapshot: async (head = currentHead) => createSyntheticRepositorySource({
      repositoryPath: fixtureDirectory, ref: head, expectedHeadSha: head, source: eventSource, allowedPaths: [fixtureFile],
      access: { scope: 'organization', ownerActorId: manifest.actorId, allowedActorIds: [] }, category: 'knowledge', fixtureIdentity,
      approvalResolver: binding => ({ state: 'approved', revision: 1, binding }),
    }) },
  ]
  runtime = createKnowledgeRuntime({ pool, resolveAuthority: createPlatformKnowledgeAuthority(executionAuthority.membership), authorizeActor, sources: registrations })
  const app = createPlatformApp({ knowledge: runtime, executionAuthority })
  if (phase === 'before-restart') {
    const bundle = await buildWorkbenchFixtureBundle()
    app.get('/fixture/workbench', c => c.html(workbenchFixtureHtml))
    app.get('/fixture/workbench.js', c => c.body(bundle, 200, { 'content-type': 'text/javascript' }))
    app.get('/fixture/session', c => c.json({ token: browserSessionBearer, sessionId: `native-${browserSessionTenant}`, userId: manifest.actorId, orgId: browserSessionTenant }))
  }
  const platformServer = createAdaptorServer({ fetch: app.fetch, overrideGlobalObjects: false }) as Server
  servers.push(platformServer); platformUrl = await listen(platformServer)
  const providerPlans = new Map<string, { entityId: string; desiredState: string }>()
  const providerEntities = new Map<string, string>()
  const providerMutations: { entityId: string; before: string; after: string }[] = []
  const gateway = new Hono()
  gateway.post('/api/v1/spine-network/tools/:name', async c => {
    const name = c.req.param('name')
    if (['get_relevant_knowledge', 'get_decisions', 'get_permitted_memory', 'get_my_continuity'].includes(name)) {
      return fetch(`${platformUrl}${c.req.path}`, { method: 'POST', headers: c.req.raw.headers, body: await c.req.text() })
    }
    const { arguments: args } = await c.req.json() as { arguments: Record<string, unknown> }
    if (name === 'prepare_action') {
      const input = args.input as { expectedState?: { state?: string }; context?: { payload?: { accountId?: string } } }
      const entityId = input.context?.payload?.accountId, desiredState = input.expectedState?.state
      if (!entityId || desiredState !== 'suspended') return c.json({ error: 'synthetic_plan_invalid' }, 400)
      if (!providerEntities.has(entityId)) providerEntities.set(entityId, 'active')
      const hash = `sha256:${digest(JSON.stringify(args))}`; providerPlans.set(hash, { entityId, desiredState })
      return c.json({ planHash: hash, correlationId: `native_${hash.slice(7, 23)}` })
    }
    if (name === 'approve_action') {
      const hash = String(args.execution_plan_ref)
      const plan = providerPlans.get(hash)
      if (!plan) return c.json({ error: 'synthetic_plan_missing' }, 404)
      const before = providerEntities.get(plan.entityId)!
      providerEntities.set(plan.entityId, plan.desiredState)
      providerMutations.push({ entityId: plan.entityId, before, after: plan.desiredState })
      providerDispatches++; return c.json({ state: 'executed_unverified', planHash: hash, dispatched: true })
    }
    if (name === 'get_entity_detail') {
      const state = providerEntities.get(String(args.entity_id))
      if (!state) return c.json({ error: 'synthetic_entity_missing' }, 404)
      providerReads++; return c.json({ state: 'observed', entity: { id: args.entity_id, state } })
    }
    return c.json({ error: 'fixture_tool_unsupported' }, 404)
  })
  const gatewayServer = createAdaptorServer({ fetch: gateway.fetch, overrideGlobalObjects: false }) as Server
  servers.push(gatewayServer); process.env.SPINE_GATEWAY_URL = await listen(gatewayServer)
  const mcpServer = createAdaptorServer({ fetch: createMcpApp().fetch, overrideGlobalObjects: false }) as Server
  servers.push(mcpServer); const mcpUrl = await listen(mcpServer)
  const sdk = new Client({ name: 'native-mysql-independent-host-fixture', version: '1.0.0' }); clients.push(sdk)
  await sdk.connect(new StreamableHTTPClientTransport(new URL(`${mcpUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }))
  assert.deepEqual((await sdk.listTools()).tools, publicTools); assert.equal(publicTools.length, 29)
  const workbench = createKnowledgeClient({ baseUrl: platformUrl, getSessionToken: async () => bearer })
  const governed = createGovernedClient({ baseUrl: platformUrl, getSessionToken: async () => bearer })
  async function request(path: string, body?: unknown, requestBearer = bearer) {
    return fetch(`${platformUrl}${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${requestBearer}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  }
  async function jsonStatus(response: Response, status = 200) {
    const body = await response.json() as Record<string, unknown>
    assert.equal(response.status, status, typeof body.error === 'string' ? body.error : typeof body.reason === 'string' ? body.reason : 'native_http_status_mismatch')
    return body
  }
  async function parity(query = 'Native MySQL') {
    const direct = await workbench.read('get_relevant_knowledge', { query, limit: 20 })
    const remote = await sdk.callTool({ name: 'get_relevant_knowledge', arguments: { query, limit: 20 } })
    assert.equal(remote.isError, undefined)
    assert.deepEqual((remote.structuredContent as { data: unknown }).data, direct)
    return direct
  }
  const store = runtime.storeFor(scope), queue = runtime.queue
  async function enqueue(id: string, head = currentHead) {
    const response = await request(`/api/knowledge/sources/${eventSource.sourceId}/deliveries`, { deliveryId: id, headSha: head, pageSize: 1, maxPagesPerWake: 1, overlap: 10 })
    await jsonStatus(response, 202)
    return id
  }
  const completed = (id: string) => until(async () => (await queue.get(eventSource, id))?.status === 'completed', id)
  async function signedWake(id: string, signatureValid = true) {
    const body = JSON.stringify({ ref: 'refs/heads/main', after: currentHead, deleted: false,
      repository: { id: 1, full_name: fixtureIdentity.repository } })
    return fetch(`${platformUrl}/api/knowledge/webhooks/${scope.tenantId}/${scope.workspaceId}/${eventSource.sourceId}/github`, {
      method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': id,
        'x-hub-signature-256': `sha256=${signatureValid ? createHmac('sha256', webhookSecret).update(body).digest('hex') : '0'.repeat(64)}` },
    })
  }
  const worker = (now?: number, alternateQueue = queue) => runKnowledgeDeliveryWake({ queue: alternateQueue,
    storeFor: input => new MysqlVersionedKnowledgeStore(pool, { tenantId: input.tenantId, workspaceId: input.workspaceId }), sources: registrations, authorizeActor,
    ...(now === undefined ? {} : { now: () => now }),
  }, { limit: 5, leaseMs: 1000 })
  if (phase === 'after-restart') {
    assert.equal((await queue.get(eventSource, 'restart-pending'))?.status, 'pending')
    const old = await store.snapshot()
    assert(old.records.some(record => record.approval === 'tombstone'))
    await runtime.start(); await completed('restart-pending')
    const read = await parity()
    assert.equal(read.count, 1); assert(read.records[0].text.includes('Native MySQL knowledge after restart.'))
    assert.equal((await workbench.read('get_decisions', {})).count, 0)
    const beforeReplay = await store.snapshot()
    await enqueue('restart-overlap'); await completed('restart-overlap')
    assert.deepEqual(await store.snapshot(), beforeReplay)
    assert.equal(providerDispatches, 0)
    t.diagnostic(JSON.stringify({ realMysql: true, restartedProcessAndServer: true, pendingDeliveryResumed: true,
      identicalOverlapDeduplicated: true, mcpWorkbenchParity: true, liveIdentityVerified: false, liveProviderVerified: false }))
    return
  }
  const initial = await jsonStatus(await request(`/api/knowledge/sources/${source.sourceId}/sync`, { headSha: repositoryHead, pageSize: 50, maxPages: 25 }))
  assert.equal(initial.snapshotComplete, true); assert.equal(initial.applied, 1)
  assert.equal((await workbench.read('get_decisions', {})).count, 0)
  repositoryApproval = 'approved'
  const repositorySnapshot = await registrations[0].getSnapshot()
  const position = repositorySnapshot.manifest.totalPositions
  await jsonStatus(await request(`/api/knowledge/sources/${source.sourceId}/reconcile`, { headSha: repositoryHead, positions: [position] }))
  for (const [tool, args] of [['get_relevant_knowledge', { query: 'Platform', limit: 20 }], ['get_decisions', {}], ['get_permitted_memory', { scope: 'all' }], ['get_my_continuity', {}]] as const) {
    const direct = await workbench.read(tool, args)
    const remote = await sdk.callTool({ name: tool, arguments: args })
    assert.deepEqual((remote.structuredContent as { data: unknown }).data, direct)
    assert.equal(direct.count, 1)
    assert(direct.records[0].provenance.link.includes(repositoryHead))
  }
  const stable = await store.snapshot()
  const replay = await jsonStatus(await request(`/api/knowledge/sources/${source.sourceId}/sync`, { headSha: repositoryHead, pageSize: 50, maxPages: 25 }))
  assert.equal(replay.applied, 0); assert.equal(replay.duplicates, 1)
  assert.deepEqual(await new MysqlVersionedKnowledgeStore(pool, scope).snapshot(), stable)
  const faultSource = { ...scope, sourceId: `${manifest.sourceId}.atomic` }
  const page = (revision: number): KnowledgeSyncPage => ({ source: faultSource, fromPosition: revision - 1, throughPosition: revision, complete: true,
    events: [{ schemaVersion: 1, eventId: `atomic-${revision}`, sourcePosition: revision,
      verification: { kind: 'synthetic_fixture', verified: true, fixtureId: manifest.runId },
      record: { schemaVersion: 1, ...faultSource, id: 'atomic-record', revision, category: 'knowledge', approval: 'pending',
        title: 'Synthetic atomic fixture', text: `Atomic fixture revision ${revision}`, access: { scope: 'personal', ownerActorId: manifest.actorId, allowedActorIds: [] },
        provenance: { sourceUrl: 'https://fixtures.example.test/atomic', sourceRevision: String(revision), link: 'https://fixtures.example.test/atomic/document' }, updatedAt: '2026-12-13T00:00:00.000Z' } }],
  })
  let insertedBeforeFault = false
  function faultPool(kind: 'checkpoint' | 'commit_ack') {
    let armed = true
    return { query: pool.query.bind(pool), getConnection: async () => {
      const connection = await pool.getConnection()
      return new Proxy(connection, { get(target, property) {
        if (property === 'query') return async (...args: any[]) => {
          const sql = String(args[0])
          if (armed && kind === 'checkpoint' && sql.startsWith('INSERT INTO knowledge_source_checkpoints')) { armed = false; throw new Error('synthetic_checkpoint_failure') }
          const result = await (target.query as any)(...args)
          if (sql.startsWith('INSERT INTO knowledge_record_versions')) insertedBeforeFault = true
          return result
        }
        if (property === 'commit' && kind === 'commit_ack') return async () => {
          await target.commit()
          if (armed) { armed = false; throw new Error('synthetic_commit_ack_lost') }
        }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      } })
    } }
  }
  await assert.rejects(applySyncPage(new MysqlVersionedKnowledgeStore(faultPool('checkpoint'), scope), page(1)), /synthetic_checkpoint_failure/)
  assert.equal(insertedBeforeFault, true); assert.deepEqual(await store.snapshot(), stable)
  const concurrent = await Promise.all([applySyncPage(store, page(1)), applySyncPage(new MysqlVersionedKnowledgeStore(pool, scope), page(1))])
  assert.equal(concurrent.reduce((n, result) => n + result.applied, 0), 1)
  assert.equal(concurrent.reduce((n, result) => n + result.duplicates, 0), 1)
  await assert.rejects(applySyncPage(new MysqlVersionedKnowledgeStore(faultPool('commit_ack'), scope), page(2)), /knowledge_commit_outcome_unknown/)
  assert.equal((await getResumePosition(new MysqlVersionedKnowledgeStore(pool, scope), faultSource, 0)).highWatermark, 2)
  const committed = await store.snapshot()
  assert.equal((await applySyncPage(store, page(2))).duplicates, 1)
  assert.deepEqual(await store.snapshot(), committed)
  await enqueueRetry(store, { id: 'durable-retry', page: page(3), now: 1000 })
  assert.equal((await runDueRetries(new MysqlVersionedKnowledgeStore(pool, scope), { now: 1000 })).completed, 1)
  for (const other of [{ ...scope, tenantId: manifest.otherTenantId }, { ...scope, workspaceId: manifest.otherWorkspaceId },
    { ...scope, tenantId: `T${scope.tenantId.slice(1)}` }, { ...scope, workspaceId: `W${scope.workspaceId.slice(1)}` }]) {
    await assert.rejects(store.listLatest({ ...other, actorId: manifest.actorId }), /knowledge_store_scope_mismatch/)
    assert.equal((await new MysqlVersionedKnowledgeStore(pool, other).snapshot()).records.length, 0)
    await jsonStatus(await request('/api/knowledge/read', { tool: 'get_decisions', arguments: {} }, await token({ tenant_id: other.tenantId, workspace_id: other.workspaceId, role: 'owner' })), 403)
  }
  await jsonStatus(await request('/api/knowledge/read', { tool: 'get_decisions', arguments: {}, tenantId: 'forged' }), 400)
  const beforeIngest = await store.snapshot()
  memberActive = false
  await jsonStatus(await request(`/api/knowledge/sources/${eventSource.sourceId}/deliveries`, { deliveryId: 'denied-event', headSha: currentHead }), 403)
  await assert.rejects(workbench.read('get_decisions', {}), error => error instanceof KnowledgeReadError && error.status === 403)
  await assert.rejects(sdk.callTool({ name: 'get_decisions', arguments: {} }), /Gateway rejected/)
  assert.deepEqual(await store.snapshot(), beforeIngest)
  memberActive = true
  const payload = await prepareKnowledgeDelivery(registrations[1], manifest.actorId, { deliveryId: 'claim-fence', headSha: currentHead })
  const otherSource = { ...eventSource, tenantId: manifest.otherTenantId, workspaceId: manifest.otherWorkspaceId }
  const otherRegistration: DeliverySourceRegistration = { source: otherSource, synchronizerActorIds: [manifest.actorId], getSnapshot: head => createSyntheticRepositorySource({
    repositoryPath: fixtureDirectory, ref: head ?? currentHead, expectedHeadSha: head ?? currentHead, source: otherSource, allowedPaths: [fixtureFile],
    access: { scope: 'organization', ownerActorId: manifest.actorId, allowedActorIds: [] }, category: 'knowledge', fixtureIdentity,
    approvalResolver: binding => ({ state: 'approved', revision: 1, binding }),
  }) }
  const otherPayload = await prepareKnowledgeDelivery(otherRegistration, manifest.actorId, { deliveryId: 'other-owner', headSha: currentHead })
  await queue.enqueue(otherPayload, { now: 1000 }); await queue.enqueue(payload, { now: 2000 })
  assert.equal(await queue.nextWakeAt([eventSource]), 2000)
  assert.equal(await queue.nextWakeAt([otherSource]), 1000)
  const [claimsA, claimsB] = await Promise.all([queue.claimDue({ sources: [eventSource], now: 2000, leaseMs: 1000, limit: 1 }),
    new MysqlKnowledgeDeliveryQueue(pool).claimDue({ sources: [eventSource], now: 2000, leaseMs: 1000, limit: 1 })])
  assert.equal(claimsA.length + claimsB.length, 1)
  const staleClaim = [...claimsA, ...claimsB][0]
  const [freshClaim] = await queue.claimDue({ sources: [eventSource], now: 3001, leaseMs: 1000, limit: 1 })
  assert.notEqual(freshClaim.claimToken, staleClaim.claimToken)
  assert.equal(await queue.progress(staleClaim, { now: 3002, position: payload.totalPositions, leaseMs: 1000 }), false)
  assert.equal(await queue.complete(staleClaim, 3002), false)
  assert.equal(await queue.fail(staleClaim, { now: 3002, code: 'delivery_sync_failed' }), null)
  assert.equal(await queue.progress(freshClaim, { now: 3002, position: payload.totalPositions, leaseMs: 1000 }), true)
  assert.equal(await queue.complete(freshClaim, 3003), true)
  assert.equal((await queue.get(otherSource, 'other-owner'))?.status, 'pending')
  assert.equal(await queue.get({ ...eventSource, tenantId: `T${scope.tenantId.slice(1)}` }, 'claim-fence'), null)
  const otherWork = await runKnowledgeDeliveryWake({ queue, sources: [otherRegistration],
    storeFor: input => new MysqlVersionedKnowledgeStore(pool, { tenantId: input.tenantId, workspaceId: input.workspaceId }), authorizeActor: async () => true, now: () => 4000 })
  assert.equal(otherWork.completed, 1, JSON.stringify({ result: otherWork, error: (await queue.get(otherSource, 'other-owner'))?.lastErrorCode }))
  assert.equal((await store.snapshot()).records.some(record => record.tenantId === otherSource.tenantId), false)
  const retryPayload = await prepareKnowledgeDelivery(registrations[1], manifest.actorId, { deliveryId: 'worker-retry', headSha: currentHead })
  await queue.enqueue(retryPayload, { now: 5000 })
  const failedWake = await runKnowledgeDeliveryWake({ queue, sources: registrations, authorizeActor, now: () => 5000,
    storeFor: () => ({ listLatest: input => store.listLatest(input), transaction: async () => { throw new Error('synthetic_store_unavailable') } }) })
  assert.equal(failedWake.retried, 1)
  const pendingRetry = await new MysqlKnowledgeDeliveryQueue(pool).get(eventSource, 'worker-retry')
  assert.equal(pendingRetry?.status, 'pending'); assert.equal(pendingRetry?.attempts, 1)
  assert.equal((await worker(pendingRetry!.nextAttemptAt)).completed, 1)
  const committedEventState = await store.snapshot()
  assert.equal((await parity()).records[0].text.includes('Native MySQL knowledge revision one.'), true)
  await commitDocument('Native MySQL knowledge crash recovery.', 2)
  const crashPayload = await prepareKnowledgeDelivery(registrations[1], manifest.actorId, { deliveryId: 'crash-after-commit', headSha: currentHead })
  await queue.enqueue(crashPayload, { now: 7000 })
  const lostProgressQueue = new Proxy(queue, { get(target, property) {
    if (property === 'progress') return async () => false
    const value = Reflect.get(target, property, target)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  assert.equal((await worker(7000, lostProgressQueue)).leaseLost, 1)
  assert.equal((await queue.get(eventSource, 'crash-after-commit'))?.status, 'running')
  assert.equal((await getResumePosition(store, eventSource, 0)).highWatermark, 2)
  const afterCommit = await store.snapshot()
  assert(afterCommit.records.length > committedEventState.records.length)
  assert.equal((await worker(8001)).completed, 1)
  assert.deepEqual(await store.snapshot(), afterCommit)
  const revokedPayload = await prepareKnowledgeDelivery(registrations[1], manifest.actorId, { deliveryId: 'revoked-worker', headSha: currentHead })
  await queue.enqueue(revokedPayload, { now: 9000 })
  memberActive = false
  assert.equal((await worker(9000)).deadLettered, 1)
  assert.equal((await queue.get(eventSource, 'revoked-worker'))?.lastErrorCode, 'delivery_authority_revoked')
  assert.deepEqual(await store.snapshot(), afterCommit)
  memberActive = true
  await runtime.start()
  await enqueue('event-loopback'); await completed('event-loopback')
  assert.equal((await parity()).records[0].text.includes('Native MySQL knowledge crash recovery.'), true)
  await jsonStatus(await request(`/api/knowledge/sources/${eventSource.sourceId}/deliveries`, {
    deliveryId: 'forged-body', headSha: currentHead, approval: 'approved', tenantId: 'forged',
  }), 400)
  await rows(`INSERT INTO organization_profiles (id,tenant_id,workspace_id,organization,business_model,industry,role,objectives,applications)
    VALUES (?,?,?,?,?,?,?,?,?)`, [`${scope.tenantId}:${scope.workspaceId}`, scope.tenantId, scope.workspaceId, 'Native MySQL fixture organization',
    'hybrid', 'Technology & Software', 'CTO / Integration Architect', '[]', '[]'])
  governanceStore = createGovernedExecutionStore(); organizationStore = createOrganizationMemoryStore()
  assert.equal(governanceStore.kind, 'mysql'); assert.equal(organizationStore.kind, 'mysql')
  await governanceStore.putBinding({ id: manifest.bindingId, ...scope, providerId: 'salesforce', subjectType: 'organization', subjectId: scope.tenantId,
    transport: 'mcp', capabilityId: 'connector.binding.suspend', lifecycleStage: 'authorized', oauthCustody: 'synthetic-test-only',
    credentialRef: `fixture://${manifest.runId}/no-provider-credential`, readbackState: 'not_observed' })
  const proposed = await governed.prepare({ bindingId: manifest.bindingId, accountId: 'synthetic-denied-account', objective: 'Review the explicit native SQL authority denial fixture' })
  assert.equal(providerDispatches, 0)
  approveAllowed = false
  await assert.rejects(governed.approve(proposed, 'Human fixture declined this exact plan'), error => error instanceof GovernedRequestError && error.status === 403)
  approveAllowed = true; currentRole = 'member'
  await assert.rejects(governed.approve(proposed, 'Signed owner claim cannot elevate current member'), error => error instanceof GovernedRequestError && error.status === 403)
  currentRole = 'owner'; revokeDuringApproval = true
  await assert.rejects(governed.approve(proposed, 'Revoked after review but before dispatch'), error => error instanceof GovernedRequestError && error.status === 403)
  memberActive = true; revokeDuringApproval = false
  assert.equal(providerDispatches, 0)
  assert.equal(await governanceStore.getReceipt(scope, proposed.planHash), null)
  assert.equal(providerEntities.get('synthetic-denied-account'), 'active')
  await jsonStatus(await request(`/api/governed-execution/approvals/${proposed.planHash}`, { auditReason: 'Wrong review must fail', reviewedPlanHash: `sha256:${'f'.repeat(64)}` }), 409)
  await exerciseWorkbenchBrowser({ baseUrl: platformUrl, bindingId: manifest.bindingId, accountId: 'synthetic-browser-account',
    objective: 'Suspend the native MySQL browser fixture account after reviewing its frozen plan',
    organization: 'Native MySQL fixture organization', tenantId: scope.tenantId, workspaceId: scope.workspaceId,
    dispatchCount: async () => providerDispatches,
    revoke: async () => { memberActive = false }, restore: async () => { memberActive = true },
    denySession: async () => {
      browserSessionBearer = await token({ tenant_id: manifest.otherTenantId, workspace_id: manifest.otherWorkspaceId, role: 'owner' })
      browserSessionTenant = manifest.otherTenantId
    },
    knowledge: { initialText: 'Native MySQL knowledge crash recovery.', updatedText: 'Native MySQL knowledge revision three.', update: async () => {
      await commitDocument('Native MySQL knowledge revision three.', 3)
      await jsonStatus(await signedWake('invalid-signature', false), 401)
      assert.equal(await queue.get(eventSource, 'invalid-signature'), null)
      await jsonStatus(await signedWake('browser-document-update'), 202); await completed('browser-document-update')
      const checkpoint = await store.snapshot()
      await jsonStatus(await signedWake('browser-document-update'), 202)
      assert.deepEqual(await store.snapshot(), checkpoint)
    } },
  })
  assert.equal(providerDispatches, 1); assert.equal(providerReads, 1)
  assert.deepEqual(providerMutations, [{ entityId: 'synthetic-browser-account', before: 'active', after: 'suspended' }])
  repositoryApproval = 'revoked'; approvalRevision = 2
  await jsonStatus(await request(`/api/knowledge/sources/${source.sourceId}/reconcile`, { headSha: repositoryHead, positions: [position] }))
  assert.equal((await workbench.read('get_decisions', {})).count, 0)
  await commitDocument(null, 4); await enqueue('document-deleted'); await completed('document-deleted')
  assert.equal((await parity()).count, 0)
  await runtime.close()
  await commitDocument('Native MySQL knowledge after restart.', 5)
  await enqueue('restart-pending')
  assert.equal((await queue.get(eventSource, 'restart-pending'))?.status, 'pending')
  await writeFile(stateFile, JSON.stringify({ currentHead,
    repositoryManifest: (await registrations[0].getSnapshot()).manifest,
    syntheticManifest: (await registrations[1].getSnapshot()).manifest,
  }), { mode: 0o600 })
  assert(jwksReads > 0); assert(membershipReads > 10)
  t.diagnostic(JSON.stringify({ realMysql: true, actualPlatformFactory: true, mcpTools: publicTools.length,
    realRollbackAfterRecordInsert: true, commitAcknowledgementLossReobserved: true, queueLeaseFencing: true,
    sourceScopedWorkers: true, repositoryBackfillAndSyntheticCommitUpdates: true, signedSyntheticPushToDurableQueue: true, browserApprovalAndKnowledgeRefresh: true,
    deniedAuthorityNeverDispatched: true, restartPendingJobSaved: true, liveIdentityVerified: false, liveProviderVerified: false }))
})
