import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { roleDomains } from '../../../contracts/role-domains'
import { resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { scopeFor } from './routes/governed-execution'
import { createWorkbenchBffRoutes, createWorkbenchSessionRoutes } from './routes/workbench-bff'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
const environmentKeys = ['GOVERNED_EXECUTION_PREVIEW', 'GOVERNED_EXECUTION_PERSISTENCE', 'ORGANIZATION_MEMORY_PREVIEW', 'ORGANIZATION_MEMORY_PERSISTENCE', 'REPLIT_DEPLOYMENT'] as const
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let issuer: OneAuthFixture
let restoreIssuer: () => void

beforeAll(async () => { issuer = await startOneAuthFixture(); restoreIssuer = issuer.configure() })
afterAll(async () => { restoreIssuer(); await issuer.close() })
beforeEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW
  delete process.env.ORGANIZATION_MEMORY_PREVIEW
  delete process.env.REPLIT_DEPLOYMENT
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  resetGovernedExecutionPreview()
  resetOrganizationMemoryPreview()
})
afterEach(() => {
  for (const key of environmentKeys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
})

const members = [
  membershipRow({ membershipId: 'mbr-csm', ...scope, principalId: 'user_csm', role: 'member', businessRole: 'Customer Success Manager' }),
  membershipRow({ membershipId: 'mbr-founder', ...scope, principalId: 'user_founder', role: 'owner', businessRole: 'Founder / Executive' }),
  membershipRow({ membershipId: 'mbr-owner', ...scope, principalId: 'user_owner_no_business_role', role: 'owner' }),
  membershipRow({ membershipId: 'mbr-unknown', ...scope, principalId: 'user_unknown_role', role: 'admin', businessRole: 'Chief Everything Officer' }),
  membershipRow({ membershipId: 'mbr-prototype', ...scope, principalId: 'user_prototype_role', role: 'member', businessRole: 'constructor' }),
]

function workbench() {
  const { membership } = openMembershipDatabase(members)
  return new Hono()
    .route('/api/session', createWorkbenchSessionRoutes({ membership }))
    .route('/api/workbench', createWorkbenchBffRoutes({ membership }))
}
const headers = async (principalId: string) => ({ authorization: `Bearer ${await issuer.token({ principalId, ...scope })}` })

describe('Workbench role comes from the current membership', () => {
  it('carries the permission role and business role through scope', async () => {
    const { membership } = openMembershipDatabase(members)
    const request = new Request('https://platform.example.invalid/api/workbench', { headers: await headers('user_csm') })
    expect(await scopeFor(request, { membership })).toEqual({ ...scope, actor: 'user_csm', role: 'member', businessRole: 'Customer Success Manager' })
  })

  it('uses a business role that the role catalogue defines', async () => {
    const app = workbench()
    const session = await app.request('/api/session', { headers: await headers('user_csm') })
    expect(session.status).toBe(200)
    expect(await session.json()).toMatchObject({ role: 'Customer Success Manager', membershipRole: 'member', permittedDomains: roleDomains['Customer Success Manager'] })
    const bootstrap = await app.request('/api/workbench?op=bootstrap', { headers: await headers('user_csm') })
    expect(bootstrap.status).toBe(200)
    expect(await bootstrap.json()).toMatchObject({ role: 'Customer Success Manager', membershipRole: 'member', permittedDomains: roleDomains['Customer Success Manager'] })
  })

  it('grants every domain only to a stored Founder / Executive business role', async () => {
    const session = await workbench().request('/api/session', { headers: await headers('user_founder') })
    expect(await session.json()).toMatchObject({ role: 'Founder / Executive', membershipRole: 'owner', permittedDomains: roleDomains['Founder / Executive'] })
  })

  it.each([
    ['no business role, even for an owner', 'user_owner_no_business_role', 'owner'],
    ['an unknown business role', 'user_unknown_role', 'admin'],
    ['an inherited object key', 'user_prototype_role', 'member'],
  ])('falls back to the least-privileged Team Member for %s', async (_name, principalId, membershipRole) => {
    const app = workbench()
    for (const path of ['/api/session', '/api/workbench?op=bootstrap']) {
      const response = await app.request(path, { headers: await headers(principalId) })
      expect(response.status).toBe(200)
      const body = await response.json() as { role: string; membershipRole: string; permittedDomains: string[] }
      expect(body).toMatchObject({ role: 'Team Member', membershipRole, permittedDomains: roleDomains['Team Member'] })
      expect(body.permittedDomains).not.toEqual(roleDomains['Founder / Executive'])
    }
  })
})
