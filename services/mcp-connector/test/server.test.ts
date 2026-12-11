import test from 'node:test'
import assert from 'node:assert/strict'
import { createMcpApp } from '../src/index'
import type { AuthSuccess, McpScope } from '../src/auth'

const principal = (scopes: McpScope[], subjectId = 'development-user') => ({
  profile: 'external' as const,
  tenantId: 'tenant_development',
  workspaceId: 'workspace_development',
  subjectType: 'user' as const,
  subjectId,
  preview: true,
  scopes,
})

const authenticated = (scopes: McpScope[] = ['mcp.read', 'mcp.propose', 'mcp.approve'], bearer: string | null = null) => async (): Promise<AuthSuccess> => ({
  ok: true,
  bearer,
  principal: principal(scopes),
})

async function rpc(app: ReturnType<typeof createMcpApp>, method: string, params: unknown = {}, id: string | number | null = 1, headers: Record<string, string> = {}) {
  return app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }),
  })
}

test.beforeEach(() => {
  process.env.NODE_ENV = 'test'
  process.env.MCP_REQUIRE_OAUTH = '0'
  process.env.MCP_SAMPLE_DATA = '1'
  process.env.MCP_ALLOWED_ORIGINS = ''
  delete process.env.SPINE_GATEWAY_URL
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
})

test('initialize, ping and tools/list implement the public 29-tool protocol', async () => {
  const app = createMcpApp()
  const initialized = await rpc(app, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.equal(initialized.status, 200)
  const init = await initialized.json() as { result: { protocolVersion: string; serverInfo: { name: string } } }
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.equal(init.result.serverInfo.name, 'spineworkspace-network')

  const listed = await rpc(app, 'tools/list')
  const tools = (await listed.json() as { result: { tools: { name: string }[] } }).result.tools
  assert.equal(tools.length, 29)
  assert(!tools.some(tool => /^(cap-|skill-|rag_)/.test(tool.name)))
  assert.deepEqual((await (await rpc(app, 'ping')).json() as { result: unknown }).result, {})
})

test('read calls emit scoped receipts that are available as MCP resources', async () => {
  const app = createMcpApp()
  const called = await rpc(app, 'tools/call', { name: 'get_active_context', arguments: {} }, 7, { 'x-correlation-id': 'corr_test_123' })
  const body = await called.json() as { result: { structuredContent: { receipt: { uri: string; state: string; evidence: string; correlationId: string } } } }
  const receipt = body.result.structuredContent.receipt
  assert.equal(receipt.state, 'completed')
  assert.equal(receipt.evidence, 'sample')
  assert.equal(receipt.correlationId, 'corr_test_123')
  assert.equal(called.headers.get('x-correlation-id'), 'corr_test_123')

  const resources = await rpc(app, 'resources/list')
  const list = (await resources.json() as { result: { resources: { uri: string }[] } }).result.resources
  assert.equal(list.length, 1)
  assert.equal(list[0].uri, receipt.uri)
  const read = await rpc(app, 'resources/read', { uri: receipt.uri })
  const contents = (await read.json() as { result: { contents: { text: string }[] } }).result.contents
  assert.equal(JSON.parse(contents[0].text).receiptId, receipt.uri.split('/').pop())
})

test('proposal and approval remain plan-pinned, unexecuted and unobserved', async () => {
  const app = createMcpApp()
  const preparedResponse = await rpc(app, 'tools/call', {
    name: 'prepare_action',
    arguments: { capability_id: 'connector.binding.suspend', intent: 'Suspend the stale binding', input: { reason: 'test' } },
  }, 8)
  const prepared = (await preparedResponse.json() as { result: { structuredContent: { data: Record<string, unknown> } } }).result.structuredContent.data
  assert.equal(prepared.state, 'approval_required')
  assert.equal(prepared.dispatched, false)
  assert.equal(prepared.reconciled, false)
  assert.match(String(prepared.planHash), /^sha256:[a-f0-9]{64}$/)
  assert.deepEqual(prepared.execution, { state: 'not_permitted', planHash: prepared.planHash })

  const missingReason = await rpc(app, 'tools/call', { name: 'approve_action', arguments: { execution_plan_ref: prepared.planHash } }, 9)
  assert.equal((await missingReason.json() as { error: { data?: unknown; message: string } }).error.message.includes('review_notes'), true)

  const approvedResponse = await rpc(app, 'tools/call', {
    name: 'approve_action',
    arguments: { execution_plan_ref: prepared.planHash, review_notes: 'Reviewed evidence and rollback plan' },
  }, 10)
  const approved = (await approvedResponse.json() as { result: { structuredContent: { data: Record<string, unknown> } } }).result.structuredContent.data
  assert.equal(approved.state, 'approved_not_executed')
  assert.equal(approved.approvedPlanHash, prepared.planHash)
  assert.equal(approved.dispatched, false)
  assert.deepEqual(approved.execution, { state: 'not_permitted' })
  assert.deepEqual(approved.readback, { state: 'not_observed' })
  assert.equal(approved.reconciled, false)
})

test('proposal and approval scopes are independently enforced with HTTP 403', async () => {
  const readOnly = createMcpApp({ authenticator: authenticated(['mcp.read']) })
  const proposed = await rpc(readOnly, 'tools/call', { name: 'prepare_action', arguments: { capability_id: 'x', intent: 'test' } })
  assert.equal(proposed.status, 403)
  assert.equal((await proposed.json() as { required_scope: string }).required_scope, 'mcp.propose')

  const proposer = createMcpApp({ authenticator: authenticated(['mcp.read', 'mcp.propose']) })
  const approved = await rpc(proposer, 'tools/call', { name: 'approve_action', arguments: { execution_plan_ref: 'sha256:abc', review_notes: 'reviewed' } })
  assert.equal(approved.status, 403)
  assert.equal((await approved.json() as { required_scope: string }).required_scope, 'mcp.approve')
})

test('missing bearer returns 401 and disallowed browser origins return 403', async () => {
  process.env.MCP_REQUIRE_OAUTH = '1'
  process.env.ONE_AUTH_JWKS_URL = 'https://auth.example/jwks'
  process.env.ONE_AUTH_ISSUER = 'https://auth.example'
  process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
  const app = createMcpApp()
  const missing = await rpc(app, 'tools/list')
  assert.equal(missing.status, 401)
  assert.match(missing.headers.get('www-authenticate') ?? '', /resource_metadata/)

  process.env.MCP_REQUIRE_OAUTH = '0'
  process.env.MCP_ALLOWED_ORIGINS = 'https://allowed.example'
  const forbidden = await rpc(app, 'tools/list', {}, 1, { origin: 'https://forbidden.example' })
  assert.equal(forbidden.status, 403)
  const allowed = await rpc(app, 'tools/list', {}, 1, { origin: 'https://allowed.example' })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://allowed.example')
})

test('credential-bearing tool arguments are rejected before Gateway dispatch', async () => {
  let dispatched = false
  const app = createMcpApp({ fetchImpl: async () => { dispatched = true; return Response.json({}) } })
  const response = await rpc(app, 'tools/call', {
    name: 'store_in_spine',
    arguments: { content_type: 'insight', title: 'Test', body: 'Test', observation: { apiKey: 'must-not-pass' } },
  })
  const body = await response.json() as { error: { data: { code: string } } }
  assert.equal(body.error.data.code, 'credential_fields_forbidden')
  assert.equal(dispatched, false)
})

test('Gateway receives the bearer and correlation headers but never client tenant headers', async () => {
  process.env.SPINE_GATEWAY_URL = 'https://gateway.example'
  let requestUrl = ''
  let requestHeaders: Headers | undefined
  let requestBody = ''
  const app = createMcpApp({
    authenticator: authenticated(['mcp.read', 'mcp.propose', 'mcp.approve'], 'session-secret'),
    fetchImpl: async (input, init) => {
      requestUrl = String(input)
      requestHeaders = new Headers(init?.headers)
      requestBody = String(init?.body)
      return Response.json({ state: 'completed', answer: 'observed gateway response', readback: { state: 'not_observed' } })
    },
  })
  const response = await rpc(app, 'tools/call', { name: 'ask_twin', arguments: { question: 'What changed?' } }, 11, { 'x-correlation-id': 'corr_gateway_1', 'x-tenant-id': 'attacker-tenant' })
  assert.equal(response.status, 200)
  assert.equal(requestUrl, 'https://gateway.example/api/v1/spine-network/tools/ask_twin')
  assert.equal(requestHeaders?.get('authorization'), 'Bearer session-secret')
  assert.equal(requestHeaders?.get('x-correlation-id'), 'corr_gateway_1')
  assert.equal(requestHeaders?.has('x-tenant-id'), false)
  assert.deepEqual(JSON.parse(requestBody), { arguments: { question: 'What changed?' } })
  assert(!JSON.stringify(await response.clone().json()).includes('session-secret'))
})

test('production cannot silently fall back to sample data', async () => {
  process.env.NODE_ENV = 'production'
  process.env.MCP_REQUIRE_OAUTH = '1'
  const app = createMcpApp({ authenticator: authenticated(['mcp.read']) })
  const response = await rpc(app, 'tools/call', { name: 'get_kpis', arguments: {} })
  const body = await response.json() as { error: { data: { code: string; receipt: { state: string } } } }
  assert.equal(body.error.data.code, 'gateway_not_configured')
  assert.equal(body.error.data.receipt.state, 'failed')
  const readiness = await app.request('/health/ready')
  assert.equal(readiness.status, 503)
})

test('notifications/cancelled aborts an in-flight Gateway call and records cancellation', async () => {
  process.env.SPINE_GATEWAY_URL = 'https://gateway.example'
  let markStarted: () => void
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const app = createMcpApp({
    fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      markStarted()
    }),
  })
  const pending = rpc(app, 'tools/call', { name: 'get_history', arguments: {} }, 77)
  await started
  const cancelled = await rpc(app, 'notifications/cancelled', { requestId: 77 }, null)
  assert.equal(cancelled.status, 202)
  const response = await pending
  const body = await response.json() as { error: { code: number; data: { receipt: { state: string } } } }
  assert.equal(body.error.code, -32800)
  assert.equal(body.error.data.receipt.state, 'cancelled')
  const resources = await rpc(app, 'resources/list')
  const list = (await resources.json() as { result: { resources: { description: string }[] } }).result.resources
  assert.match(list[0].description, /cancelled/)
})

test('receipt resources are isolated between authenticated subjects', async () => {
  const authenticator = async (request: Request): Promise<AuthSuccess> => {
    const subject = request.headers.get('authorization') === 'Bearer user-b' ? 'user-b' : 'user-a'
    return { ok: true, bearer: subject, principal: principal(['mcp.read'], subject) }
  }
  const app = createMcpApp({ authenticator })
  const called = await rpc(app, 'tools/call', { name: 'get_my_focus', arguments: {} }, 1, { authorization: 'Bearer user-a' })
  const receipt = (await called.json() as { result: { structuredContent: { receipt: { uri: string } } } }).result.structuredContent.receipt
  const otherList = await rpc(app, 'resources/list', {}, 2, { authorization: 'Bearer user-b' })
  assert.equal((await otherList.json() as { result: { resources: unknown[] } }).result.resources.length, 0)
  const otherRead = await rpc(app, 'resources/read', { uri: receipt.uri }, 3, { authorization: 'Bearer user-b' })
  assert.equal((await otherRead.json() as { error: { code: number } }).error.code, -32002)
})

test('malformed batches and unknown methods are JSON-RPC errors', async () => {
  const app = createMcpApp()
  const batch = await app.request('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[]' })
  assert.equal((await batch.json() as { error: { code: number } }).error.code, -32600)
  const unknown = await rpc(app, 'prompts/list')
  assert.equal((await unknown.json() as { error: { code: number } }).error.code, -32601)
})


test('cancellation cannot cross subjects inside the same workspace', async () => {
  process.env.SPINE_GATEWAY_URL = 'https://gateway.example'
  const authenticator = async (request: Request): Promise<AuthSuccess> => {
    const subject = request.headers.get('authorization') === 'Bearer user-b' ? 'user-b' : 'user-a'
    return { ok: true, bearer: subject, principal: principal(['mcp.read'], subject) }
  }
  let markStarted: () => void
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const app = createMcpApp({
    authenticator,
    fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      markStarted()
    }),
  })
  const pending = rpc(app, 'tools/call', { name: 'get_history', arguments: {} }, 88, { authorization: 'Bearer user-a' })
  let settled = false
  void pending.then(() => { settled = true })
  await started
  const otherCancellation = await rpc(app, 'notifications/cancelled', { requestId: 88 }, null, { authorization: 'Bearer user-b' })
  assert.equal(otherCancellation.status, 202)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  const ownerCancellation = await rpc(app, 'notifications/cancelled', { requestId: 88 }, null, { authorization: 'Bearer user-a' })
  assert.equal(ownerCancellation.status, 202)
  const response = await pending
  assert.equal((await response.json() as { error: { code: number } }).error.code, -32800)
})


test('existing business context tools expose the shared schema and KPI mapping registry', async () => {
  const app = createMcpApp()
  const kpiResponse = await rpc(app, 'tools/call', { name: 'get_kpis', arguments: { limit: 50 } }, 301)
  const kpis = (await kpiResponse.json() as { result: { structuredContent: { data: { data: Array<{ id: string; mappingState?: string; result?: { value?: number; state?: string } }> } } } }).result.structuredContent.data.data
  assert.equal(kpis.length, 39)
  const nrr = kpis.find(kpi => kpi.id === 'nrr')
  assert.equal(nrr?.result?.value, 107)
  assert.equal(nrr?.result?.state, 'computed')
  assert(kpis.every(kpi => ['nrr', 'win-rate'].includes(kpi.id) ? kpi.mappingState === 'mapped_sample' : kpi.mappingState === 'mapping_required'))
  assert.equal(kpis.find(kpi => kpi.id === 'win-rate')?.result?.value, 80)

  const contextResponse = await rpc(app, 'tools/call', { name: 'get_business_context', arguments: {} }, 302)
  const context = (await contextResponse.json() as { result: { structuredContent: { data: { data: { mappingStudio: { entities: unknown[]; connectorObjects: { providerId: string; resourceType: string; fields: { id: string; bindingTarget?: string }[] }[]; discoveryCoverage: { canonicalObjects: number }; canonicalWrite: string } } } } } }).result.structuredContent.data.data
  assert.equal(context.mappingStudio.entities.length, 12)
  assert(context.mappingStudio.discoveryCoverage.canonicalObjects > 50)
  const hubspotAccount = context.mappingStudio.connectorObjects.find(object => object.providerId === 'hubspot' && object.resourceType === 'account')
  assert(hubspotAccount?.fields.some(field => field.id === 'hs_object_id' && field.bindingTarget === 'account_id'))
  const jiraTask = context.mappingStudio.connectorObjects.find(object => object.providerId === 'jira' && object.resourceType === 'task')
  assert(jiraTask?.fields.some(field => field.id === 'key' && field.bindingTarget === 'source_record_id'))
  assert.equal(context.mappingStudio.canonicalWrite, 'not_performed')
})
