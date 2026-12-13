import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, createPublicKey, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { isAbsolute } from 'node:path'
import { Hono } from 'hono'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise'
import * as executionDatabase from '../../../packages/database/src/governed-execution'
import { createOrganizationMemoryStore, type OrganizationMemoryStore } from '../../../packages/database/src/organization-memory'
import type { GovernedExecutionReceipt } from '../../../contracts/governed-execution'
import { createGovernedExecutionRoutes } from './routes/governed-execution'
import { createOrganizationMemoryRoutes } from './routes/organization-memory'
import { syntheticExecutionAuthority } from './test-support/current-authority'

// This suite never selects a default database. Only the dedicated harness may
// enable it, with a private manifest and a matching generated loopback URL.
// MySQL and the Hono/SQL adapters are real; JWT issuer and MCP are synthetic.
type Scope = { tenantId: string; workspaceId: string }
type HarnessManifest = Scope & {
  version: 1
  runId: string
  database: string
  host: '127.0.0.1'
  port: number
  user: string
  otherTenantId: string
  otherWorkspaceId: string
  bindingId: string
  guardToken: string
  serverPublicKeySha256: string
  legacyPlanHash: string
  legacyReceiptId: string
}

function harnessConfiguration(): { manifest: HarnessManifest; url: string } {
  try {
    const filename = process.env.MYSQL_RECEIPT_SCOPE_FILE
    if (!filename || !isAbsolute(filename)) throw new Error()
    const file = lstatSync(filename)
    if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o777) !== 0o600) throw new Error()
    const manifest = JSON.parse(readFileSync(filename, 'utf8')) as HarnessManifest
    const identifier = (value: unknown, maximum: number) => typeof value === 'string' && /^[A-Za-z0-9_:-]+$/.test(value) && value.length <= maximum
    if (manifest.version !== 1 || !/^[A-Za-z0-9_-]{8,40}$/.test(manifest.runId)
      || manifest.database !== `spine_receipt_${manifest.runId}` || manifest.host !== '127.0.0.1'
      || !Number.isInteger(manifest.port) || manifest.port < 1024 || manifest.port > 65535
      || !identifier(manifest.user, 32) || manifest.user === 'root'
      || !identifier(manifest.tenantId, 64) || !identifier(manifest.workspaceId, 64)
      || !identifier(manifest.otherTenantId, 64) || !identifier(manifest.otherWorkspaceId, 64)
      || manifest.tenantId === manifest.otherTenantId || manifest.workspaceId === manifest.otherWorkspaceId
      || !identifier(manifest.bindingId, 96) || !identifier(manifest.legacyReceiptId, 96)
      || !/^sha256:[a-f0-9]{64}$/.test(manifest.legacyPlanHash)
      || !/^[a-f0-9]{64}$/.test(manifest.serverPublicKeySha256)
      || typeof manifest.guardToken !== 'string' || manifest.guardToken.length < 24
      || manifest.guardToken !== process.env.MYSQL_RECEIPT_HARNESS_TOKEN) throw new Error()
    const url = process.env.DATABASE_URL
    if (!url || url !== process.env.DEV_DATABASE_URL) throw new Error()
    const parsed = new URL(url)
    const parameters = [...parsed.searchParams.entries()]
    if (parameters.length !== 1 || parameters[0][0] !== 'serverPublicKey') throw new Error()
    const serverPublicKey: unknown = JSON.parse(parameters[0][1])
    if (typeof serverPublicKey !== 'string'
      || !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(serverPublicKey)
      || createPublicKey(serverPublicKey).type !== 'public'
      || createHash('sha256').update(serverPublicKey).digest('hex') !== manifest.serverPublicKeySha256) throw new Error()
    if (parsed.protocol !== 'mysql:' || parsed.hostname !== manifest.host || Number(parsed.port) !== manifest.port
      || parsed.pathname !== `/${manifest.database}` || decodeURIComponent(parsed.username) !== manifest.user
      || !parsed.password || parsed.hash
      || process.env.NODE_ENV !== 'test' || process.env.GOVERNED_EXECUTION_PERSISTENCE !== 'mysql'
      || process.env.ORGANIZATION_MEMORY_PERSISTENCE !== 'mysql') throw new Error()
    return { manifest, url }
  } catch {
    // Never include manifest contents, connection URLs or parse errors in output.
    throw new Error('mysql_receipt_harness_configuration_invalid')
  }
}

const environmentKeys = ['GOVERNED_EXECUTION_PREVIEW', 'ORGANIZATION_MEMORY_PREVIEW', 'REPLIT_DEPLOYMENT', 'SPINE_GATEWAY_URL', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE'] as const
const originalEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let app: Hono

describe.skipIf(process.env.RUN_MYSQL_RECEIPT_TEST !== '1').sequential('governed receipts on harness-owned MySQL', () => {
  let manifest: HarnessManifest
  let scope: Scope
  let pool: Pool | undefined
  let store: executionDatabase.MysqlExecutionStore
  let memoryStore: OrganizationMemoryStore
  let memoryPool: Pool | undefined
  let server: Server | undefined
  let keyPair: Awaited<ReturnType<typeof generateKeyPair>>
  let token: string
  let planHash: string
  let correlationId: string
  let entityId: string
  let calls: { tool: string; arguments: Record<string, unknown> }[] = []
  let approvalBlock: Promise<void> | undefined
  let releaseApproval: (() => void) | undefined

  const count = (tool: string) => calls.filter(call => call.tool === tool).length
  const ack = () => ({ state: 'executed_unverified', planHash, dispatched: true })
  const observed = () => ({ state: 'observed', entity: { id: entityId, state: 'suspended' } })
  const request = (path: string, body?: unknown, bearer = token) => app.request(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const approve = (bearer = token) => request(`/api/governed-execution/approvals/${planHash}`, { auditReason: 'Reviewed the isolated MySQL receipt fixture', reviewedPlanHash: planHash }, bearer)
  const readback = (bearer = token) => request(`/api/governed-execution/receipts/${planHash}/readback`, {}, bearer)

  async function scopedToken(tokenScope: Scope) {
    const subject = `fixture-reviewer-${manifest.runId}`
    return new SignJWT({ runtime_profile: 'development', profile_verified: true, tenant_id: tokenScope.tenantId,
      workspace_id: tokenScope.workspaceId, binding_subject_id: subject, binding_subject_type: 'user' })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setSubject(subject)
      .setIssuer(process.env.ONE_AUTH_ISSUER!).setAudience(process.env.ONE_AUTH_AUDIENCE!)
      .setExpirationTime('5m').sign(keyPair.privateKey)
  }

  async function rows(sql: string, values: unknown[] = []) {
    const [result] = await pool!.query<RowDataPacket[]>(sql, values)
    return result
  }

  async function prepare() {
    const response = await request('/api/governed-execution/proposals', {
      bindingId: manifest.bindingId, operation: 'connector.binding.suspend', payload: { accountId: entityId },
      expectedState: { state: 'suspended' }, intent: 'Suspend the isolated MySQL fixture binding',
    })
    await expectStatus(response, 201)
    expect(await response.json()).toMatchObject({ state: 'approval_required', dispatched: false, plan: { planHash, ...scope } })
  }

  async function responseDiagnostic(response: Response) {
    const body = await response.clone().json().catch(() => null) as Record<string, unknown> | null
    const code = (value: unknown) => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,159}$/.test(value) ? value : undefined
    const reason = typeof body?.reason === 'string' ? body.reason : ''
    return JSON.stringify({ status: response.status, state: code(body?.state), reason: code(reason),
      ...(reason && !code(reason) ? { reasonRedacted: true, reasonSha256: createHash('sha256').update(reason).digest('hex'),
        sqlOperation: reason.match(/^Failed query:\s*(select|insert|update|delete)\b/i)?.[1]?.toLowerCase(),
        sqlTables: ['governed_action_plans', 'governed_execution_receipts', 'execution_receipts', 'tenant_connector_bindings', 'organization_memory_events', 'organization_profiles', 'sync_journal_events'].filter(table => reason.includes(table)),
      } : {}),
    })
  }

  async function expectStatus(response: Response, status: number) {
    expect(response.status, await responseDiagnostic(response)).toBe(status)
  }

  async function projectionEvents() {
    return (await memoryStore.listEvents(scope.tenantId, scope.workspaceId)).filter(event => event.approvedPlanHash === planHash)
  }

  function caseVariant(value: string) {
    const variant = value.replace(/[A-Za-z]/, letter => letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase())
    expect(variant).not.toBe(value)
    return variant
  }

  const caseVariantScopes = (): Scope[] => [
    { ...scope, tenantId: caseVariant(scope.tenantId) },
    { ...scope, workspaceId: caseVariant(scope.workspaceId) },
  ]

  beforeAll(async () => {
    const configuration = harnessConfiguration()
    manifest = configuration.manifest
    scope = { tenantId: manifest.tenantId, workspaceId: manifest.workspaceId }
    // These explicit current-membership and approval records are synthetic;
    // the JWT verifier, route handlers and receipt/organization stores are real.
    const authority = syntheticExecutionAuthority([scope,
      { ...scope, tenantId: manifest.otherTenantId }, { ...scope, workspaceId: manifest.otherWorkspaceId },
      ...caseVariantScopes(),
    ], { principalId: `fixture-reviewer-${manifest.runId}` })
    app = new Hono().route('/api/governed-execution', createGovernedExecutionRoutes(authority))
      .route('/api/organization-memory', createOrganizationMemoryRoutes({ membership: authority.membership }))
    pool = createPool({ uri: configuration.url, connectionLimit: 6, multipleStatements: false, timezone: 'Z' })
    const [serverIdentity] = await rows('SELECT DATABASE() AS databaseName, VERSION() AS serverVersion')
    expect(serverIdentity.databaseName).toBe(manifest.database)
    expect(String(serverIdentity.serverVersion)).not.toMatch(/mariadb/i)
    // The harness seeds tenant/workspace rows before applying/reapplying migrations.
    expect(await rows('SELECT id FROM tenants WHERE id = ?', [scope.tenantId])).toHaveLength(1)
    expect(await rows('SELECT id FROM workspaces WHERE id = ? AND tenant_id = ?', [scope.workspaceId, scope.tenantId])).toHaveLength(1)
    await pool.execute(`INSERT INTO organization_profiles
      (id, tenant_id, workspace_id, organization, business_model, industry, role, objectives, applications)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [`${scope.tenantId}:${scope.workspaceId}`, scope.tenantId, scope.workspaceId,
      'Synthetic MySQL receipt fixture', 'hybrid', 'Technology & Software', 'CTO / Integration Architect', '[]', '[]'])
    store = new executionDatabase.MysqlExecutionStore(pool)
    vi.spyOn(executionDatabase, 'createGovernedExecutionStore').mockImplementation(() => store)
    process.env.GOVERNED_EXECUTION_PREVIEW = '0'
    process.env.ORGANIZATION_MEMORY_PREVIEW = '0'
    delete process.env.REPLIT_DEPLOYMENT
    memoryStore = createOrganizationMemoryStore()
    expect(memoryStore.kind).toBe('mysql')
    // The existing factory owns a cached pool but exposes no close method. This
    // narrow test-only access closes that real pool; it does not replace its SQL.
    memoryPool = (memoryStore as unknown as { db: { $client: Pool } }).db.$client
    await store.putBinding({ id: manifest.bindingId, ...scope, providerId: 'salesforce', subjectType: 'organization',
      subjectId: scope.tenantId, transport: 'mcp', capabilityId: 'connector.binding.suspend', lifecycleStage: 'authorized',
      oauthCustody: 'synthetic-test-only', credentialRef: `fixture://${manifest.runId}/no-provider-credential`, readbackState: 'not_observed' })
    keyPair = await generateKeyPair('RS256')
    const publicJwk = await exportJWK(keyPair.publicKey)
    server = createServer(async (incoming, response) => {
      try {
        if (incoming.url === '/jwks') {
          response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [publicJwk] }))
          return
        }
        const prefix = '/api/v1/spine-network/tools/'
        if (incoming.method !== 'POST' || !incoming.url?.startsWith(prefix)) { response.writeHead(404).end(); return }
        let body = ''
        for await (const chunk of incoming) body += chunk
        const tool = incoming.url.slice(prefix.length)
        calls.push({ tool, arguments: JSON.parse(body).arguments })
        if (tool === 'approve_action') await approvalBlock
        const result = tool === 'prepare_action' ? { planHash, correlationId } : tool === 'approve_action' ? ack() : tool === 'get_entity_detail' ? observed() : null
        response.writeHead(result === null ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
      } catch { response.writeHead(500).end() }
    })
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('mysql_receipt_fixture_listener_missing')
    const base = `http://127.0.0.1:${address.port}`
    process.env.SPINE_GATEWAY_URL = base
    process.env.ONE_AUTH_JWKS_URL = `${base}/jwks`
    process.env.ONE_AUTH_ISSUER = base
    process.env.ONE_AUTH_AUDIENCE = `spine-mysql-receipt-${manifest.runId}`
  }, 30_000)

  beforeEach(async () => {
    planHash = `sha256:${createHash('sha256').update(`${manifest.runId}:${randomUUID()}`).digest('hex')}`
    correlationId = `corr_${randomUUID()}`
    entityId = `fixture_account_${randomUUID()}`
    token = await scopedToken(scope)
    calls = []
    approvalBlock = undefined
    releaseApproval = undefined
    expect(await store.getBinding(scope.tenantId, scope.workspaceId, manifest.bindingId)).toMatchObject({ lifecycleStage: 'authorized' })
  })

  afterAll(async () => {
    releaseApproval?.()
    if (server?.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server!.close(() => resolve()))
    }
    vi.restoreAllMocks()
    try { if (memoryPool && memoryPool !== pool) await memoryPool.end() }
    finally {
      try { await pool?.end() }
      finally {
        for (const key of environmentKeys) {
          if (originalEnvironment[key] === undefined) delete process.env[key]
          else process.env[key] = originalEnvironment[key]
        }
      }
    }
    // The harness retains generated rows for its restart comparison, then owns
    // complete database/user/server cleanup. This suite never drops a database.
  })

  it('persists first approval and readback with native evidence, without an onboarding parent', async () => {
    await prepare()
    expect(await rows('SELECT plan_hash FROM onboarding_plans WHERE plan_hash = ?', [planHash])).toHaveLength(0)
    const response = await approve()
    await expectStatus(response, 200)
    const result = await response.json() as { receipt: { id: string } }
    expect(result).toMatchObject({ state: 'reconciled', planHash, receipt: { evidence: 'observed', stage: 'reconciled', providerReceipt: ack(), independentReadback: observed() } })
    const saved = await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ tenant_id: scope.tenantId, workspace_id: scope.workspaceId, plan_hash: planHash, evidence: 'observed', stage: 'reconciled' })
    expect(saved[0].provider_receipt).toEqual(ack())
    expect(saved[0].independent_readback).toEqual(observed())
    expect(await rows('SELECT id FROM execution_receipts WHERE plan_hash = ?', [planHash])).toHaveLength(0)
    expect(await new executionDatabase.MysqlExecutionStore(pool!).getReceipt(scope, planHash)).toEqual(await store.getReceipt(scope, planHash))
    const receipt = await request(`/api/governed-execution/receipts/${planHash}`)
    await expectStatus(receipt, 200)
    expect(await receipt.json()).toMatchObject({ receipt: { id: result.receipt.id, evidence: 'observed' } })
    expect(await projectionEvents()).toHaveLength(1)
    const projection = await request('/api/organization-memory/projection')
    await expectStatus(projection, 200)
    expect(await projection.json()).toMatchObject({ profile: scope, revision: 1 })
    expect(calls.map(call => call.tool)).toEqual(['prepare_action', 'approve_action', 'get_entity_detail'])

    // Force the fractional-second boundary that MySQL TIMESTAMP(0) otherwise
    // rounds. Reloading also verifies the store-owned provenance digest.
    const originalEvents = await memoryStore.listEvents(scope.tenantId, scope.workspaceId)
    const fixtureEvent = originalEvents.find(event => event.approvedPlanHash === planHash)!
    const fractionalOrigin = `${planHash}:fractional-roundtrip`
    const fractionalInput = {
      eventType: fixtureEvent.eventType, providerId: fixtureEvent.providerId, connectionId: fixtureEvent.connectionId,
      evidence: fixtureEvent.evidence, correlationId: fixtureEvent.correlationId, planHash: fixtureEvent.planHash,
      payload: { ...fixtureEvent.payload }, occurredAt: '2026-12-13T12:34:56.999Z',
    }
    const written = await memoryStore.appendEventOnce(scope.tenantId, scope.workspaceId, fractionalOrigin, fractionalInput)
    expect(written.occurredAt).toBe('2026-12-13T12:34:56.000Z')
    expect(written.eventHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    const persisted = await rows('SELECT occurred_at FROM organization_memory_events WHERE tenant_id = ? AND workspace_id = ? AND id = ?', [scope.tenantId, scope.workspaceId, written.id])
    expect(persisted).toHaveLength(1)
    expect(new Date(persisted[0].occurred_at).toISOString()).toBe('2026-12-13T12:34:56.000Z')
    const restoredEvents = await memoryStore.listEvents(scope.tenantId, scope.workspaceId)
    const restored = restoredEvents.find(event => event.id === written.id)
    expect(restored).toEqual(written)
    expect(restoredEvents).toHaveLength(originalEvents.length + 1)
    expect(await memoryStore.appendEventOnce(scope.tenantId, scope.workspaceId, fractionalOrigin, fractionalInput)).toEqual(restored)
    expect((await memoryStore.listEvents(scope.tenantId, scope.workspaceId)).filter(event => event.id === written.id)).toHaveLength(1)
  })

  it('claims concurrent approvals once and preserves one receipt on replay', async () => {
    await prepare()
    approvalBlock = new Promise<void>(resolve => { releaseApproval = resolve })
    const attempts = [approve(), approve(), approve()]
    // Delay only the synthetic acknowledgement, widening the real SQL claim race.
    const releaseTimer = setTimeout(() => releaseApproval?.(), 80)
    let responses: Response[]
    try { responses = await Promise.all(attempts) }
    finally { clearTimeout(releaseTimer); releaseApproval?.() }
    const diagnostics = JSON.stringify(await Promise.all(responses.map(responseDiagnostic)))
    expect(responses.some(response => response.status === 200), diagnostics).toBe(true)
    expect(responses.every(response => [200, 409].includes(response.status)), diagnostics).toBe(true)
    expect(count('approve_action')).toBe(1)
    const saved = await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])
    expect(saved).toHaveLength(1)
    expect(saved[0].stage).toBe('reconciled')
    expect(await projectionEvents()).toHaveLength(1)
    store = new executionDatabase.MysqlExecutionStore(pool!)
    for (const retry of [approve, readback]) await expectStatus(await retry(), 200)
    expect(await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])).toEqual(saved)
    expect(await projectionEvents()).toHaveLength(1)
    expect(count('approve_action')).toBe(1)
  })

  it('denies another tenant or workspace at both the SQL adapter and authenticated routes', async () => {
    await prepare()
    await expectStatus(await approve(), 200)
    const receipt = await store.getReceipt(scope, planHash)
    expect(receipt).toBeTruthy()
    const saved = await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])
    for (const other of [{ ...scope, tenantId: manifest.otherTenantId }, { ...scope, workspaceId: manifest.otherWorkspaceId }, ...caseVariantScopes()]) {
      await expect(store.getReceipt(other, planHash)).rejects.toThrow('plan_not_found')
      await expect(store.putReceipt(other, receipt!)).rejects.toThrow('plan_not_found')
      expect(await store.getBinding(other.tenantId, other.workspaceId, manifest.bindingId)).toBeNull()
      expect(await store.listBindings(other.tenantId, other.workspaceId)).toHaveLength(0)
      expect(await store.listPlans(other.tenantId, other.workspaceId)).toHaveLength(0)
      expect(await store.listReceipts(other.tenantId, other.workspaceId)).toHaveLength(0)
      expect(await store.listSync(other.tenantId, other.workspaceId)).toHaveLength(0)
      const otherToken = await scopedToken(other)
      for (const response of [await approve(otherToken), await readback(otherToken), await request(`/api/governed-execution/receipts/${planHash}`, undefined, otherToken)]) {
        await expectStatus(response, 404)
        expect(await response.json()).toMatchObject({ reason: 'plan_not_found' })
      }
      for (const collection of ['bindings', 'plans', 'receipts']) {
        const listing = await request(`/api/governed-execution/${collection}`, undefined, otherToken)
        await expectStatus(listing, 200)
        expect(await listing.json()).toMatchObject({ [collection]: [] })
      }
    }
    expect(await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])).toEqual(saved)
    expect(count('approve_action')).toBe(1)
    expect(count('get_entity_detail')).toBe(1)

    // MySQL's case-insensitive composite FK can accept a child scope whose
    // spelling differs from its parent. Both spellings must quarantine that row.
    for (const other of caseVariantScopes()) {
      try {
        await pool!.execute('UPDATE governed_execution_receipts SET tenant_id=?,workspace_id=? WHERE plan_hash=?', [other.tenantId, other.workspaceId, planHash])
        await expect(store.getReceipt(scope, planHash)).rejects.toThrow('receipt_scope_conflict')
        expect((await store.listReceipts(scope.tenantId, scope.workspaceId)).some(item => item.planHash === planHash)).toBe(false)
        expect(await store.listReceipts(other.tenantId, other.workspaceId)).toHaveLength(0)
        const quarantined = await request(`/api/governed-execution/receipts/${planHash}`)
        await expectStatus(quarantined, 409)
        expect(await quarantined.json()).toMatchObject({ reason: 'receipt_scope_conflict' })
      } finally {
        await pool!.execute('UPDATE governed_execution_receipts SET tenant_id=?,workspace_id=?,updated_at=? WHERE plan_hash=?', [scope.tenantId, scope.workspaceId, saved[0].updated_at, planHash])
      }
    }
    expect(await rows('SELECT * FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])).toEqual(saved)
  })

  it('rolls back a receipt written by the SQL adapter inside a caller-owned MySQL transaction', async () => {
    await prepare()
    const connection = await pool!.getConnection()
    const timestamp = new Date().toISOString()
    const receipt: GovernedExecutionReceipt = { id: `exe_${randomUUID()}`, planHash, provider: 'salesforce', idempotencyKey: planHash,
      stage: 'executing', evidence: 'observed', providerReceipt: null, independentReadback: null, canonicalVersion: null,
      createdAt: timestamp, updatedAt: timestamp }
    try {
      await connection.beginTransaction()
      // Drizzle accepts a mysql2 connection as well as a pool. The production
      // constructor is typed Pool; this test supplies one real leased connection.
      const transactionStore = new executionDatabase.MysqlExecutionStore(connection as unknown as Pool)
      await transactionStore.putReceipt(scope, receipt)
      expect(await transactionStore.getReceipt(scope, planHash)).toMatchObject({ id: receipt.id, stage: 'executing' })
      await connection.rollback()
    } finally {
      await connection.rollback()
      connection.release()
    }
    expect(await store.getReceipt(scope, planHash)).toBeNull()
    expect(await rows('SELECT id FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])).toHaveLength(0)
    expect(await store.getPlan(planHash)).toMatchObject({ state: 'proposal' })
    expect(count('approve_action')).toBe(0)
    // This proves caller-owned transaction behavior, not internal putReceipt
    // multi-statement atomicity or provider-side rollback.
  })

  it('holds the preserved legacy overlap with 409 without authorizing or importing it', async () => {
    planHash = manifest.legacyPlanHash
    const historical = await rows('SELECT * FROM execution_receipts WHERE id = ? AND plan_hash = ?', [manifest.legacyReceiptId, planHash])
    expect(historical).toHaveLength(1)
    await prepare()
    for (const action of [approve, readback, () => request(`/api/governed-execution/receipts/${planHash}`), () => request('/api/governed-execution/receipts')]) {
      const response = await action()
      await expectStatus(response, 409)
      expect(await response.json()).toMatchObject({ reason: 'legacy_governed_receipt_requires_review', reconciled: false })
    }
    await expect(store.getReceipt(scope, planHash)).rejects.toThrow('legacy_governed_receipt_requires_review')
    await expect(store.claimExecution(scope, planHash)).rejects.toThrow('legacy_governed_receipt_requires_review')
    expect(await store.getPlan(planHash)).toMatchObject({ state: 'proposal' })
    expect(await rows('SELECT id FROM governed_execution_receipts WHERE plan_hash = ?', [planHash])).toHaveLength(0)
    expect(await rows('SELECT * FROM execution_receipts WHERE id = ? AND plan_hash = ?', [manifest.legacyReceiptId, planHash])).toEqual(historical)
    // A case-insensitive MySQL collation must not turn a differently signed ID
    // into the owner or disclose that the owner's legacy receipt is on hold.
    for (const other of caseVariantScopes()) {
      await expect(store.getReceipt(other, planHash)).rejects.toThrow('plan_not_found')
      expect(await store.listReceipts(other.tenantId, other.workspaceId)).toHaveLength(0)
      const otherToken = await scopedToken(other)
      const denied = await request(`/api/governed-execution/receipts/${planHash}`, undefined, otherToken)
      await expectStatus(denied, 404)
      expect(await denied.json()).toMatchObject({ reason: 'plan_not_found' })
      const listing = await request('/api/governed-execution/receipts', undefined, otherToken)
      await expectStatus(listing, 200)
      expect(await listing.json()).toMatchObject({ receipts: [] })
    }
    expect(await projectionEvents()).toHaveLength(0)
    expect(count('approve_action')).toBe(0)
    expect(count('get_entity_detail')).toBe(0)
  })
})
