import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createGovernedExecutionRoutes, governedExecutionRoutes } from './routes/governed-execution'
import { createOrganizationMemoryRoutes } from './routes/organization-memory'
import { createGovernedExecutionStore, resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import * as executionDatabase from '../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore, resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { openGovernedSqlFixture } from '../../../packages/database/test/fixtures/governed-sql-fixture.mjs'
import type { GovernedExecutionReceipt } from '../../../contracts/governed-execution'
import type { OrganizationMemoryProjection } from '../../../contracts/organization-memory'
import { freezeOnboardingPlan, provisionOnboarding } from './services/onboarding'
import { syntheticExecutionAuthority } from './test-support/current-authority'

// Real Hono handlers, JWT verification and MCP HTTP transport; only the issuer
// and provider are loopback fixtures. Current membership and human approval
// are explicit synthetic authority callbacks. In-memory fault injection proves
// service ordering/recovery, not live identity, consent or provider authorization.
const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
const bindingId = 'conn_salesforce_revenue'
const entityId = 'fixture_account_0184'
const planHash = `sha256:${'a'.repeat(64)}`
const correlationId = 'corr_loopback_governed_fixture'
const proposal = {
  bindingId,
  operation: 'connector.binding.suspend',
  payload: { accountId: entityId },
  expectedState: { state: 'suspended' },
  intent: 'Suspend the isolated fixture binding',
}
const successfulReadback = () => ({ state: 'observed', entity: { id: entityId, state: 'suspended' } })
const successfulAck = () => ({ state: 'executed_unverified', planHash, dispatched: true })
const originalEnvironment = { ...process.env }
const environmentKeys = ['NODE_ENV', 'REPLIT_DEPLOYMENT', 'GOVERNED_EXECUTION_PREVIEW', 'GOVERNED_EXECUTION_PERSISTENCE', 'ORGANIZATION_MEMORY_PREVIEW', 'ORGANIZATION_MEMORY_PERSISTENCE', 'SPINE_GATEWAY_URL', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'PLATFORM_PROVISIONING_URL']
const authority = syntheticExecutionAuthority([scope,
  { ...scope, tenantId: 'tenant-other' }, { ...scope, workspaceId: 'workspace-other' },
])
const app = new Hono()
  .route('/api/governed-execution', createGovernedExecutionRoutes(authority))
  .route('/api/organization-memory', createOrganizationMemoryRoutes({ membership: authority.membership }))
const closedApp = new Hono().route('/api/governed-execution', governedExecutionRoutes)
let keyPair: Awaited<ReturnType<typeof generateKeyPair>>
let server: Server
let token: string
let preparedReply: unknown
let approvalReply: unknown
let readbackReply: unknown
let disconnectApproval: boolean
let readbackStatus: number
type Call = { tool: string; authorization?: string; arguments: Record<string, unknown> }
let calls: Call[]
let durableFixture: ReturnType<typeof openGovernedSqlFixture> | undefined
let fixtureDirectory: string | undefined

beforeAll(async () => { keyPair = await generateKeyPair('RS256') })

beforeEach(async () => {
  vi.restoreAllMocks()
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
  process.env.NODE_ENV = 'test'
  delete process.env.REPLIT_DEPLOYMENT
  process.env.GOVERNED_EXECUTION_PREVIEW = '0'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ORGANIZATION_MEMORY_PREVIEW = '0'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  const store = createGovernedExecutionStore()
  const binding = await store.getBinding(scope.tenantId, scope.workspaceId, bindingId)
  if (!binding) throw new Error('fixture_binding_missing')
  // Synthetic test authorization only: no OAuth flow or provider credential.
  await store.putBinding({ ...binding, lifecycleStage: 'authorized', capabilityId: 'connector.binding.suspend' })
  preparedReply = { planHash, correlationId }
  approvalReply = successfulAck()
  readbackReply = successfulReadback()
  disconnectApproval = false
  readbackStatus = 200
  calls = []
  const publicJwk = await exportJWK(keyPair.publicKey)
  server = createServer(async (request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [publicJwk] }))
      return
    }
    const prefix = '/api/v1/spine-network/tools/'
    if (request.method !== 'POST' || !request.url?.startsWith(prefix)) {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const tool = request.url.slice(prefix.length)
    calls.push({ tool, authorization: request.headers.authorization, arguments: JSON.parse(body).arguments })
    if (tool === 'approve_action' && disconnectApproval) {
      // The fixture accepted the request, then the transport lost its outcome.
      response.destroy()
      return
    }
    const reply = tool === 'prepare_action' ? preparedReply : tool === 'approve_action' ? approvalReply : readbackReply
    response.writeHead(tool === 'get_entity_detail' ? readbackStatus : 200, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture_gateway_missing')
  const base = `http://127.0.0.1:${address.port}`
  process.env.SPINE_GATEWAY_URL = base
  process.env.ONE_AUTH_JWKS_URL = `${base}/jwks`
  process.env.ONE_AUTH_ISSUER = base
  process.env.ONE_AUTH_AUDIENCE = 'spine-governed-loopback-fixture'
  token = await scopedToken(scope)
})

afterEach(async () => {
  vi.restoreAllMocks()
  if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  durableFixture?.close()
  durableFixture = undefined
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true })
  fixtureDirectory = undefined
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
  for (const key of environmentKeys) {
    if (originalEnvironment[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnvironment[key]
  }
})

async function request(path: string, body?: unknown) {
  return app.request(path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
}
async function scopedToken(principalScope: typeof scope) {
  return new SignJWT({ runtime_profile: 'development', profile_verified: true, tenant_id: principalScope.tenantId, workspace_id: principalScope.workspaceId, binding_subject_id: 'fixture-reviewer', binding_subject_type: 'user' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setSubject('fixture-reviewer')
    .setIssuer(process.env.ONE_AUTH_ISSUER!).setAudience(process.env.ONE_AUTH_AUDIENCE!).setExpirationTime('5m').sign(keyPair.privateKey)
}
async function prepare() {
  const response = await request('/api/governed-execution/proposals', proposal)
  expect(response.status).toBe(201)
  const result = await response.json() as { plan: { createdBy: string } }
  expect(result).toMatchObject({ state: 'approval_required', dispatched: false, plan: { planHash, correlationId } })
  return result
}
const approve = () => request(`/api/governed-execution/approvals/${planHash}`, { auditReason: 'Reviewed the isolated fixture plan', reviewedPlanHash: planHash })
const readback = () => request(`/api/governed-execution/receipts/${planHash}/readback`, {})
const count = (tool: string) => calls.filter(call => call.tool === tool).length
async function projection(): Promise<OrganizationMemoryProjection> {
  const response = await request('/api/organization-memory/projection')
  expect(response.status).toBe(200)
  return response.json() as Promise<OrganizationMemoryProjection>
}
const projectionEvents = async () => (await createOrganizationMemoryStore().listEvents(scope.tenantId, scope.workspaceId)).filter(event => event.approvedPlanHash === planHash)

async function durableExecutionStore(governedReceipts = true) {
  const binding = await createGovernedExecutionStore().getBinding(scope.tenantId, scope.workspaceId, bindingId)
  if (!binding) throw new Error('fixture_binding_missing')
  fixtureDirectory = mkdtempSync(join(tmpdir(), 'spine-governed-route-'))
  const filename = join(fixtureDirectory, 'execution.sqlite')
  const open = () => openGovernedSqlFixture(filename, { Store: executionDatabase.MysqlExecutionStore, governedReceipts })
  durableFixture = open()
  await durableFixture.store.putBinding(binding)
  vi.spyOn(executionDatabase, 'createGovernedExecutionStore').mockImplementation(() => durableFixture!.store)
  return {
    store: () => durableFixture!.store,
    db: () => durableFixture!.db,
    commands: () => durableFixture!.commands,
    restart: () => { durableFixture!.close(); durableFixture = open() },
  }
}

function seedLegacyReceipt(fixture: Awaited<ReturnType<typeof durableExecutionStore>>, legacyPlanHash = planHash) {
  const timestamp = '2026-12-13T00:00:00.000Z'
  fixture.db().prepare('INSERT INTO onboarding_plans (plan_hash) VALUES (?)').run(legacyPlanHash)
  fixture.db().prepare(`INSERT INTO execution_receipts
    (id, plan_hash, provider, idempotency_key, stage, provider_receipt, independent_readback, canonical_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('legacy-onboarding-receipt', legacyPlanHash, 'salesforce', legacyPlanHash, 'reconciled', JSON.stringify({ historical: true, evidence: 'untrusted-provider-value' }), JSON.stringify({ historicalReadback: true }), 'legacy-version', timestamp, timestamp)
  return fixture.db().prepare('SELECT * FROM execution_receipts').all()
}

describe('governed execution routes through a loopback MCP gateway', () => {
  it('keeps default routes closed when a signed identity has no current membership authority', async () => {
    const response = await closedApp.request('/api/governed-execution/proposals', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(proposal),
    })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ reason: 'current_membership_authority_unconfigured' })
    expect(calls).toEqual([])
    expect(await createGovernedExecutionStore().listPlans(scope.tenantId, scope.workspaceId)).toEqual([])
  })

  it.each([
    { body: { auditReason: 'Missing reviewed plan' }, status: 400 },
    { body: { auditReason: 'Reviewed another plan', reviewedPlanHash: `sha256:${'b'.repeat(64)}` }, status: 409 },
  ])('does not authorize or dispatch an approval without its exact reviewed plan %j', async ({ body, status }) => {
    await prepare()
    const approveAuthority = vi.spyOn(authority, 'approveFrozenPlan')
    const response = await request(`/api/governed-execution/approvals/${planHash}`, body)
    expect(response.status).toBe(status)
    expect(approveAuthority).not.toHaveBeenCalled()
    expect(count('approve_action')).toBe(0)
    expect((await createGovernedExecutionStore().getPlan(planHash))?.state).toBe('proposal')
    expect(await createGovernedExecutionStore().getReceipt(scope, planHash)).toBeNull()
  })

  it('forwards the authenticated frozen plan and preserves approval provenance through receipt, event and Workbench projection', async () => {
    const before = await projection()
    await prepare()
    expect(calls[0]).toEqual({ tool: 'prepare_action', authorization: `Bearer ${token}`, arguments: {
      capability_id: proposal.operation, intent: proposal.intent,
      input: { expectedState: proposal.expectedState, context: { ...scope, bindingId, operation: proposal.operation, payload: proposal.payload } },
    } })
    const response = await approve()
    expect(response.status).toBe(200)
    const result = await response.json() as { receipt: { id: string } }
    expect(result).toMatchObject({ state: 'reconciled', planHash, receipt: { planHash, stage: 'reconciled', evidence: 'observed', independentReadback: successfulReadback() }, audit: { planHash, correlationId, readback: 'matched' } })
    const receiptResponse = await request(`/api/governed-execution/receipts/${planHash}`)
    expect(receiptResponse.status).toBe(200)
    expect(await receiptResponse.json()).toMatchObject({ receipt: { id: result.receipt.id, planHash, stage: 'reconciled' } })
    const events = await projectionEvents()
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event).toMatchObject({ approvedPlanHash: planHash, correlationId, originEventId: `${planHash}:projection`, evidence: 'observed' })
    expect(event.planHash).not.toBe(planHash)
    expect(event.eventHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    const current = await projection()
    expect(current.revision).toBe(before.revision + 1)
    expect(current.recentEvents[0]).toEqual(event)
    expect(current.connectors.find(connector => connector.connectionId === bindingId)).toMatchObject({ approvedPlanHash: planHash, eventHash: event.eventHash, originEventId: event.originEventId, readback: 'matched', state: 'reconciled' })
    expect(calls.map(call => call.tool)).toEqual(['prepare_action', 'approve_action', 'get_entity_detail'])
    expect(calls.every(call => call.authorization === `Bearer ${token}`)).toBe(true)
    expect(calls[1].arguments).toEqual({ execution_plan_ref: planHash, review_notes: 'Reviewed the isolated fixture plan' })
    expect(calls[2].arguments).toEqual({ entity_id: entityId })
  })

  it.each([
    ['null', null], ['array', []], ['partial state', { entity: { state: 'suspended' } }],
    ['partial identity', { entity: { id: entityId } }], ['wrong entity', { entity: { id: 'another-account', state: 'suspended' } }],
    ['wrong state', { entity: { id: entityId, state: 'enabled' } }],
    ['error wrapper', { error: 'upstream_failed', entity: { id: entityId, state: 'suspended' } }],
    ['nested provider error', { data: { isError: true, entity: { id: entityId, state: 'suspended' } } }],
    ['sample wrapper', { evidence: 'development_sample', entity: { id: entityId, state: 'suspended' } }],
    ['sample leaf', { entity: { id: entityId, state: 'suspended', simulated: true } }],
    ['ambiguous entity and record', { entity: { id: entityId, state: 'suspended' }, record: { id: entityId, state: 'suspended' } }],
  ])('denies %s readback without changing canonical memory', async (_name, reply) => {
    const before = await projection()
    await prepare()
    readbackReply = reply
    const response = await approve()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ state: 'readback_failed', receipt: { stage: 'readback_failed', canonicalVersion: null }, audit: { readback: 'mismatch' } })
    expect((await projection()).revision).toBe(before.revision)
    expect(await projectionEvents()).toHaveLength(0)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
  })

  it.each([
    ['null', null], ['missing dispatch', { state: 'executed_unverified', planHash }],
    ['wrong plan', { ...successfulAck(), planHash: `sha256:${'b'.repeat(64)}` }],
    ['human verification pending', { state: 'human_verification_pending', planHash, dispatched: false }],
    ['provider error', { ...successfulAck(), error: 'provider_failed' }],
    ['sample', { ...successfulAck(), evidence: 'development_approval_only' }],
  ])('does not read or project after a %s approval acknowledgement', async (_name, reply) => {
    const before = await projection()
    await prepare()
    approvalReply = reply
    const response = await approve()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ state: 'execution_failed', receipt: { stage: 'execution_failed', canonicalVersion: null }, audit: { readback: 'not_observed' } })
    expect(count('get_entity_detail')).toBe(0)
    expect((await projection()).revision).toBe(before.revision)
    expect(await projectionEvents()).toHaveLength(0)
  })

  it.each([
    ['missing hash', {}], ['error with hash', { error: 'denied', planHash }],
    ['conflicting hashes', { planHash, execution_plan_ref: `sha256:${'b'.repeat(64)}` }],
  ])('does not persist a proposal from a %s prepare response', async (_name, reply) => {
    preparedReply = reply
    const response = await request('/api/governed-execution/proposals', proposal)
    expect(response.status).toBe(503)
    expect(await createGovernedExecutionStore().listPlans(scope.tenantId, scope.workspaceId)).toHaveLength(0)
    expect(count('approve_action')).toBe(0)
  })

  it('rejects empty assertions before contacting the provider', async () => {
    const response = await request('/api/governed-execution/proposals', { ...proposal, expectedState: {} })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ state: 'failed', reason: 'readback_plan_invalid:readback_assertions_invalid' })
    expect(calls).toHaveLength(0)
  })

  it('rejects a sample-authorized binding outside explicit preview before contacting the provider', async () => {
    const store = createGovernedExecutionStore()
    const binding = await store.getBinding(scope.tenantId, scope.workspaceId, bindingId)
    await store.putBinding({ ...binding!, lifecycleStage: 'authorized_sample' })
    const response = await request('/api/governed-execution/proposals', proposal)
    expect(response.status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('requires a verified scoped principal before reaching the provider', async () => {
    const response = await app.request('/api/governed-execution/proposals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(proposal) })
    expect(response.status).toBe(401)
    expect(calls).toHaveLength(0)
  })
})

describe('governed execution fault and retry ordering using isolated memory stores', () => {
  it('persists the execution claim and intent before an ambiguous HTTP dispatch, then refuses redispatch', async () => {
    const before = await projection()
    await prepare()
    disconnectApproval = true
    const first = await approve()
    expect(first.status).toBe(503)
    const store = createGovernedExecutionStore()
    expect(await store.getPlan(planHash)).toMatchObject({ state: 'executing' })
    const receipt = await store.getReceipt(scope, planHash)
    expect(receipt).toMatchObject({ stage: 'executing', providerReceipt: null, independentReadback: null })
    disconnectApproval = false
    for (const retry of [approve, readback]) {
      const response = await retry()
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ reason: 'execution_outcome_unknown', reconciled: false })
    }
    expect((await store.getReceipt(scope, planHash))?.id).toBe(receipt?.id)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(0)
    expect((await projection()).revision).toBe(before.revision)
  })

  it('does not dispatch if intent persistence fails after the claim, including on retry', async () => {
    await prepare()
    const store = createGovernedExecutionStore()
    vi.spyOn(store, 'putReceipt').mockRejectedValueOnce(new Error('fixture_intent_write_failed'))
    expect((await approve()).status).toBe(503)
    expect(await store.getPlan(planHash)).toMatchObject({ state: 'executing' })
    expect(await store.getReceipt(scope, planHash)).toBeNull()
    const retry = await approve()
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({ reason: 'execution_claim_pending' })
    expect(count('approve_action')).toBe(0)
    expect(await projectionEvents()).toHaveLength(0)
  })

  it('retries independent readback after an HTTP error without redispatching', async () => {
    await prepare()
    readbackStatus = 502
    expect((await approve()).status).toBe(503)
    expect(await createGovernedExecutionStore().getReceipt(scope, planHash)).toMatchObject({ providerReceipt: successfulAck(), canonicalVersion: null })
    expect(await projectionEvents()).toHaveLength(0)
    readbackStatus = 200
    const retry = await readback()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ state: 'reconciled' })
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(2)
    expect(await projectionEvents()).toHaveLength(1)
  })

  it('repairs a projection append failure from the persisted verified readback without another provider call', async () => {
    const before = await projection()
    await prepare()
    vi.spyOn(createOrganizationMemoryStore(), 'appendEventOnce').mockRejectedValueOnce(new Error('fixture_projection_write_failed'))
    expect((await approve()).status).toBe(503)
    const receipt = await createGovernedExecutionStore().getReceipt(scope, planHash)
    expect(receipt).toMatchObject({ stage: 'verifying_readback', independentReadback: successfulReadback() })
    expect((await projection()).revision).toBe(before.revision)
    const retry = await approve()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ state: 'reconciled', receipt: { id: receipt?.id } })
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
    expect(await projectionEvents()).toHaveLength(1)
    expect((await projection()).revision).toBe(before.revision + 1)
  })

  it('repairs receipt finalization after the canonical event committed without duplicating the event', async () => {
    const before = await projection()
    await prepare()
    const store = createGovernedExecutionStore()
    const putReceipt = store.putReceipt.bind(store)
    let failed = false
    vi.spyOn(store, 'putReceipt').mockImplementation(async (receiptScope, receipt: GovernedExecutionReceipt) => {
      if (receipt.stage === 'reconciled' && !failed) {
        failed = true
        throw new Error('fixture_receipt_finalize_failed')
      }
      return putReceipt(receiptScope, receipt)
    })
    expect((await approve()).status).toBe(503)
    expect((await store.getReceipt(scope, planHash))?.stage).toBe('verifying_readback')
    const [committed] = await projectionEvents()
    expect(committed).toBeDefined()
    const retry = await readback()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ state: 'reconciled' })
    expect(await projectionEvents()).toEqual([committed])
    expect((await projection()).revision).toBe(before.revision + 1)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
  })

  it('claims concurrent approvals once and keeps repeated route readback idempotent', async () => {
    const before = await projection()
    await prepare()
    const responses = await Promise.all([approve(), approve()])
    expect(responses.some(response => response.status === 200)).toBe(true)
    expect(responses.every(response => [200, 409].includes(response.status))).toBe(true)
    const receipt = await createGovernedExecutionStore().getReceipt(scope, planHash)
    const [firstEvent] = await projectionEvents()
    for (const retry of [approve, readback, readback]) {
      const response = await retry()
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ state: 'reconciled', receipt: { id: receipt?.id, planHash } })
    }
    expect(count('approve_action')).toBe(1)
    expect(await projectionEvents()).toEqual([firstEvent])
    expect((await projection()).revision).toBe(before.revision + 1)
  })

  it('refuses a rejection that loses to a concurrent execution claim without recording a rejection event', async () => {
    await prepare()
    const store = createGovernedExecutionStore()
    const markRejected = store.markRejected.bind(store)
    vi.spyOn(store, 'markRejected').mockImplementation(async (...args) => {
      // Pause the rejection immediately before its conditional write and let a
      // complete approval route win, then resume the stale rejection write.
      const winner = await approve()
      expect(winner.status).toBe(200)
      expect(await winner.json()).toMatchObject({ state: 'reconciled' })
      await markRejected(...args)
    })
    const response = await request(`/api/governed-execution/approvals/${planHash}/reject`, { auditReason: 'Stale fixture rejection after execution won', reviewedPlanHash: planHash })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ reason: 'plan_not_approvable' })
    expect((await store.getPlan(planHash))?.state).toBe('executing')
    expect((await store.listSync(scope.tenantId, scope.workspaceId)).some(event => event.state === 'proposal_rejected')).toBe(false)
    expect((await approve()).status).toBe(200)
    expect(count('approve_action')).toBe(1)
    expect(await projectionEvents()).toHaveLength(1)
  })
})

describe('real governed routes with the MySQL adapter and a durable SQLite compatibility fixture', () => {
  // The SQL fixture translates MySQL syntax/results; it is deliberately not a
  // MySQL engine, migration, container smoke or live authorization proof.
  // Organization-memory events still use the isolated memory store above.
  it('holds a legacy receipt collision for review without claiming, importing or changing the historical receipt', async () => {
    const fixture = await durableExecutionStore()
    await prepare()
    const legacyRows = seedLegacyReceipt(fixture)
    const first = await approve()
    expect(first.status).toBe(409)
    expect(await first.json()).toMatchObject({ reason: 'legacy_governed_receipt_requires_review', reconciled: false })
    expect(await fixture.store().getPlan(planHash)).toMatchObject({ state: 'proposal' })
    await expect(fixture.store().getReceipt(scope, planHash)).rejects.toThrow('legacy_governed_receipt_requires_review')
    expect(fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()).toHaveLength(0)
    expect(fixture.db().prepare('SELECT * FROM execution_receipts').all()).toEqual(legacyRows)
    expect(count('approve_action')).toBe(0)

    fixture.restart()
    for (const retry of [approve, readback, () => request('/api/governed-execution/receipts')]) {
      const response = await retry()
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ reason: 'legacy_governed_receipt_requires_review' })
    }
    expect(fixture.db().prepare('SELECT * FROM execution_receipts').all()).toEqual(legacyRows)
    expect(fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()).toHaveLength(0)
    expect(count('approve_action')).toBe(0)
    expect(count('get_entity_detail')).toBe(0)
    expect(await projectionEvents()).toHaveLength(0)
  })

  it('fails before dispatch with the old schema and leaves old receipt data unchanged across reopen', async () => {
    const fixture = await durableExecutionStore(false)
    const legacyRows = seedLegacyReceipt(fixture, 'unrelated-onboarding-plan')
    await prepare()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await approve()
      expect(response.status).toBe(503)
      expect(await response.json()).toMatchObject({ state: 'failed', reconciled: false })
      expect(await fixture.store().getPlan(planHash)).toMatchObject({ state: 'proposal' })
      expect(fixture.db().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='governed_execution_receipts'").all()).toHaveLength(0)
      expect(fixture.db().prepare('SELECT * FROM execution_receipts').all()).toEqual(legacyRows)
      fixture.restart()
    }
    expect(count('approve_action')).toBe(0)
    expect(count('get_entity_detail')).toBe(0)
    expect(await projectionEvents()).toHaveLength(0)
  })

  it('resumes a durably acknowledged execution after a store restart without repeating the provider write', async () => {
    const before = await projection()
    const fixture = await durableExecutionStore()
    await prepare()
    const store = fixture.store()
    const putReceipt = store.putReceipt.bind(store)
    vi.spyOn(store, 'putReceipt').mockImplementation(async (receiptScope, receipt) => {
      const saved = await putReceipt(receiptScope, receipt)
      if (receipt.stage === 'executing' && receipt.providerReceipt !== null) throw new Error('fixture_crash_after_durable_ack')
      return saved
    })
    expect((await approve()).status).toBe(503)
    const accepted = await store.getReceipt(scope, planHash)
    expect(accepted).toMatchObject({ stage: 'executing', evidence: 'observed', providerReceipt: successfulAck(), independentReadback: null })
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(0)
    expect((await projection()).revision).toBe(before.revision)

    fixture.restart()
    expect(await fixture.store().getReceipt(scope, planHash)).toEqual(accepted)
    const retry = await approve()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ state: 'reconciled', receipt: { id: accepted?.id, planHash, evidence: 'observed' } })
    const [event] = await projectionEvents()
    expect(event).toMatchObject({ approvedPlanHash: planHash, originEventId: `${planHash}:projection` })
    expect((await projection()).revision).toBe(before.revision + 1)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
    const finalized = await fixture.store().getReceipt(scope, planHash)
    fixture.restart()
    expect(await fixture.store().getReceipt(scope, planHash)).toEqual(finalized)
    expect((await readback()).status).toBe(200)
    expect(await projectionEvents()).toEqual([event])
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
  })

  it('isolates a new governed receipt by tenant and workspace at both the adapter and authenticated routes', async () => {
    const fixture = await durableExecutionStore()
    await prepare()
    expect((await approve()).status).toBe(200)
    const receipt = await fixture.store().getReceipt(scope, planHash)
    expect(receipt).toBeTruthy()
    const stored = fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ tenant_id: scope.tenantId, workspace_id: scope.workspaceId, plan_hash: planHash, evidence: 'observed' })
    expect(JSON.parse(String(stored[0].provider_receipt))).toEqual(successfulAck())
    expect(fixture.db().prepare('SELECT * FROM execution_receipts').all()).toHaveLength(0)
    expect(fixture.db().prepare('SELECT * FROM onboarding_plans').all()).toHaveLength(0)
    const ownerToken = token
    for (const other of [{ ...scope, tenantId: 'tenant-other' }, { ...scope, workspaceId: 'workspace-other' }]) {
      await expect(fixture.store().getReceipt(other, planHash)).rejects.toThrow('plan_not_found')
      await expect(fixture.store().putReceipt(other, receipt!)).rejects.toThrow('plan_not_found')
      expect(await fixture.store().listReceipts(other.tenantId, other.workspaceId)).toHaveLength(0)
      token = await scopedToken(other)
      for (const action of [approve, readback, () => request(`/api/governed-execution/receipts/${planHash}`)]) {
        const response = await action()
        expect(response.status).toBe(404)
        expect(await response.json()).toMatchObject({ reason: 'plan_not_found' })
      }
      const listing = await request('/api/governed-execution/receipts')
      expect(listing.status).toBe(200)
      expect(await listing.json()).toMatchObject({ receipts: [] })
    }
    token = ownerToken
    fixture.restart()
    expect(await fixture.store().getReceipt(scope, planHash)).toEqual(receipt)
    expect(fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()).toEqual(stored)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
    expect(await projectionEvents()).toHaveLength(1)
  })

  it('preserves one scoped durable receipt across concurrent approvals and reopened reconciliation', async () => {
    const fixture = await durableExecutionStore()
    await prepare()
    const responses = await Promise.all([approve(), approve()])
    expect(responses.some(response => response.status === 200)).toBe(true)
    expect(responses.every(response => [200, 409].includes(response.status))).toBe(true)
    const rows = fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ tenant_id: scope.tenantId, workspace_id: scope.workspaceId, stage: 'reconciled', evidence: 'observed' })
    const events = await projectionEvents()
    expect(events).toHaveLength(1)
    fixture.restart()
    for (const retry of [approve, readback]) expect((await retry()).status).toBe(200)
    expect(fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()).toEqual(rows)
    expect(await projectionEvents()).toEqual(events)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
  })

  it('does not bypass a legacy collision when a reconciled scoped receipt already exists', async () => {
    const fixture = await durableExecutionStore()
    await prepare()
    expect((await approve()).status).toBe(200)
    const rows = fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()
    const events = await projectionEvents()
    const legacyRows = seedLegacyReceipt(fixture)
    fixture.restart()
    for (const retry of [approve, readback]) {
      const response = await retry()
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ reason: 'legacy_governed_receipt_requires_review' })
    }
    expect(fixture.db().prepare('SELECT * FROM governed_execution_receipts').all()).toEqual(rows)
    expect(fixture.db().prepare('SELECT * FROM execution_receipts').all()).toEqual(legacyRows)
    expect(await projectionEvents()).toEqual(events)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)
  })
})

describe('current execution authority at the actual HTTP boundary', () => {
  it('rejects machine-backed membership as interactive human approval', async () => {
    await prepare()
    const original = authority.membership!
    vi.spyOn(authority, 'membership').mockImplementation(async input => {
      const result = await original(input)
      return result.ok ? { ...result, actor: { ...result.actor, credentialKind: 'gateway_assertion' as const } } : result
    })
    const response = await approve()
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'interactive_human_required' })
    expect(count('approve_action')).toBe(0)
  })

  it('rechecks membership after canonical approval callback before claiming or dispatching', async () => {
    await prepare()
    const original = authority.approveFrozenPlan!
    vi.spyOn(authority, 'approveFrozenPlan').mockImplementation(async input => {
      const result = await original(input)
      vi.spyOn(authority, 'membership').mockResolvedValue({ ok: false, status: 403, code: 'synthetic_membership_revoked' })
      return result
    })
    expect((await approve()).status).toBe(403)
    expect((await createGovernedExecutionStore().getPlan(planHash))?.state).toBe('proposal')
    expect(count('approve_action')).toBe(0)
  })

  it.each(['planHash', 'tenantId', 'workspaceId', 'actorId', 'approvedBy', 'connectionId', 'capabilityId', 'toolCapabilityId'] as const)('rejects callback claims with a mismatched %s without dispatch', async field => {
    await prepare()
    const original = authority.approveFrozenPlan!
    vi.spyOn(authority, 'approveFrozenPlan').mockImplementation(async input => ({ ...await original(input), [field]: `wrong-${field}` }))
    const response = await approve()
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'frozen_plan_approval_mismatch' })
    expect(count('approve_action')).toBe(0)
  })

  it('rejects a personal binding in the organization execution path', async () => {
    const store = createGovernedExecutionStore()
    const binding = await store.getBinding(scope.tenantId, scope.workspaceId, bindingId)
    await store.putBinding({ ...binding!, subjectType: 'user', subjectId: 'fixture-reviewer' })
    const response = await request('/api/governed-execution/proposals', proposal)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'organization_owned_binding_required' })
    expect(count('prepare_action')).toBe(0)
  })
})

describe('verified identity stays distinct from binding subject', () => {
  it.each(['sub', 'exp'])('requires JWT %s even if a binding subject is present', async missing => {
    let jwt = new SignJWT({ runtime_profile: 'development', profile_verified: true, tenant_id: scope.tenantId, workspace_id: scope.workspaceId, binding_subject_id: 'fixture-reviewer', binding_subject_type: 'user' })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(process.env.ONE_AUTH_ISSUER!).setAudience(process.env.ONE_AUTH_AUDIENCE!)
    if (missing !== 'sub') jwt = jwt.setSubject('fixture-reviewer')
    if (missing !== 'exp') jwt = jwt.setExpirationTime('5m')
    token = await jwt.sign(keyPair.privateKey)
    const response = await request('/api/governed-execution/proposals', proposal)
    expect(response.status).toBe(401)
    expect(count('prepare_action')).toBe(0)
  })

  it('uses the verified human sub rather than an organization binding subject', async () => {
    token = await new SignJWT({ runtime_profile: 'development', profile_verified: true, tenant_id: scope.tenantId, workspace_id: scope.workspaceId, binding_subject_id: scope.tenantId, binding_subject_type: 'organization' })
      .setProtectedHeader({ alg: 'RS256' }).setSubject('fixture-reviewer').setIssuer(process.env.ONE_AUTH_ISSUER!).setAudience(process.env.ONE_AUTH_AUDIENCE!).setExpirationTime('5m').sign(keyPair.privateKey)
    await prepare()
    expect((await createGovernedExecutionStore().getPlan(planHash))?.createdBy).toBe('fixture-reviewer')
    expect((await approve()).status).toBe(200)
    expect((await createGovernedExecutionStore().getPlan(planHash))?.approvedBy).toBe('fixture-reviewer')
  })

  it('reloads an organization binding revoked by the approval callback before claiming', async () => {
    await prepare()
    const original = authority.approveFrozenPlan!
    vi.spyOn(authority, 'approveFrozenPlan').mockImplementation(async input => {
      const result = await original(input)
      await createGovernedExecutionStore().putBinding({ ...input.binding, lifecycleStage: 'revoked' })
      return result
    })
    expect((await approve()).status).toBe(403)
    expect((await createGovernedExecutionStore().getPlan(planHash))?.state).toBe('proposal')
    expect(count('approve_action')).toBe(0)
  })
})

it('does not let a global provisioning URL bypass reviewed onboarding execution authority', async () => {
  const input = { organization: 'Acme', workspace: 'Revenue', businessModel: 'product' as const, industry: 'Technology', role: 'Owner', environment: 'Development' as const,
    operatingProfile: 'fixture', focus: 'fixture', requestedProfile: 'development' as const, objectives: [], applications: [], entryIntent: 'platform' as const }
  const request = new Request('https://platform.fixture/onboarding', { headers: { authorization: `Bearer ${token}` } })
  const plan = await freezeOnboardingPlan(input, request)
  process.env.PLATFORM_PROVISIONING_URL = `${process.env.ONE_AUTH_ISSUER}/provision-must-not-call`
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  expect(await provisionOnboarding(plan.planHash, request)).toMatchObject({ state: 'unavailable', provisioned: false, reason: 'onboarding_execution_authority_unconfigured' })
  expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/provision-must-not-call'))).toBe(false)
  const foreign = await freezeOnboardingPlan({ ...input, organization: 'Unrelated fixture company' }, request)
  expect(foreign.runtimeProfileVerified).toBe(false)
})
