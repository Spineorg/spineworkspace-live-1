import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrganizationMemoryProjection } from '../../../contracts/organization-memory'
import type { ProfileToolkitResult } from '../../../contracts/profile-toolkit'
import { resetGovernedExecutionPreview } from '../../../packages/database/src/governed-execution'
import { resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { createPlatformApp } from './boot'
import { appRouter } from './router'
import { addOrganizationConnector } from './services/organization-memory'
import { membershipRow, openMembershipDatabase } from './test-support/membership-database'
import { startOneAuthFixture, type OneAuthFixture } from './test-support/one-auth-fixture'

// Two members of one workspace and a signed-in non-member, resolved through the
// real membership resolver over the SQLite fixture and verified loopback tokens.
const scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
const environmentKeys = ['GOVERNED_EXECUTION_PREVIEW', 'GOVERNED_EXECUTION_PERSISTENCE', 'ORGANIZATION_MEMORY_PREVIEW', 'ORGANIZATION_MEMORY_PERSISTENCE', 'PROFILE_TOOLKIT_PREVIEW', 'REPLIT_DEPLOYMENT'] as const
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]))
let issuer: OneAuthFixture
let restoreIssuer: () => void

beforeAll(async () => { issuer = await startOneAuthFixture(); restoreIssuer = issuer.configure() })
afterAll(async () => { restoreIssuer(); await issuer.close() })
beforeEach(() => {
  for (const key of environmentKeys) delete process.env[key]
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
  process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
  resetOrganizationMemoryPreview()
  resetGovernedExecutionPreview()
})
afterEach(() => {
  for (const key of environmentKeys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
  resetOrganizationMemoryPreview()
})

function platform() {
  const { membership } = openMembershipDatabase([
    membershipRow({ membershipId: 'mbr-ana', ...scope, principalId: 'user_ana', role: 'member' }),
    membershipRow({ membershipId: 'mbr-ben', ...scope, principalId: 'user_ben', role: 'member' }),
  ])
  return { membership, app: createPlatformApp({ executionAuthority: { membership } }) }
}
const headers = async (principalId: string) => ({ authorization: `Bearer ${await issuer.token({ principalId, ...scope })}`, 'content-type': 'application/json' })
async function proposePersonal(app: ReturnType<typeof platform>['app'], principalId: string, name: string) {
  const response = await app.request('/api/organization-memory/connectors', { method: 'POST', headers: await headers(principalId), body: JSON.stringify({ providerId: 'notion', name, scope: 'User' }) })
  expect(response.status).toBe(201)
  return response.json() as Promise<{ event: { payload: { ownerPrincipalId?: string } } }>
}
async function personalTitles(app: ReturnType<typeof platform>['app'], principalId: string) {
  const response = await app.request('/api/profile-toolkit/personal', { headers: await headers(principalId) })
  expect(response.status).toBe(200)
  const result = await response.json() as ProfileToolkitResult
  if (!('books' in result)) throw new Error(result.reason)
  return result.books.map(book => book.title)
}

describe('personal memory isolation between members of one workspace', () => {
  it('records the owner on User-scoped memory written through the organization memory route', async () => {
    const { app } = platform()
    expect((await proposePersonal(app, 'user_ana', 'Notion · Ana private notes')).event.payload.ownerPrincipalId).toBe('user_ana')
    await expect(addOrganizationConnector(scope.tenantId, scope.workspaceId, { providerId: 'notion', name: 'Unowned personal note', scope: 'User' })).rejects.toThrow('user_memory_owner_required')
  })

  it('shows each member only their own personal books', async () => {
    const { app } = platform()
    await proposePersonal(app, 'user_ana', 'Notion · Ana private notes')
    await proposePersonal(app, 'user_ben', 'Notion · Ben private notes')
    expect(await personalTitles(app, 'user_ana')).toEqual(['Notion · Ana private notes'])
    expect(await personalTitles(app, 'user_ben')).toEqual(['Notion · Ben private notes'])

    const organization = await app.request('/api/profile-toolkit/organization', { headers: await headers('user_ben') })
    const books = (await organization.json() as { books: { scope: string }[] }).books
    expect(books.length).toBeGreaterThan(0)
    expect(books.every(book => book.scope !== 'User')).toBe(true)
  })

  it('keeps another member’s personal memory out of shared projections', async () => {
    const { app } = platform()
    await proposePersonal(app, 'user_ana', 'Notion · Ana private notes')
    const ben = await app.request('/api/organization-memory/projection', { headers: await headers('user_ben') })
    expect(ben.status).toBe(200)
    const benText = JSON.stringify(await ben.json())
    expect(benText).not.toContain('Ana private notes')
    const canvas = await app.request('/api/workbench?op=canvas', { headers: await headers('user_ben') })
    expect(canvas.status).toBe(200)
    expect(JSON.stringify(await canvas.json())).not.toContain('Ana private notes')
    const ana = await app.request('/api/organization-memory/projection', { headers: await headers('user_ana') })
    const anaProjection = await ana.json() as OrganizationMemoryProjection
    expect(anaProjection.recentEvents.some(event => event.payload.name === 'Notion · Ana private notes' && event.payload.ownerPrincipalId === 'user_ana')).toBe(true)
  })

  it('serves the same isolation through tRPC', async () => {
    const { app, membership } = platform()
    await proposePersonal(app, 'user_ana', 'Notion · Ana private notes')
    const call = async (principalId: string) => appRouter.createCaller({ req: new Request('https://platform.example.invalid/api/trpc', { headers: await headers(principalId) }), resHeaders: new Headers(), membership })
      .platform.profileToolkit.projection('personal')
    expect(await call('user_ana')).toMatchObject({ books: [{ title: 'Notion · Ana private notes' }] })
    expect(await call('user_ben')).toMatchObject({ state: 'empty', books: [] })
    expect(await call('user_stranger')).toEqual({ version: 'spine-profile-toolkit.v1', state: 'forbidden', reason: 'current_membership_not_found' })
  })

  it('denies a signed-in non-member and an unconfigured membership authority', async () => {
    const { app } = platform()
    for (const kind of ['personal', 'organization']) {
      const stranger = await app.request(`/api/profile-toolkit/${kind}`, { headers: await headers('user_stranger') })
      expect(stranger.status).toBe(403)
      expect(await stranger.json()).toEqual({ version: 'spine-profile-toolkit.v1', state: 'forbidden', reason: 'current_membership_not_found' })
    }
    const unconfigured = await createPlatformApp().request('/api/profile-toolkit/personal', { headers: await headers('user_ana') })
    expect(unconfigured.status).toBe(503)
    expect(await unconfigured.json()).toMatchObject({ state: 'unavailable', reason: 'current_membership_authority_unconfigured' })
  })
})
