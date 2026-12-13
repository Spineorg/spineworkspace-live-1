import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createGovernedExecutionStore, resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { executeCloudflareAction as executeCloudflareActionUnderTest, getCloudflareInventory, listCloudflareResources as listCloudflareResourcesUnderTest, planCloudflareAction as planCloudflareActionUnderTest, verifyCloudflareConnection as verifyCloudflareConnectionUnderTest } from './services/cloudflare'
import type { RuntimePrincipal } from '../contracts/marketplace-bindings/runtime-binding.mjs'
import { syntheticExecutionAuthority } from './test-support/current-authority'

const original = { ...process.env }
const principal: RuntimePrincipal = { authenticated: true, profileVerified: true, profile: 'development', tenantId: 'tenant-test', workspaceId: 'workspace-test', subjectType: 'user', subjectId: 'fixture-reviewer' }
const scope = { tenantId: 'tenant-test', workspaceId: 'workspace-test' }
const environmentKeys = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_CONTROL_ENABLED', 'CLOUDFLARE_API_BASE_URL', 'CLOUDFLARE_ZONE_ID', 'GOVERNED_EXECUTION_PERSISTENCE', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE']
const authority = syntheticExecutionAuthority([scope])
let issuer: string
let identityServer: Server
let keyPair: Awaited<ReturnType<typeof generateKeyPair>>
let authorityRequest: Request

type CloudflareAuthorityOptions = NonNullable<Parameters<typeof planCloudflareActionUnderTest>[4]>
function tenantAuthority(reviewedPlanHash?: string): CloudflareAuthorityOptions {
  return {
    request: authorityRequest, authority, reviewedPlanHash,
    // Explicit synthetic tenant custody; the adapter must not infer this grant
    // from a process-wide token or from the signed JWT's organization claims.
    resolveTenantCredential: async ({ scope: requestedScope }) => ({
      ...requestedScope, subjectType: 'organization', subjectId: requestedScope.tenantId,
      accountId: 'test-account', credentialRef: 'fixture://cloudflare/tenant-test', token: 'test-only-token',
    }),
  }
}
function planCloudflareAction(...[actionScope, actionPrincipal, input, fetchImpl]: Parameters<typeof planCloudflareActionUnderTest>) {
  return planCloudflareActionUnderTest(actionScope, actionPrincipal, input, fetchImpl, tenantAuthority())
}
function executeCloudflareAction(...[actionScope, actionPrincipal, planHash, auditReason, fetchImpl]: Parameters<typeof executeCloudflareActionUnderTest>) {
  return executeCloudflareActionUnderTest(actionScope, actionPrincipal, planHash, auditReason, fetchImpl, tenantAuthority(planHash))
}

beforeAll(async () => {
  keyPair = await generateKeyPair('RS256')
  const publicJwk = await exportJWK(keyPair.publicKey)
  identityServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [publicJwk] }))
  })
  await new Promise<void>(resolve => identityServer.listen(0, '127.0.0.1', resolve))
  const address = identityServer.address()
  if (!address || typeof address === 'string') throw new Error('synthetic_identity_listener_missing')
  issuer = `http://127.0.0.1:${address.port}`
})

beforeEach(async () => {
  const token = await new SignJWT({ runtime_profile: 'development', profile_verified: true,
    tenant_id: scope.tenantId, workspace_id: scope.workspaceId, binding_subject_type: 'user' })
    .setProtectedHeader({ alg: 'RS256' }).setSubject('fixture-reviewer')
    .setIssuer(issuer).setAudience('synthetic-cloudflare-adapter').setExpirationTime('5m').sign(keyPair.privateKey)
  authorityRequest = new Request('https://platform.fixture/cloudflare', { headers: { authorization: `Bearer ${token}` } })
})

afterAll(async () => {
  identityServer.closeAllConnections()
  await new Promise<void>(resolve => identityServer.close(() => resolve()))
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const key of environmentKeys) {
    const value = original[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetGovernedExecutionPreview()
})

function apiFetch(handler: (url: URL, init?: RequestInit) => { result?: unknown; status?: number; success?: boolean }): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const response = handler(url, init)
    return new Response(JSON.stringify({ success: response.success ?? (response.status === undefined || response.status < 400), result: response.result ?? null, result_info: { total_pages: 1 }, errors: response.success === false ? [{ code: 1000, message: 'Invalid API Token' }] : [] }), {
      status: response.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
}

function fixtureCredential() { return { token: process.env.CLOUDFLARE_API_TOKEN ?? null, accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? null } }
const verifyCloudflareConnection = (fetchImpl: typeof fetch) => verifyCloudflareConnectionUnderTest(fetchImpl, fixtureCredential())
const listCloudflareResources = (fetchImpl: typeof fetch) => listCloudflareResourcesUnderTest(fetchImpl, fixtureCredential())

function configure() {
  process.env.CLOUDFLARE_API_TOKEN = 'test-only-token'
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ONE_AUTH_JWKS_URL = `${issuer}/jwks`
  process.env.ONE_AUTH_ISSUER = issuer
  process.env.ONE_AUTH_AUDIENCE = 'synthetic-cloudflare-adapter'
}

describe('Cloudflare connection and inventory', () => {
  it('reports missing configuration without making a request', async () => {
    delete process.env.CLOUDFLARE_API_TOKEN
    delete process.env.CLOUDFLARE_ACCOUNT_ID
    const result = await verifyCloudflareConnection(async () => { throw new Error('must_not_call') })
    expect(result.state).toBe('not_configured')
  })

  it('maps an invalid token to authentication_failed', async () => {
    configure()
    const result = await verifyCloudflareConnection(apiFetch(() => ({ status: 401, success: false })))
    expect(result.state).toBe('authentication_failed')
  })

  it('does not return inventory to an unauthenticated principal', async () => {
    configure()
    const inventory = await getCloudflareInventory(new Request('https://platform.test/api'), apiFetch(() => ({ result: { status: 'active' } })))
    expect(inventory.state).toBe('authorization_required')
    expect(inventory.groups).toEqual([])
  })

  it('lists real resource groups through the official API paths', async () => {
    configure()
    process.env.CLOUDFLARE_ZONE_ID = 'zone-one'
    const paths: string[] = []
    const groups = await listCloudflareResources(apiFetch((url) => {
      paths.push(url.pathname)
      if (url.pathname.includes('/workers/scripts')) return { result: [{ id: 'worker-one', name: 'worker-one', usage_model: 'standard' }] }
      if (url.pathname.includes('/pages/projects')) return { result: [{ name: 'pages-one', production_branch: 'main', latest_deployment: { latest_stage: { name: 'success' } } }] }
      return { result: [] }
    }))
    expect(groups.find(group => group.kind === 'workers')?.resources[0].name).toBe('worker-one')
    expect(groups.find(group => group.kind === 'pages')?.resources[0].state).toBe('success')
    expect(paths).toContain('/client/v4/accounts/test-account/workers/scripts')
    expect(paths).toContain('/client/v4/accounts/test-account/pages/projects')
    expect(paths).toContain('/client/v4/accounts/test-account/containers/applications')
    expect(paths).toContain('/client/v4/accounts/test-account/k2/streams')
    expect(paths).toContain('/client/v4/accounts/test-account/access/ai-controls/mcp/portals')
    expect(paths).toContain('/client/v4/accounts/test-account/secrets_store/stores')
    expect(paths).toContain('/client/v4/zones/zone-one/email/routing/rules')
    expect(paths).toContain('/client/v4/zones/zone-one/stream/usage')
    expect(paths).toContain('/client/v4/zones/zone-one/available_plans')
    expect(paths).toContain('/client/v4/zones')
    expect(groups.find(group => group.kind === 'browser-rendering')?.reason).toBe('resource_id_required')
    expect(groups.find(group => group.kind === 'flagship')?.reason).toBe('not_api_resource')
    expect(groups.find(group => group.kind === 'analytics-engine')?.reason).toBe('query_required')
  })
})

describe('Cloudflare governed actions', () => {
  it('does not turn global credentials and control opt-in into tenant authority', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    const fetchImpl = vi.fn(async () => { throw new Error('global_credential_must_not_be_used') })
    await expect(planCloudflareActionUnderTest(scope, principal, {
      operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true,
    }, fetchImpl)).rejects.toThrow('cloudflare_tenant_credential_authority_unconfigured')
    await expect(executeCloudflareActionUnderTest(scope, principal, `sha256:${'a'.repeat(64)}`,
      'A signed principal alone cannot authorize this', fetchImpl)).rejects.toThrow('cloudflare_tenant_credential_authority_unconfigured')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await createGovernedExecutionStore().listPlans(scope.tenantId, scope.workspaceId)).toEqual([])
  })

  it('uses only resolved tenant credentials to freeze and reconcile a Worker change with independent readback', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    process.env.CLOUDFLARE_API_TOKEN = 'unrelated-global-token'
    process.env.CLOUDFLARE_ACCOUNT_ID = 'unrelated-global-account'
    let enabled = false
    const fetchImpl = apiFetch((url, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-only-token')
      expect(url.pathname).not.toContain('unrelated-global-account')
      if (url.pathname.endsWith('/subdomain') && init?.method === 'POST') {
        enabled = true
        return { result: { enabled: true } }
      }
      if (url.pathname.endsWith('/subdomain')) return { result: { enabled } }
      return { result: { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    expect(prepared.state).toBe('approval_required')
    expect(prepared.plan?.state).toBe('proposal')
    expect(prepared.dispatched).toBe(false)
    const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Enable the documented preview hostname', fetchImpl)
    expect(result.state).toBe('reconciled')
    expect(result.receipt.stage).toBe('reconciled')
    expect(result.receipt.canonicalVersion).toBeNull()
    expect(JSON.stringify(result)).not.toContain('test-only-token')
    expect(JSON.stringify(result)).not.toContain('unrelated-global-token')
  })

  it('does not create a plan for a no-op Worker setting', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    const result = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, apiFetch((url) => ({ result: url.pathname.endsWith('/subdomain') ? { enabled: true } : { status: 'active' } })))
    expect(result.state).toBe('no_change_required')
    expect(result.plan).toBeUndefined()
  })

  it('requires an explicit control opt-in before any mutation', async () => {
    configure()
    delete process.env.CLOUDFLARE_CONTROL_ENABLED
    await expect(planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, apiFetch(() => ({ result: { status: 'active' } })))).rejects.toThrow('cloudflare_control_disabled')
  })

  it('reconciles a Pages deployment retry using the returned deployment identity', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith('/retry') && init?.method === 'POST') return { result: { id: 'deployment-new', latest_stage: { name: 'queued' } } }
      if (url.pathname.endsWith('/deployments/deployment-new')) return { result: { id: 'deployment-new', latest_stage: { name: 'queued' } } }
      if (url.pathname.endsWith('/deployments/deployment-old')) return { result: { id: 'deployment-old' } }
      return { result: { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.pages.deployment.retry', projectName: 'pages-one', deploymentId: 'deployment-old' }, fetchImpl)
    const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Retry the reviewed Pages deployment', fetchImpl)
    expect(result.state).toBe('reconciled')
    expect(result.receipt.independentReadback).toMatchObject({ id: 'deployment-new' })
  })

  it('records execution failure without claiming reconciliation', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') return { status: 403, success: false }
      if (url.pathname.endsWith('/subdomain')) return { result: { enabled: false } }
      return { result: { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Attempt the reviewed change', fetchImpl)
    expect(result.state).toBe('execution_failed')
    expect(result.receipt.stage).toBe('execution_failed')
    expect(result.readback).toBe('not_observed')
  })

  it.each([{}, { enabled: 'true' }, { enabled: false }, { enabled: true, partial: true }, { enabled: true, complete: false }, { enabled: true, error: 'denied' }, { enabled: true, evidence: 'development_sample' }])('refuses partial, malformed, mismatched or sample Worker readback %j', async readback => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') { writes++; return { result: { enabled: true } } }
      if (url.pathname.endsWith('/subdomain')) return { result: writes ? readback : { enabled: false } }
      return { result: { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review synthetic setting', fetchImpl)
    expect(result.state).toBe('readback_failed')
    expect(result.receipt.canonicalVersion).toBeNull()
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Repeat uncertain attempt', fetchImpl)).rejects.toThrow('execution_recovery_required')
    expect(writes).toBe(1)
  })

  it.each([{ partial: true }, { errors: [{ message: 'incomplete provider response' }] }, { evidence: 'development_sample' }, { success: undefined }, { success: 'true' }])('rejects outer Cloudflare response markers before unwrapping %j', async marker => {
      configure()
      process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
      for (const phase of ['mutation', 'readback']) {
        resetGovernedExecutionPreview()
        let writes = 0
        const fetchImpl: typeof fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          const mutation = init?.method === 'POST'
          if (mutation) writes++
          const corrupt = url.pathname.endsWith('/subdomain') && writes > 0 && (phase === 'mutation' ? mutation : !mutation)
          return new Response(JSON.stringify({ success: true, errors: [], result: url.pathname.endsWith('/subdomain') ? { enabled: writes > 0 } : { status: 'active' }, ...(corrupt ? marker : {}) }), { headers: { 'content-type': 'application/json' } })
        }
        const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
        const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review synthetic response', fetchImpl)
        expect(result.state, phase).toBe('execution_failed')
        expect(result.receipt.canonicalVersion).toBeNull()
        await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Repeat invalid response', fetchImpl)).rejects.toThrow('execution_recovery_required')
        expect(writes).toBe(1)
      }
  })

  it.each(['cloudflare.pages.deployment.retry', 'cloudflare.pages.deployment.rollback'] as const)('requires an explicit mutation and readback deployment identity for %s', async operation => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    for (const receipt of [{}, { id: 'deployment-new' }]) {
      resetGovernedExecutionPreview()
      let writes = 0
      const fetchImpl = apiFetch((url, init) => {
        if (init?.method === 'POST') { writes++; return { result: receipt } }
        if (url.pathname.includes('/deployments/')) return { result: {} }
        return { result: { status: 'active' } }
      })
      const prepared = await planCloudflareAction(scope, principal, { operation, projectName: 'pages-one', deploymentId: 'deployment-old' }, fetchImpl)
      const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review synthetic deployment', fetchImpl)
      expect(result.state).toBe('id' in receipt ? 'readback_failed' : 'execution_failed')
      await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Repeat uncertain deployment', fetchImpl)).rejects.toThrow('execution_recovery_required')
      expect(writes).toBe(1)
    }
  })

  it('rejects malformed persisted Worker assertions before dispatch', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') writes++
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: false } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    vi.spyOn(createGovernedExecutionStore(), 'getPlan').mockResolvedValue({ ...prepared.plan!, expectedState: {} })
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review invalid persisted plan', fetchImpl)).rejects.toThrow('readback_assertions_invalid')
    expect(writes).toBe(0)
  })

  it('rechecks binding authorization before direct dispatch', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') writes++
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: false } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const store = createGovernedExecutionStore()
    const binding = await store.getBinding(scope.tenantId, scope.workspaceId, prepared.plan!.bindingId)
    await store.putBinding({ ...binding!, lifecycleStage: 'revoked' })
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review revoked binding', fetchImpl)).rejects.toThrow('binding_not_authorized')
    expect(writes).toBe(0)
  })

  it('claims direct execution once and revalidates a stored reconciled receipt', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') { writes++; return { result: { enabled: true } } }
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: writes > 0 } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const results = await Promise.allSettled([executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'First synthetic approver', fetchImpl), executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Concurrent synthetic approver', fetchImpl)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(writes).toBe(1)
    expect((await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Replay reconciled result', fetchImpl)).state).toBe('reconciled')
    const store = createGovernedExecutionStore()
    const receipt = await store.getReceipt(scope, prepared.plan!.planHash)
    vi.spyOn(store, 'getReceipt').mockResolvedValueOnce({ ...receipt!, independentReadback: {} }).mockResolvedValueOnce({ ...receipt!, evidence: 'development_sample' })
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Replay invalid receipt', fetchImpl)).rejects.toThrow('execution_recovery_required')
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Replay sample receipt', fetchImpl)).rejects.toThrow('execution_recovery_required')
    expect(writes).toBe(1)
  })

  it('keeps the claim after a pre-dispatch persistence failure without retrying the provider', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') writes++
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: false } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    vi.spyOn(createGovernedExecutionStore(), 'putReceipt').mockRejectedValueOnce(new Error('synthetic_receipt_write_failure'))
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Attempt with persistence fault', fetchImpl)).rejects.toThrow('synthetic_receipt_write_failure')
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Retry after persistence fault', fetchImpl)).rejects.toThrow('execution_recovery_required')
    expect(writes).toBe(0)
  })

  it('retries a missing journal entry from a validated checkpoint without redispatch', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') { writes++; return { result: { enabled: true } } }
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: writes > 0 } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const store = createGovernedExecutionStore()
    vi.spyOn(store, 'appendSync').mockRejectedValueOnce(new Error('synthetic_journal_failure'))
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'First attempt with journal fault', fetchImpl)).rejects.toThrow('synthetic_journal_failure')
    expect((await store.getReceipt(scope, prepared.plan!.planHash))?.stage).toBe('reconciled')
    expect((await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Recover journal only', fetchImpl)).state).toBe('reconciled')
    expect((await store.listSync(scope.tenantId, scope.workspaceId)).filter(event => event.state === 'provider_readback_matched')).toHaveLength(1)
    expect(writes).toBe(1)
  })

  it('uses the authoritative persisted receipt when its successful commit acknowledgement is lost', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === 'POST') { writes++; return { result: { enabled: true } } }
      return { result: url.pathname.endsWith('/subdomain') ? { enabled: writes > 0 } : { status: 'active' } }
    })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const store = createGovernedExecutionStore()
    const putReceipt = store.putReceipt.bind(store)
    vi.spyOn(store, 'putReceipt').mockImplementation(async (receiptScope, receipt) => {
      const persisted = await putReceipt(receiptScope, receipt)
      if (receipt.stage === 'reconciled') throw new Error('synthetic_commit_acknowledgement_lost')
      return persisted
    })
    const result = await executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review synthetic setting', fetchImpl)
    expect(result.state).toBe('reconciled')
    expect(result.receipt).toEqual(await store.getReceipt(scope, prepared.plan!.planHash))
    expect(writes).toBe(1)
  })
})

describe('tenant credential authority boundary', () => {
  it('never reads global account resources or verifies a global token through public inventory', async () => {
    configure()
    const fetchImpl = vi.fn(async () => { throw new Error('must_not_fetch') })
    const result = await getCloudflareInventory(authorityRequest, fetchImpl)
    expect(result.state).toBe('authorization_required')
    expect(result.groups).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
    expect((await verifyCloudflareConnectionUnderTest(fetchImpl)).state).toBe('not_configured')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('reloads a binding revoked during human approval before claiming or writing', async () => {
    configure(); process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let writes = 0
    const fetchImpl = apiFetch((url, init) => { if (init?.method === 'POST') writes++; return { result: url.pathname.endsWith('/subdomain') ? { enabled: false } : { status: 'active' } } })
    const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
    const originalApproval = authority.approveFrozenPlan!
    vi.spyOn(authority, 'approveFrozenPlan').mockImplementation(async input => {
      const result = await originalApproval(input)
      await createGovernedExecutionStore().putBinding({ ...input.binding, lifecycleStage: 'revoked' })
      return result
    })
    await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review exact synthetic action', fetchImpl)).rejects.toThrow('approved_binding_changed')
    expect((await createGovernedExecutionStore().getPlan(prepared.plan!.planHash))?.state).toBe('proposal')
    expect(writes).toBe(0)
  })
})

it('rechecks current Cloudflare membership after approval before claiming', async () => {
  configure(); process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
  let writes = 0
  const fetchImpl = apiFetch((url, init) => { if (init?.method === 'POST') writes++; return { result: url.pathname.endsWith('/subdomain') ? { enabled: false } : { status: 'active' } } })
  const prepared = await planCloudflareAction(scope, principal, { operation: 'cloudflare.worker.subdomain.set', scriptName: 'worker-one', enabled: true }, fetchImpl)
  const originalApproval = authority.approveFrozenPlan!
  vi.spyOn(authority, 'approveFrozenPlan').mockImplementation(async input => {
    const result = await originalApproval(input)
    vi.spyOn(authority, 'membership').mockResolvedValue({ ok: false, status: 403, code: 'synthetic_membership_revoked' })
    return result
  })
  await expect(executeCloudflareAction(scope, principal, prepared.plan!.planHash, 'Review exact synthetic action', fetchImpl)).rejects.toThrow('synthetic_membership_revoked')
  expect((await createGovernedExecutionStore().getPlan(prepared.plan!.planHash))?.state).toBe('proposal')
  expect(writes).toBe(0)
})
