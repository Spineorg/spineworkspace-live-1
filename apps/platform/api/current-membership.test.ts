import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveCurrentAuthority } from './services/current-authority'
import { createCurrentMembershipResolver, createPlatformMembershipResolver, platformMembershipConfiguration } from './services/current-membership'
import type { VerifiedOneAuthIdentity } from './services/one-auth'
import { resolveKpiMappingAuthority } from './services/mapping-studio'
import { fixturePolicyVersion, membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'
import { createSqlWorkspaceMembershipStore } from '../../../packages/database/src/workspace-membership'

const tenantA = 'tenant-alpha'
const tenantB = 'tenant-beta'
const workspace = 'workspace-alpha'
const rows = [
  membershipRow({ membershipId: 'mbr-owner', tenantId: tenantA, workspaceId: workspace, principalId: 'user_owner', role: 'owner', businessRole: 'Founder / Executive' }),
  membershipRow({ membershipId: 'mbr-admin', tenantId: tenantA, workspaceId: workspace, principalId: 'user_admin', role: 'admin', businessRole: 'Platform Administrator' }),
  membershipRow({ membershipId: 'mbr-member', tenantId: tenantA, workspaceId: workspace, principalId: 'user_member', role: 'member', businessRole: 'Customer Success Manager' }),
  membershipRow({ membershipId: 'mbr-member-beta', tenantId: tenantB, workspaceId: 'workspace-beta', principalId: 'user_member', role: 'manager' }),
  membershipRow({ membershipId: 'mbr-member-paused', tenantId: tenantA, workspaceId: 'workspace-paused', principalId: 'user_member', role: 'admin', status: 'suspended' }),
  membershipRow({ membershipId: 'mbr-suspended', tenantId: tenantA, workspaceId: workspace, principalId: 'user_suspended', role: 'admin', status: 'suspended' }),
  membershipRow({ membershipId: 'mbr-invited', tenantId: tenantA, workspaceId: workspace, principalId: 'user_invited', role: 'member', status: 'invited' }),
  membershipRow({ membershipId: 'mbr-elsewhere', tenantId: tenantA, workspaceId: 'workspace-other', principalId: 'user_elsewhere', role: 'owner' }),
  // Same workspace identifier under another tenant: never a match for tenant-alpha.
  membershipRow({ membershipId: 'mbr-foreign', tenantId: tenantB, workspaceId: workspace, principalId: 'user_foreign', role: 'owner' }),
]

const expiresAt = () => Math.floor(Date.now() / 1000) + 300
function identity(principalId: string, scope = { tenantId: tenantA, workspaceId: workspace }, claims: Record<string, unknown> = {}): VerifiedOneAuthIdentity {
  return { principalId, ...scope, credentialExpiresAt: expiresAt(), issuer: 'https://issuer.example.invalid', claims }
}
const request = (headers: Record<string, string> = {}) => new Request('https://platform.example.invalid/api/session', { headers })

describe('database-backed current membership resolver', () => {
  it('resolves an active owner with the stored role, membership, email and policy version', async () => {
    const database = openMembershipDatabase(rows)
    const verified = identity('user_owner')
    const result = await database.membership({ request: request(), identity: verified })
    expect(result).toEqual({
      ok: true,
      workspaceId: workspace,
      businessRole: 'Founder / Executive',
      actor: {
        ok: true, principalId: 'user_owner', tenantId: tenantA, membershipId: 'mbr-owner', role: 'owner',
        email: 'user_owner@example.invalid', policyVersion: fixturePolicyVersion,
        credentialExpiresAt: verified.credentialExpiresAt, credentialKind: 'session',
        memberships: [{ tenantId: tenantA, membershipId: 'mbr-owner', role: 'owner', status: 'active' }],
      },
    })
  })

  it('resolves an active admin', async () => {
    const result = await openMembershipDatabase(rows).membership({ request: request(), identity: identity('user_admin') })
    expect(result).toMatchObject({ ok: true, businessRole: 'Platform Administrator', actor: { role: 'admin', membershipId: 'mbr-admin' } })
  })

  it('resolves an active member and lists only that principal’s active memberships', async () => {
    const result = await openMembershipDatabase(rows).membership({ request: request(), identity: identity('user_member') })
    if (!result.ok) throw new Error(result.code)
    expect(result.actor.role).toBe('member')
    expect(result.businessRole).toBe('Customer Success Manager')
    expect(result.actor.memberships).toEqual([
      { tenantId: tenantA, membershipId: 'mbr-member', role: 'member', status: 'active' },
      { tenantId: tenantB, membershipId: 'mbr-member-beta', role: 'manager', status: 'active' },
    ])
  })

  it.each([
    ['suspended', 'user_suspended', 'current_membership_inactive'],
    ['invited', 'user_invited', 'current_membership_inactive'],
  ])('denies a %s membership', async (_state, principalId, code) => {
    expect(await openMembershipDatabase(rows).membership({ request: request(), identity: identity(principalId) })).toEqual({ ok: false, status: 403, code })
  })

  it('denies a principal whose membership is in another workspace', async () => {
    expect(await openMembershipDatabase(rows).membership({ request: request(), identity: identity('user_elsewhere') }))
      .toEqual({ ok: false, status: 403, code: 'current_membership_not_found' })
  })

  it('denies a principal whose membership is in another tenant with the same workspace identifier', async () => {
    expect(await openMembershipDatabase(rows).membership({ request: request(), identity: identity('user_foreign') }))
      .toEqual({ ok: false, status: 403, code: 'current_membership_not_found' })
    expect(await openMembershipDatabase(rows).membership({ request: request(), identity: identity('user_owner', { tenantId: tenantB, workspaceId: workspace }) }))
      .toEqual({ ok: false, status: 403, code: 'current_membership_not_found' })
  })

  it('answers 503 when the membership store fails', async () => {
    const database = openMembershipDatabase(rows, { beforeQuery: async () => { throw new Error('connection refused') } })
    expect(await database.membership({ request: request(), identity: identity('user_owner') }))
      .toEqual({ ok: false, status: 503, code: 'current_membership_store_unavailable' })
    const opening = createPlatformMembershipResolver({ DATABASE_URL: 'postgresql://membership-fixture.invalid/platform' }, () => { throw new Error('connect failed') })!
    expect(await opening({ request: request(), identity: identity('user_owner') })).toEqual({ ok: false, status: 503, code: 'current_membership_store_unavailable' })
  })

  it('treats a corrupt stored role as unavailable instead of mapping it', async () => {
    const store = createSqlWorkspaceMembershipStore(async () => [{
      id: 'mbr-corrupt', tenant_id: tenantA, workspace_id: workspace, principal_id: 'user_owner', email: 'user_owner@example.invalid', role: 'superuser', business_role: null, status: 'active', policy_version: fixturePolicyVersion,
    }])
    expect(await createCurrentMembershipResolver(store)({ request: request(), identity: identity('user_owner') }))
      .toEqual({ ok: false, status: 503, code: 'current_membership_store_unavailable' })
  })

  it('reads the role from the database, never from claims or headers', async () => {
    const result = await openMembershipDatabase(rows).membership({
      request: request({ 'x-role': 'owner', 'x-membership-role': 'admin', 'x-tenant-id': tenantB, 'x-workspace-id': 'workspace-beta' }),
      identity: identity('user_member', undefined, { role: 'owner', org_role: 'org:admin', tenant_role: 'admin', business_role: 'Founder / Executive' }),
    })
    expect(result).toMatchObject({ ok: true, workspaceId: workspace, businessRole: 'Customer Success Manager', actor: { tenantId: tenantA, role: 'member' } })
  })

  it('re-reads membership on every call', async () => {
    const database = openMembershipDatabase(rows)
    expect((await database.membership({ request: request(), identity: identity('user_admin') })).ok).toBe(true)
    database.setStatus('mbr-admin', 'suspended')
    expect(await database.membership({ request: request(), identity: identity('user_admin') })).toEqual({ ok: false, status: 403, code: 'current_membership_inactive' })
    database.setStatus('mbr-admin', 'active')
    expect((await database.membership({ request: request(), identity: identity('user_admin') })).ok).toBe(true)
    expect(database.commands.filter(command => command.sql.includes('FROM workspace_memberships'))).toHaveLength(6)
  })

  it('applies the migration constraints for roles and one membership per principal and workspace', () => {
    const database = openMembershipDatabase(rows)
    expect(() => database.insertMembership(membershipRow({ membershipId: 'mbr-upper', tenantId: tenantA, workspaceId: workspace, principalId: 'user_new', role: 'Owner' }))).toThrow(/CHECK constraint/)
    expect(() => database.insertMembership(membershipRow({ membershipId: 'mbr-unknown', tenantId: tenantA, workspaceId: workspace, principalId: 'user_new', role: 'member', status: 'pending' }))).toThrow(/CHECK constraint/)
    expect(() => database.insertMembership(membershipRow({ membershipId: 'mbr-duplicate', tenantId: tenantA, workspaceId: workspace, principalId: 'user_owner', role: 'member' }))).toThrow(/UNIQUE constraint/)
  })
})

describe('current authority through a verified One Auth token and the membership database', () => {
  let issuer: OneAuthFixture
  let restore: () => void
  beforeAll(async () => { issuer = await startOneAuthFixture(); restore = issuer.configure() })
  afterAll(async () => { restore(); await issuer.close() })
  afterEach(() => vi.restoreAllMocks())

  const bearer = async (principalId: string, scope = { tenantId: tenantA, workspaceId: workspace }) =>
    new Request('https://platform.example.invalid/api/trpc', { headers: { authorization: `Bearer ${await issuer.token({ principalId, ...scope, claims: { role: 'owner' } })}` } })

  it('grants the stored permission role and keeps KPI mapping admin-only', async () => {
    const { membership } = openMembershipDatabase(rows)
    const admin = await resolveCurrentAuthority(await bearer('user_admin'), membership)
    expect(admin).toMatchObject({ ok: true, businessRole: 'Platform Administrator', context: { tenantId: tenantA, workspaceId: workspace, actorId: 'user_admin', roles: ['admin'] } })
    expect((await resolveKpiMappingAuthority(await bearer('user_admin'), membership)).ok).toBe(true)
    const member = await resolveCurrentAuthority(await bearer('user_member'), membership)
    expect(member).toMatchObject({ ok: true, context: { roles: ['member'] } })
    expect(await resolveKpiMappingAuthority(await bearer('user_member'), membership)).toMatchObject({ ok: false, status: 403, code: 'kpi_mapping_admin_required' })
  })

  it('denies a signed-in principal without a membership and an inactive membership', async () => {
    const { membership } = openMembershipDatabase(rows)
    expect(await resolveCurrentAuthority(await bearer('user_stranger'), membership)).toEqual({ ok: false, status: 403, code: 'current_membership_not_found' })
    expect(await resolveCurrentAuthority(await bearer('user_suspended'), membership)).toEqual({ ok: false, status: 403, code: 'current_membership_inactive' })
    expect(await resolveCurrentAuthority(new Request('https://platform.example.invalid/api/trpc'), membership)).toEqual({ ok: false, status: 401, code: 'one_auth_required' })
  })
})

describe('Platform membership configuration', () => {
  it('is configured only by a PostgreSQL Platform database URL', () => {
    expect(platformMembershipConfiguration({})).toEqual({ configured: false, reason: 'platform_database_not_configured' })
    expect(platformMembershipConfiguration({ DATABASE_URL: 'mysql://fixture.invalid/platform' })).toEqual({ configured: false, reason: 'membership_store_requires_postgresql' })
    expect(platformMembershipConfiguration({ DATABASE_URL: 'not a url' })).toEqual({ configured: false, reason: 'platform_database_url_invalid' })
    expect(platformMembershipConfiguration({ DEV_DATABASE_URL: 'postgres://fixture.invalid/platform' })).toMatchObject({ configured: true })
    expect(createPlatformMembershipResolver({})).toBeUndefined()
  })

  it('opens the store lazily, once, on first use', async () => {
    const database = openMembershipDatabase(rows)
    const connect = vi.fn(() => database.store)
    const membership = createPlatformMembershipResolver({ DATABASE_URL: 'postgresql://fixture.invalid/platform' }, connect)!
    expect(connect).not.toHaveBeenCalled()
    await membership({ request: request(), identity: identity('user_owner') })
    await membership({ request: request(), identity: identity('user_member') })
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect).toHaveBeenCalledWith('postgresql://fixture.invalid/platform', expect.anything())
  })
})
