import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

// The production default export, with only the PostgreSQL connections of the
// membership store, the owner bootstrap writer and the onboarding plan store
// replaced by the isolated SQLite membership fixture. Boot configuration, the
// stores' SQL, the resolver, provisioning and route wiring are real. This is
// not a PostgreSQL connection or Neon evidence.
const database = vi.hoisted(() => {
  const fixture = {
    query: undefined as undefined | ((sql: string, params: readonly unknown[]) => Promise<Record<string, unknown>[]>),
    urls: [] as string[],
    run: async (sql: string, params: readonly unknown[]) => {
      if (!fixture.query) throw new Error('membership_fixture_closed')
      return fixture.query(sql, params)
    },
  }
  return fixture
})
vi.mock('../../../packages/database/src/workspace-membership', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../packages/database/src/workspace-membership')>()
  return {
    ...actual,
    createPostgresWorkspaceMembershipStore: (url: string) => {
      database.urls.push(url)
      return actual.createSqlWorkspaceMembershipStore(database.run)
    },
  }
})
vi.mock('../../../packages/database/src/workspace-provisioning', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../packages/database/src/workspace-provisioning')>()
  return {
    ...actual,
    createPostgresWorkspaceOwnerBootstrap: (url: string) => {
      database.urls.push(url)
      return actual.createSqlWorkspaceOwnerBootstrap(database.run)
    },
  }
})
vi.mock('../../../packages/database/src/onboarding-plans', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../packages/database/src/onboarding-plans')>()
  return {
    ...actual,
    createPostgresOnboardingPlanStore: (url: string) => {
      database.urls.push(url)
      return actual.createSqlOnboardingPlanStore(database.run)
    },
  }
})

const scope = { tenantId: 'tenant-alpha', workspaceId: 'workspace-alpha' }
const environmentKeys = ['DATABASE_URL', 'DEV_DATABASE_URL', 'GOVERNED_EXECUTION_PREVIEW', 'ORGANIZATION_MEMORY_PREVIEW', 'ORGANIZATION_MEMORY_PERSISTENCE', 'PROFILE_TOOLKIT_PREVIEW', 'REPLIT_DEPLOYMENT'] as const
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let issuer: OneAuthFixture
let restoreIssuer: () => void

// Each test re-imports the whole application so the default export reads its
// environment; warm the module graph once and allow for a cold, loaded runner.
const bootTimeout = { timeout: 30_000 }
beforeAll(async () => {
  issuer = await startOneAuthFixture()
  restoreIssuer = issuer.configure()
  await import('./boot')
}, 60_000)
afterAll(async () => { restoreIssuer(); await issuer.close() })
afterEach(() => {
  database.query = undefined
  database.urls = []
  for (const key of environmentKeys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
})

async function productionApp(environment: Partial<Record<typeof environmentKeys[number], string>>) {
  for (const key of environmentKeys) delete process.env[key]
  Object.assign(process.env, environment)
  vi.resetModules()
  return (await import('./boot')).default
}
const signedIn = async (principalId: string, claims: Record<string, unknown> = {}) => ({ authorization: `Bearer ${await issuer.token({ principalId, ...scope, claims })}` })
const membershipCheck = async (response: Response) => ((await response.json()) as { checks: { id: string; state: string }[] }).checks.find(check => check.id === 'current_membership')

describe('production boot current-membership wiring', bootTimeout, () => {
  it('enables a membership-gated route for an active member when the Platform database is configured', async () => {
    const fixture = openMembershipDatabase([
      membershipRow({ membershipId: 'mbr-member', ...scope, principalId: 'user_member', role: 'member' }),
      membershipRow({ membershipId: 'mbr-admin', ...scope, principalId: 'user_admin', role: 'admin' }),
      membershipRow({ membershipId: 'mbr-suspended', ...scope, principalId: 'user_suspended', role: 'admin', status: 'suspended' }),
    ])
    database.query = fixture.query
    const app = await productionApp({ DATABASE_URL: 'postgresql://membership-fixture.invalid/platform' })
    expect(database.urls).toEqual([])

    expect(await membershipCheck(await app.request('/api/health/ready'))).toMatchObject({ state: 'configured' })
    const member = await app.request('/api/session', { headers: await signedIn('user_member') })
    expect(member.status).toBe(200)
    expect(await member.json()).toMatchObject({ state: 'authenticated', authenticated: true, ...scope, actor: 'user_member' })
    expect(database.urls).toEqual(['postgresql://membership-fixture.invalid/platform'])

    const stranger = await app.request('/api/session', { headers: await signedIn('user_stranger') })
    expect(stranger.status).toBe(403)
    expect(await stranger.json()).toMatchObject({ state: 'forbidden', authenticated: false, reason: 'current_membership_not_found' })
    const suspended = await app.request('/api/workbench?op=bootstrap', { headers: await signedIn('user_suspended') })
    expect(suspended.status).toBe(403)
    expect(await suspended.json()).toMatchObject({ reason: 'current_membership_inactive' })

    // The tRPC context receives the same membership authority from boot.
    const inventory = '/api/trpc/platform.serviceManagement.inventory'
    expect((await app.request(inventory, { headers: await signedIn('user_admin') })).status).toBe(200)
    expect((await app.request(inventory, { headers: await signedIn('user_member') })).status).toBe(403)
    expect((await app.request(inventory)).status).toBe(401)
    expect(fixture.commands.every(command => command.sql.includes('FROM workspace_memberships'))).toBe(true)
  })

  it('answers 503 when the configured membership database is unavailable', async () => {
    database.query = async () => { throw new Error('connection refused') }
    const app = await productionApp({ DATABASE_URL: 'postgresql://membership-fixture.invalid/platform' })
    const response = await app.request('/api/session', { headers: await signedIn('user_member') })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ state: 'configuration_required', reason: 'current_membership_store_unavailable' })
  })

  it.each([
    ['no Platform database', {}],
    ['a legacy MySQL database', { DATABASE_URL: 'mysql://membership-fixture.invalid/platform' }],
  ])('keeps membership-gated routes fail closed with %s', async (_name, environment) => {
    const app = await productionApp(environment)
    expect(await membershipCheck(await app.request('/api/health/ready'))).toMatchObject({ state: 'configuration_required' })
    const session = await app.request('/api/session', { headers: await signedIn('user_member') })
    expect(session.status).toBe(503)
    expect(await session.json()).toMatchObject({ state: 'configuration_required', reason: 'current_membership_authority_unconfigured' })
    const memory = await app.request('/api/organization-memory/projection', { headers: await signedIn('user_member') })
    expect(memory.status).toBe(503)
    expect(await memory.json()).toMatchObject({ reason: 'current_membership_authority_unconfigured' })
    expect(database.urls).toEqual([])
  })
})

describe('production boot onboarding provisioning', bootTimeout, () => {
  const onboardingInput = {
    organization: 'Example organization', businessModel: 'product', industry: 'Technology', role: 'Founder / Executive', workspace: 'Example workspace', environment: 'Development',
    operatingProfile: 'Business Operations', focus: 'Executive & Strategy', requestedProfile: 'development',
    objectives: [{ id: 'grr', label: 'Gross revenue retention', target: '95%' }], applications: ['Salesforce'], entryIntent: 'platform',
  }
  const mutate = async (app: Awaited<ReturnType<typeof productionApp>>, procedure: string, principalId: string, json: unknown, claims?: Record<string, unknown>) =>
    app.request(`/api/trpc/platform.onboarding.${procedure}`, { method: 'POST', headers: { ...(await signedIn(principalId, claims)), 'content-type': 'application/json' }, body: JSON.stringify({ json }) })

  it('requires issuer-provided workspace scope before storing a PostgreSQL plan', async () => {
    const fixture = openMembershipDatabase()
    database.query = fixture.query
    const app = await productionApp({ DATABASE_URL: 'postgresql://membership-fixture.invalid/platform' })

    const anonymous = await app.request('/api/trpc/platform.onboarding.plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: onboardingInput }),
    })
    expect(anonymous.status).toBe(401)
    const unscoped = await mutate(app, 'plan', 'user_founder', onboardingInput, { workspace_id: undefined })
    expect(unscoped.status).toBe(403)
    expect(await unscoped.json()).toMatchObject({ error: { json: { message: 'onboarding_scope_not_issued' } } })
    expect(fixture.commands).toEqual([])
  })

  it('provisions the first owner through the default export when the Platform database is configured', async () => {
    database.query = openMembershipDatabase().query
    const app = await productionApp({ DATABASE_URL: 'postgresql://membership-fixture.invalid/platform', ORGANIZATION_MEMORY_PERSISTENCE: 'memory' })
    const planResponse = await mutate(app, 'plan', 'user_founder', onboardingInput)
    expect(planResponse.status).toBe(200)
    const plan = (await planResponse.json() as { result: { data: { json: { planHash: string } } } }).result.data.json
    expect(plan).toMatchObject({ ...scope, runtimeProfileVerified: true })

    const provisioned = await mutate(app, 'provision', 'user_founder', { planHash: plan.planHash })
    expect(provisioned.status).toBe(200)
    expect(await provisioned.json()).toMatchObject({ result: { data: { json: {
      // The plan uses the earlier role name; the owner's membership stores its business role label.
      state: 'provisioned', provisioned: true, membership: { role: 'owner', businessRole: 'Founder Ops', created: true, evidence: 'read_back' },
      profile: { evidence: 'read_back', written: true }, schema: { state: 'not_configured' },
    } } } })
    const session = await app.request('/api/session', { headers: await signedIn('user_founder') })
    expect(await session.json()).toMatchObject({ state: 'authenticated', role: 'Founder Ops', membershipRole: 'owner' })
    const readinessUrl = `/api/trpc/platform.onboarding.readiness?input=${encodeURIComponent(JSON.stringify({ json: { planHash: plan.planHash } }))}`
    const readiness = await app.request(readinessUrl, { headers: await signedIn('user_founder') })
    expect(readiness.headers.get('cache-control')).toBe('private, no-store')
    expect((await readiness.json() as { result: { data: { json: { checks: unknown[] } } } }).result.data.json.checks).toContainEqual({ id: 'provisioning', label: 'Platform workspace provisioned', state: 'verified' })
    for (const headers of [undefined, await signedIn('user_other', { workspace_id: 'workspace-other' })]) {
      const response = await app.request(readinessUrl, { headers })
      expect(await response.json()).toMatchObject({ result: { data: { json: { state: 'plan_not_found', checks: [] } } } })
    }

    const refused = await mutate(app, 'provision', 'user_second', { planHash: plan.planHash })
    expect(refused.status).toBe(403)
    expect(JSON.stringify(await refused.json())).toContain('workspace_already_provisioned')
    expect(new Set(database.urls)).toEqual(new Set(['postgresql://membership-fixture.invalid/platform']))
  })

  it('keeps provisioning unavailable through the default export without the Platform database', async () => {
    const app = await productionApp({ ORGANIZATION_MEMORY_PERSISTENCE: 'memory' })
    const localInput = { ...onboardingInput, organization: 'Alpha', workspace: 'Alpha' }
    const plan = (await (await mutate(app, 'plan', 'user_founder', localInput)).json() as { result: { data: { json: { planHash: string } } } }).result.data.json
    const response = await mutate(app, 'provision', 'user_founder', { planHash: plan.planHash })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ result: { data: { json: { state: 'unavailable', provisioned: false, reason: 'onboarding_execution_authority_unconfigured' } } } })
    expect(database.urls).toEqual([])
  })
})
