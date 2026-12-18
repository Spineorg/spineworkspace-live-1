import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OnboardingInput } from '../contracts/platform'
import { createOrganizationMemoryStore, resetOrganizationMemoryPreview, writeOrganizationProfile } from '../../../packages/database/src/organization-memory'
import { bootstrapOwnerMembershipId, createSqlWorkspaceOwnerBootstrap, workspaceMembershipPolicyVersion } from '../../../packages/database/src/workspace-provisioning'
import type { OnboardingSchemaDeps } from '../../../services/gateway/src/onboarding-schema'
import { createPlatformApp } from './boot'
import { appRouter } from './router'
import { resolveCurrentAuthority } from './services/current-authority'
import { freezeOnboardingPlan, getOnboardingReadiness, provisionOnboarding } from './services/onboarding'
import { createOnboardingProvisioner, type OnboardingProvisioningContext } from './services/onboarding-provisioning'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

// Real One Auth verification against a loopback issuer, the real membership
// resolver, owner bootstrap and profile writer over the SQLite fixture built
// from the PostgreSQL migrations, and the in-process organization memory store.
// None of this is PostgreSQL concurrency evidence or a live identity.
const environmentKeys = ['ORGANIZATION_MEMORY_PERSISTENCE', 'ORGANIZATION_MEMORY_PREVIEW', 'GOVERNED_EXECUTION_PREVIEW', 'REPLIT_DEPLOYMENT'] as const
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let issuer: OneAuthFixture
let restoreIssuer: () => void

beforeAll(async () => { issuer = await startOneAuthFixture(); restoreIssuer = issuer.configure() })
afterAll(async () => { restoreIssuer(); await issuer.close() })
beforeEach(() => {
  for (const key of environmentKeys) delete process.env[key]
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  resetOrganizationMemoryPreview()
})
afterEach(() => {
  vi.restoreAllMocks()
  resetOrganizationMemoryPreview()
  for (const key of environmentKeys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
})

const input = (overrides: Partial<OnboardingInput> = {}): OnboardingInput => ({
  organization: 'Northwind Labs', businessModel: 'service', industry: 'Professional Services', role: 'Customer Success Manager',
  workspace: 'Revenue', environment: 'Development', operatingProfile: 'Customer Success', focus: 'Agentic AI', requestedProfile: 'development',
  objectives: [{ id: 'grr', label: 'Gross revenue retention', target: '95%' }], applications: ['Salesforce'], entryIntent: 'platform', ...overrides,
})
const scopeOf = (organization: string, workspace = 'revenue') => ({ tenantId: `tenant-${organization}`, workspaceId: `workspace-${workspace}` })
const northwind = scopeOf('northwind-labs')

async function signedIn(principalId: string, scope = northwind, claims: Record<string, unknown> = { email: `${principalId}@example.invalid` }) {
  const token = await issuer.token({ principalId, ...scope, claims })
  return new Request('https://platform.example.invalid/api/trpc/platform.onboarding.provision', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
}

function provisioning(schema?: OnboardingSchemaDeps) {
  const database = openMembershipDatabase()
  const provisioner = createOnboardingProvisioner({ memberships: () => database.store, owners: () => createSqlWorkspaceOwnerBootstrap(database.query) })
  const onboarding: OnboardingProvisioningContext = { provisioner, schema }
  const memberships = () => database.db.prepare('SELECT id, tenant_id, workspace_id, principal_id, email, role, business_role, status, policy_version FROM workspace_memberships ORDER BY id').all()
  return { database, onboarding, memberships }
}
const provisioningEvents = async (scope: { tenantId: string; workspaceId: string }) =>
  (await createOrganizationMemoryStore().listEvents(scope.tenantId, scope.workspaceId)).filter(event => event.originEventId?.endsWith(':provisioned'))
const check = async (planHash: string, id: string, request: Request, onboarding?: OnboardingProvisioningContext) =>
  (await getOnboardingReadiness(planHash, request, onboarding)).checks.find(item => item.id === id)?.state

describe('first owner provisioning from a verified interactive session', () => {
  it('provisions the first owner, writes the organization profile and reads both back', async () => {
    const { database, onboarding, memberships } = provisioning()
    const owner = await signedIn('user_founder')
    const plan = await freezeOnboardingPlan(input(), owner)
    expect(plan).toMatchObject({ ...northwind, runtimeProfileVerified: true })
    expect(await check(plan.planHash, 'provisioning', owner, onboarding)).toBe('required')

    const result = await provisionOnboarding(plan.planHash, owner, onboarding)
    const membershipId = bootstrapOwnerMembershipId(northwind.tenantId, northwind.workspaceId)
    // The plan uses the earlier role name; the membership stores its business role label.
    expect(result).toEqual({
      state: 'provisioned', provisioned: true, planHash: plan.planHash, planApplied: true,
      membership: { membershipId, role: 'owner', businessRole: 'Customer success manager', created: true, evidence: 'read_back' },
      profile: { evidence: 'read_back', written: true },
      schema: { state: 'not_configured' },
    })
    expect(memberships()).toEqual([{
      id: membershipId, ...{ tenant_id: northwind.tenantId, workspace_id: northwind.workspaceId }, principal_id: 'user_founder', email: 'user_founder@example.invalid',
      role: 'owner', business_role: 'Customer success manager', status: 'active', policy_version: workspaceMembershipPolicyVersion,
    }])
    // The resolver that authorizes every later request now has a row to read.
    expect(await resolveCurrentAuthority(owner, database.membership)).toMatchObject({ ok: true, businessRole: 'Customer success manager', context: { ...northwind, actorId: 'user_founder', roles: ['owner'] } })
    // The profile keeps the plan's role as written; organization memory resolves it when read.
    expect(await createOrganizationMemoryStore().getProfile(northwind.tenantId, northwind.workspaceId)).toEqual({
      ...northwind, organization: 'Northwind Labs', businessModel: 'service', industry: 'Professional Services', role: 'Customer Success Manager',
      objectives: [{ id: 'grr', label: 'Gross revenue retention', target: '95%' }], applications: ['Salesforce'],
    })

    const readiness = await getOnboardingReadiness(plan.planHash, owner, onboarding)
    expect(readiness).toMatchObject({ view: 'workspace', provisioned: true })
    expect(readiness.checks).toEqual(expect.arrayContaining([
      { id: 'provisioning', label: 'Platform workspace provisioned', state: 'verified' },
      { id: 'readback', label: 'Independent provisioning readback reconciled', state: 'observed' },
    ]))
    expect(await provisioningEvents(northwind)).toEqual([expect.objectContaining({
      eventType: 'organization.seeded', evidence: 'observed', originEventId: `${plan.planHash}:provisioned`,
      payload: expect.objectContaining({ name: 'Northwind Labs', scope: 'Organization', state: 'provisioned', readback: 'matched', sourceRevision: plan.planHash, evidenceRefs: [`workspace-membership:${membershipId}`] }),
    })])
  })

  it('is idempotent for the same owner', async () => {
    const { onboarding, memberships } = provisioning()
    const owner = await signedIn('user_founder')
    const plan = await freezeOnboardingPlan(input(), owner)
    const first = await provisionOnboarding(plan.planHash, owner, onboarding)
    const repeat = await provisionOnboarding(plan.planHash, owner, onboarding)
    expect(repeat).toEqual({ ...first, membership: { ...(first as { membership: object }).membership, created: false } })
    expect(memberships()).toHaveLength(1)
    expect(await provisioningEvents(northwind)).toHaveLength(1)
  })

  it('refuses another principal once the workspace has a member, through the service and tRPC', async () => {
    const { database, onboarding, memberships } = provisioning()
    const plan = await freezeOnboardingPlan(input(), await signedIn('user_founder'))
    expect((await provisionOnboarding(plan.planHash, await signedIn('user_founder'), onboarding)).state).toBe('provisioned')
    const second = await signedIn('user_second')
    expect(await provisionOnboarding(plan.planHash, second, onboarding)).toEqual({ state: 'forbidden', status: 403, planHash: plan.planHash, provisioned: false, reason: 'workspace_already_provisioned' })
    const caller = appRouter.createCaller({ req: await signedIn('user_second'), resHeaders: new Headers(), onboarding }).platform.onboarding
    await expect(caller.provision({ planHash: plan.planHash })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'workspace_already_provisioned' })
    expect(memberships().map(row => row.principal_id)).toEqual(['user_founder'])
    expect(await resolveCurrentAuthority(second, database.membership)).toEqual({ ok: false, status: 403, code: 'current_membership_not_found' })
  })

  it('refuses a token scoped to another workspace and writes nothing', async () => {
    const { onboarding, memberships } = provisioning()
    const plan = await freezeOnboardingPlan(input(), await signedIn('user_founder'))
    const foreign = await signedIn('user_founder', scopeOf('northwind-labs', 'finance'))
    expect(await provisionOnboarding(plan.planHash, foreign, onboarding)).toEqual({ state: 'runtime_scope_mismatch', planHash: plan.planHash, provisioned: false, reason: 'onboarding_scope_mismatch' })
    expect(await provisionOnboarding(plan.planHash, await signedIn('user_founder', scopeOf('other-company')), onboarding)).toMatchObject({ state: 'runtime_scope_mismatch' })
    expect(memberships()).toEqual([])
    await expect(createOrganizationMemoryStore().getProfile(northwind.tenantId, northwind.workspaceId)).rejects.toThrow('organization_profile_not_found')
  })

  it('creates exactly one owner when two first sign-ins race', async () => {
    const { database, onboarding, memberships } = provisioning()
    const scope = scopeOf('race-labs')
    const [alpha, beta] = await Promise.all([signedIn('user_alpha', scope), signedIn('user_beta', scope)])
    const plan = await freezeOnboardingPlan(input({ organization: 'Race Labs' }), alpha)
    const results = await Promise.all([provisionOnboarding(plan.planHash, alpha, onboarding), provisionOnboarding(plan.planHash, beta, onboarding)])
    expect(results.filter(result => result.state === 'provisioned')).toHaveLength(1)
    expect(results.filter(result => 'reason' in result && result.reason === 'workspace_already_provisioned')).toHaveLength(1)
    expect(memberships()).toHaveLength(1)
    expect(memberships()[0]).toMatchObject({ role: 'owner', status: 'active' })
    // Even past the existence check, the deterministic primary key admits one bootstrap owner.
    const raced = await database.query(`INSERT INTO workspace_memberships (id, tenant_id, workspace_id, principal_id, email, role, business_role, status, policy_version)
      VALUES ($1, $2, $3, $4, '', 'owner', NULL, 'active', $5) ON CONFLICT DO NOTHING RETURNING id`, [bootstrapOwnerMembershipId(scope.tenantId, scope.workspaceId), scope.tenantId, scope.workspaceId, 'user_gamma', workspaceMembershipPolicyVersion])
    expect(raced).toEqual([])
    expect(memberships()).toHaveLength(1)
  })

  it('keeps the previous unavailable response without the Platform database adapter', async () => {
    const owner = await signedIn('user_founder', scopeOf('unconfigured-labs'))
    const plan = await freezeOnboardingPlan(input({ organization: 'Unconfigured Labs' }), owner)
    const unavailable = { state: 'unavailable', planHash: plan.planHash, provisioned: false, reason: 'onboarding_execution_authority_unconfigured' }
    expect(await provisionOnboarding(plan.planHash, owner)).toEqual(unavailable)
    expect(await appRouter.createCaller({ req: owner, resHeaders: new Headers() }).platform.onboarding.provision({ planHash: plan.planHash })).toEqual(unavailable)
    expect(await check(plan.planHash, 'provisioning', owner)).toBe('not_configured')
    expect(await check(plan.planHash, 'readback', owner)).toBe('not_observed')
  })

  it('updates the profile from a later owner plan and never overwrites another workspace', async () => {
    const { database, onboarding } = provisioning()
    const owner = await signedIn('user_founder')
    await provisionOnboarding((await freezeOnboardingPlan(input(), owner)).planHash, owner, onboarding)
    const revised = await freezeOnboardingPlan(input({ industry: 'Technology & Software', applications: ['Salesforce', 'Notion'] }), owner)
    expect(await provisionOnboarding(revised.planHash, owner, onboarding)).toMatchObject({ state: 'provisioned', profile: { evidence: 'read_back', written: true }, membership: { created: false } })
    expect(await createOrganizationMemoryStore().getProfile(northwind.tenantId, northwind.workspaceId)).toMatchObject({ industry: 'Technology & Software', applications: ['Salesforce', 'Notion'] })
    expect(await provisioningEvents(northwind)).toHaveLength(2)

    // The PostgreSQL profile writer over the fixture: create, update, and refuse an id held by another workspace.
    const profile = { ...scopeOf('sql-labs'), organization: 'SQL Labs', businessModel: 'product' as const, industry: 'Technology', role: 'Developer', objectives: [], applications: ['GitHub'] }
    await writeOrganizationProfile(database.query, profile)
    await writeOrganizationProfile(database.query, { ...profile, organization: 'SQL Labs Renamed' })
    database.db.prepare(`INSERT INTO organization_profiles (id, tenant_id, workspace_id, organization, business_model, industry, role, objectives, applications)
      VALUES ('tenant-held:workspace-held', 'tenant-owner', 'workspace-owner', 'Held Elsewhere', 'service', 'Services', 'Team Member', '[]', '[]')`).run()
    await expect(writeOrganizationProfile(database.query, { ...profile, ...scopeOf('held', 'held') })).rejects.toThrow('organization_profile_scope_conflict')
    expect(database.db.prepare('SELECT id, tenant_id, workspace_id, organization, applications FROM organization_profiles ORDER BY id').all()).toEqual([
      { id: 'tenant-held:workspace-held', tenant_id: 'tenant-owner', workspace_id: 'workspace-owner', organization: 'Held Elsewhere', applications: '[]' },
      { id: 'tenant-sql-labs:workspace-revenue', tenant_id: 'tenant-sql-labs', workspace_id: 'workspace-revenue', organization: 'SQL Labs Renamed', applications: '["GitHub"]' },
    ])
  })

  it('records the schema bootstrap result and never fails provisioning on it', async () => {
    const record = { tenantId: northwind.tenantId, workspaceId: northwind.workspaceId, schemaId: 'base-spine', status: 'validated', version: 1, schema: { entityTypes: ['account'], domains: ['cs'], capabilities: [] } }
    const schemaFetch = vi.fn(async (_request: Request) => Response.json({ record }))
    const schema: OnboardingSchemaDeps = { schemaAi: { fetch: schemaFetch }, internalToken: 'fixture-schema-auth', resolveWorkspaceId: async tenantId => tenantId === northwind.tenantId ? northwind.workspaceId : null }
    const { onboarding } = provisioning(schema)
    const owner = await signedIn('user_founder')
    const plan = await freezeOnboardingPlan(input(), owner)
    expect(await provisionOnboarding(plan.planHash, owner, onboarding)).toMatchObject({ state: 'provisioned', schema: { state: 'bootstrapped', schemaId: 'base-spine', version: 1, evidence: 'read_back' } })
    const upstream = schemaFetch.mock.calls[0][0]
    expect(upstream.url).toBe('https://schema-ai/schema/versions/bootstrap')
    expect(upstream.method).toBe('POST')
    expect(upstream.headers.get('x-iw-tenant-id')).toBe(northwind.tenantId)
    expect(upstream.headers.get('x-iw-actor-id')).toBe('user_founder')

    schemaFetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect(await provisionOnboarding(plan.planHash, owner, onboarding)).toMatchObject({ state: 'provisioned', provisioned: true, schema: { state: 'unavailable', reason: 'schema_service_unavailable', retryable: true } })
  })

  it('passes the configured schema dependency through the Platform tRPC route', async () => {
    const schemaFetch = vi.fn(async (_request: Request) => new Response(null, { status: 503 }))
    const { onboarding } = provisioning()
    const app = createPlatformApp({ onboarding: onboarding.provisioner, schemaContext: { schema: { schemaAi: { fetch: schemaFetch }, internalToken: 'fixture-schema-auth', resolveWorkspaceId: async () => northwind.workspaceId } } })
    const owner = await signedIn('user_founder')
    const plan = await freezeOnboardingPlan(input(), owner)
    const response = await app.request('/api/trpc/platform.onboarding.provision', { method: 'POST', headers: { authorization: owner.headers.get('authorization')!, 'content-type': 'application/json' }, body: JSON.stringify({ json: { planHash: plan.planHash } }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ result: { data: { json: { state: 'provisioned', schema: { state: 'unavailable' } } } } })
    expect(schemaFetch).toHaveBeenCalledTimes(1)
  })

  it('refuses a non-interactive organization binding and a suspended owner', async () => {
    const { database, onboarding, memberships } = provisioning()
    const plan = await freezeOnboardingPlan(input(), await signedIn('user_founder'))
    const service = await signedIn('user_founder', northwind, { binding_subject_type: 'organization', binding_subject_id: northwind.tenantId })
    expect(await provisionOnboarding(plan.planHash, service, onboarding)).toEqual({ state: 'forbidden', status: 403, planHash: plan.planHash, provisioned: false, reason: 'interactive_human_required' })
    expect(memberships()).toEqual([])

    const owner = await signedIn('user_founder')
    expect((await provisionOnboarding(plan.planHash, owner, onboarding)).state).toBe('provisioned')
    database.setStatus(bootstrapOwnerMembershipId(northwind.tenantId, northwind.workspaceId), 'suspended')
    expect(await provisionOnboarding(plan.planHash, owner, onboarding)).toMatchObject({ state: 'forbidden', status: 403, reason: 'current_membership_inactive' })
    expect(memberships()[0]).toMatchObject({ status: 'suspended' })
    expect(await check(plan.planHash, 'provisioning', owner, onboarding)).toBe('required')
  })

  it('stores no business role outside the role catalogue and no email the token does not carry', async () => {
    const { onboarding, memberships } = provisioning()
    const owner = await signedIn('user_founder', northwind, {})
    const plan = await freezeOnboardingPlan(input({ role: 'Chief Everything Officer' }), owner)
    expect(await provisionOnboarding(plan.planHash, owner, onboarding)).toMatchObject({ state: 'provisioned', membership: { role: 'owner', businessRole: null } })
    expect(memberships()[0]).toMatchObject({ email: '', business_role: null })
  })

  it('returns an existing member without applying their plan', async () => {
    const { database, onboarding, memberships } = provisioning()
    const owner = await signedIn('user_founder')
    await provisionOnboarding((await freezeOnboardingPlan(input(), owner)).planHash, owner, onboarding)
    database.insertMembership(membershipRow({ membershipId: 'mbr-member', ...northwind, principalId: 'user_member', role: 'member', businessRole: 'Team Member' }))
    const member = await signedIn('user_member')
    const memberPlan = await freezeOnboardingPlan(input({ organization: 'Northwind Labs', industry: 'Retail' }), member)
    expect(await provisionOnboarding(memberPlan.planHash, member, onboarding)).toEqual({
      state: 'provisioned', provisioned: true, planHash: memberPlan.planHash, planApplied: false,
      membership: { membershipId: 'mbr-member', role: 'member', businessRole: 'Team Member', created: false, evidence: 'read_back' },
      profile: { evidence: 'read_back', written: false },
      schema: { state: 'not_permitted' },
    })
    expect(await createOrganizationMemoryStore().getProfile(northwind.tenantId, northwind.workspaceId)).toMatchObject({ industry: 'Professional Services' })
    expect(await check(memberPlan.planHash, 'provisioning', member, onboarding)).toBe('required')
    expect(memberships()).toHaveLength(2)
  })
})
