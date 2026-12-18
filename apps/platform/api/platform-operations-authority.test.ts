import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { suggestMappings } from '@spineworkspace/mapping-studio'
import { createPlatformApp } from './boot'
import { appRouter } from './router'
import type { CurrentMembershipResolver } from './services/current-authority'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

const scope = { tenantId: 'tenant-alpha', workspaceId: 'workspace-alpha' }
const database = openMembershipDatabase([
  membershipRow({ membershipId: 'mbr-owner', ...scope, principalId: 'user_owner', role: 'owner' }),
  membershipRow({ membershipId: 'mbr-admin', ...scope, principalId: 'user_admin', role: 'admin' }),
  membershipRow({ membershipId: 'mbr-manager', ...scope, principalId: 'user_manager', role: 'manager' }),
  membershipRow({ membershipId: 'mbr-member', ...scope, principalId: 'user_member', role: 'member' }),
  membershipRow({ membershipId: 'mbr-suspended', ...scope, principalId: 'user_suspended', role: 'admin', status: 'suspended' }),
])
let issuer: OneAuthFixture
let restoreIssuer: () => void
beforeAll(async () => { issuer = await startOneAuthFixture(); restoreIssuer = issuer.configure() })
afterAll(async () => { restoreIssuer(); await issuer.close() })

async function callerWith(membership: CurrentMembershipResolver | undefined, principalId?: string) {
  const headers: Record<string, string> = principalId ? { authorization: `Bearer ${await issuer.token({ principalId, ...scope, claims: { role: 'admin' } })}` } : {}
  return appRouter.createCaller({ req: new Request('https://platform.example.invalid/api/trpc', { headers }), resHeaders: new Headers(), membership }).platform
}
const caller = (principalId?: string) => callerWith(database.membership, principalId)
type Platform = Awaited<ReturnType<typeof callerWith>>
const operatorCalls: [string, (platform: Platform) => Promise<unknown>][] = [
  ['service inventory', platform => platform.serviceManagement.inventory()],
  ['service probe', platform => platform.serviceManagement.probe({})],
  ['environment configuration', platform => platform.environment.configuration('development')],
]
const memberCalls: [string, (platform: Platform) => Promise<unknown>][] = [
  ['schema registry list', platform => platform.schemaRegistry.list({})],
  ['schema registry versions', platform => platform.schemaRegistry.versions({ schemaId: 'account' })],
  ['Mapping Studio catalog', platform => platform.mappingStudio.catalog()],
  ['Mapping Studio preview', platform => platform.mappingStudio.preview({ mappings: [suggestMappings()] })],
]

describe('Platform operations procedures require current membership', () => {
  it.each([...operatorCalls, ...memberCalls])('rejects an anonymous %s call', async (_name, call) => {
    await expect(call(await caller())).rejects.toMatchObject({ code: 'UNAUTHORIZED', message: 'one_auth_required' })
  })

  it.each([...operatorCalls, ...memberCalls])('rejects %s for a signed-in non-member and a suspended member', async (_name, call) => {
    await expect(call(await caller('user_stranger'))).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'current_membership_not_found' })
    await expect(call(await caller('user_suspended'))).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'current_membership_inactive' })
  })

  it.each([...operatorCalls, ...memberCalls])('stays unavailable for %s when no membership authority is registered', async (_name, call) => {
    await expect(call(await callerWith(undefined, 'user_owner'))).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: 'current_membership_authority_unconfigured' })
  })

  it.each(operatorCalls)('limits %s to an active owner or admin', async (_name, call) => {
    for (const principalId of ['user_owner', 'user_admin']) await expect(call(await caller(principalId))).resolves.toBeTruthy()
    for (const principalId of ['user_manager', 'user_member']) {
      await expect(call(await caller(principalId))).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'current_role_not_permitted' })
    }
  })

  it('serves the schema registry and Mapping Studio to any active member while KPI previews stay admin-only', async () => {
    const member = await caller('user_member')
    expect(Array.isArray(await member.schemaRegistry.list({}))).toBe(true)
    expect(await member.mappingStudio.catalog()).toMatchObject({ canMapKpis: false })
    expect(await member.mappingStudio.preview({ mappings: [suggestMappings()] })).toMatchObject({ kpiResult: { value: null } })
    const kpi = { mappings: [suggestMappings()], kpiId: 'nrr', kpiValues: { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 } }
    await expect(member.mappingStudio.preview(kpi)).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'kpi_mapping_admin_required' })
    const admin = await caller('user_admin')
    expect(await admin.mappingStudio.catalog()).toMatchObject({ canMapKpis: true })
    expect(await admin.mappingStudio.preview(kpi)).toMatchObject({ kpiResult: { value: 107 } })
  })

  it('returns real inventory and probe results to an operator without inventing observations', async () => {
    const owner = await caller('user_owner')
    const inventory = await owner.serviceManagement.inventory()
    expect(inventory.services.length).toBeGreaterThan(0)
    const probe = await owner.serviceManagement.probe({})
    expect(probe.observations.length).toBeGreaterThan(0)
    expect(probe.configuredCount).toBe(probe.observations.filter(observation => observation.configured).length)
  })

  it('keeps the architecture decision and requirement registers public', async () => {
    const anonymous = await caller()
    expect((await anonymous.architecture.decisions()).decisions.length).toBeGreaterThan(0)
    expect(await anonymous.architecture.requirements()).toBeTruthy()
    expect(await anonymous.architecture.validate()).toBeTruthy()
  })

  it('answers over HTTP with 401 for anonymous and 403 for a member on operator procedures', async () => {
    const app = createPlatformApp({ executionAuthority: { membership: database.membership } })
    expect((await app.request('/api/trpc/platform.serviceManagement.inventory')).status).toBe(401)
    const member = await app.request('/api/trpc/platform.serviceManagement.inventory', { headers: { authorization: `Bearer ${await issuer.token({ principalId: 'user_member', ...scope })}` } })
    expect(member.status).toBe(403)
    const admin = await app.request('/api/trpc/platform.serviceManagement.inventory', { headers: { authorization: `Bearer ${await issuer.token({ principalId: 'user_admin', ...scope })}` } })
    expect(admin.status).toBe(200)
    expect((await app.request('/api/trpc/platform.architecture.decisions')).status).toBe(200)
  })
})
