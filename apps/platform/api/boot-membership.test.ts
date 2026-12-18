import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

// The production default export, with only the PostgreSQL connection of the
// membership store replaced by the isolated SQLite membership fixture. Boot
// configuration, the store's SQL, the resolver and route wiring are real. This
// is not a PostgreSQL connection or Neon evidence.
const database = vi.hoisted(() => ({
  query: undefined as undefined | ((sql: string, params: readonly unknown[]) => Promise<Record<string, unknown>[]>),
  urls: [] as string[],
}))
vi.mock('../../../packages/database/src/workspace-membership', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../packages/database/src/workspace-membership')>()
  return {
    ...actual,
    createPostgresWorkspaceMembershipStore: (url: string) => {
      database.urls.push(url)
      return actual.createSqlWorkspaceMembershipStore(async (sql, params) => {
        if (!database.query) throw new Error('membership_fixture_closed')
        return database.query(sql, params)
      })
    },
  }
})

const scope = { tenantId: 'tenant-alpha', workspaceId: 'workspace-alpha' }
const environmentKeys = ['DATABASE_URL', 'DEV_DATABASE_URL', 'GOVERNED_EXECUTION_PREVIEW', 'ORGANIZATION_MEMORY_PREVIEW', 'PROFILE_TOOLKIT_PREVIEW', 'REPLIT_DEPLOYMENT'] as const
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let issuer: OneAuthFixture
let restoreIssuer: () => void

beforeAll(async () => { issuer = await startOneAuthFixture(); restoreIssuer = issuer.configure() })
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
const signedIn = async (principalId: string) => ({ authorization: `Bearer ${await issuer.token({ principalId, ...scope })}` })
const membershipCheck = async (response: Response) => ((await response.json()) as { checks: { id: string; state: string }[] }).checks.find(check => check.id === 'current_membership')

describe('production boot current-membership wiring', () => {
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
