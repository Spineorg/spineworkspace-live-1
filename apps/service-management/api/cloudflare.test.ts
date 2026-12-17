import { afterEach, describe, expect, it } from 'vitest'
import { resetServiceManagementPreview } from './store'
import { executeCloudflareAction, getCloudflareInventory, listCloudflareResources, planCloudflareAction, verifyCloudflareConnection } from './services/cloudflare'
import type { RuntimePrincipal } from '../contracts/auth'

const original = { ...process.env }
const principal: RuntimePrincipal = { authenticated: true, profileVerified: true, profile: 'development', tenantId: 'tenant-test', workspaceId: 'workspace-test', subjectType: 'organization', subjectId: 'tenant-test' }
const scope = { tenantId: 'tenant-test', workspaceId: 'workspace-test' }
const environmentKeys = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_CONTROL_ENABLED', 'CLOUDFLARE_API_BASE_URL', 'CLOUDFLARE_ZONE_ID', 'GOVERNED_EXECUTION_PERSISTENCE', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'SERVICE_MANAGEMENT_STORE']

afterEach(() => {
  for (const key of environmentKeys) {
    const value = original[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetServiceManagementPreview()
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

function configure() {
  process.env.CLOUDFLARE_API_TOKEN = 'test-only-token'
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.SERVICE_MANAGEMENT_STORE = ':memory:'
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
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
  it('freezes and reconciles a Worker subdomain change with independent readback', async () => {
    configure()
    process.env.CLOUDFLARE_CONTROL_ENABLED = '1'
    let enabled = false
    const fetchImpl = apiFetch((url, init) => {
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
})
