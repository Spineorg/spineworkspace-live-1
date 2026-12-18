import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOrganizationMemoryStore, resetOrganizationMemoryPreview } from '../../../packages/database/src/organization-memory'
import { getProfileToolkitProjection } from './services/profile-toolkit'

const environmentKeys = ['NODE_ENV', 'REPLIT_DEPLOYMENT', 'PROFILE_TOOLKIT_PREVIEW', 'ORGANIZATION_MEMORY_PREVIEW', 'ORGANIZATION_MEMORY_PERSISTENCE', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'DATABASE_URL', 'DEV_DATABASE_URL']
const original = { ...process.env }

beforeEach(() => {
  resetOrganizationMemoryPreview()
  delete process.env.REPLIT_DEPLOYMENT
  delete process.env.DATABASE_URL
  delete process.env.DEV_DATABASE_URL
  delete process.env.ONE_AUTH_JWKS_URL
  delete process.env.ONE_AUTH_ISSUER
  delete process.env.ONE_AUTH_AUDIENCE
  process.env.NODE_ENV = 'test'
  process.env.PROFILE_TOOLKIT_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
})

afterEach(() => {
  for (const key of environmentKeys) {
    const value = original[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetOrganizationMemoryPreview()
})

describe('Profile Toolkit projections', () => {
  it('projects organization books, lifecycle hooks and sync evidence', async () => {
    const result = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/organization'), 'organization')
    expect(result.state).toBe('development_sample')
    if (!('books' in result)) throw new Error('projection_expected')
    expect(result.scope).toEqual({ kind: 'organization', tenantId: 'tenant-development', workspaceId: 'workspace-development', subjectId: 'preview-user' })
    expect(result.books).toHaveLength(4)
    expect(result.hooks).toHaveLength(4)
    expect(result.syncs).toHaveLength(3)
    expect(result.sourceSummary).toEqual({ books: 4, pendingApprovals: 1, pendingReadback: 1, synchronized: 2 })
    expect(result.boundaries).toEqual({ canonicalWrite: 'not_permitted', privateSharedSeparation: true, externalMutation: 'governed_only', projectionWindow: 'recent_revision_window' })
  })

  it('keeps User memory separate from organization and Workspace books', async () => {
    await createOrganizationMemoryStore().appendEvent('tenant-development', 'workspace-development', {
      eventType: 'connector.readback', providerId: 'github', connectionId: 'kimi:github', evidence: 'observed', correlationId: 'corr_personal_book', planHash: `sha256:${'b'.repeat(64)}`,
      payload: { name: 'Personal architecture note', scope: 'User', state: 'pending_governed_review', readback: 'matched', dispatched: false, body: 'Personal only', sourceRevision: 'rev-personal', evidenceRefs: ['fixture://personal-book'], host: 'kimi', ownerPrincipalId: 'preview-user' },
    })
    const personal = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/personal'), 'personal')
    expect('books' in personal && personal.books).toHaveLength(1)
    expect('books' in personal && personal.books[0]).toMatchObject({ scope: 'User', body: 'Personal only', host: 'kimi', sourceRevision: 'rev-personal' })
    const organization = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/organization'), 'organization')
    expect('books' in organization && organization.books.every(book => book.scope !== 'User')).toBe(true)
  })

  it('excludes User events without an owner and User events owned by another principal', async () => {
    const store = createOrganizationMemoryStore()
    const personalEvent = (name: string, ownerPrincipalId?: string) => store.appendEvent('tenant-development', 'workspace-development', {
      eventType: 'connector.proposed', providerId: 'notion', connectionId: `conn_${name}`, evidence: 'development_sample', correlationId: `corr_${name}`, planHash: `sha256:${'c'.repeat(64)}`,
      payload: { name, scope: 'User', state: 'proposed', readback: 'not_observed', dispatched: false, ...(ownerPrincipalId ? { ownerPrincipalId } : {}) },
    })
    await personalEvent('Ownerless legacy note')
    await personalEvent('Another member note', 'another-member')
    const personal = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/personal'), 'personal')
    expect(personal.state).toBe('empty')
    expect('books' in personal && personal.books).toEqual([])
  })

  it('rejects an owner on shared memory events', async () => {
    await expect(createOrganizationMemoryStore().appendEvent('tenant-development', 'workspace-development', {
      eventType: 'connector.proposed', providerId: 'notion', connectionId: 'conn_shared_owner', evidence: 'development_sample', correlationId: 'corr_shared_owner', planHash: `sha256:${'d'.repeat(64)}`,
      payload: { name: 'Shared note', scope: 'Workspace', state: 'proposed', readback: 'not_observed', dispatched: false, ownerPrincipalId: 'preview-user' },
    })).rejects.toThrow('organization_memory_owner_invalid')
  })

  it('returns an honest empty personal projection when no User events exist', async () => {
    const result = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/personal'), 'personal')
    expect(result.state).toBe('empty')
    if (!('books' in result)) throw new Error('projection_expected')
    expect(result.books).toEqual([])
    expect(result.syncs).toEqual([])
  })

  it('refuses the preview fallback in production', async () => {
    process.env.NODE_ENV = 'production'
    const result = await getProfileToolkitProjection(new Request('http://localhost/api/profile-toolkit/organization'), 'organization')
    expect(result).toEqual({ version: 'spine-profile-toolkit.v1', state: 'authentication_required', reason: 'one_auth_not_configured' })
  })
})

describe('Profile Toolkit REST boundary', () => {
  it('serves organization and personal projections with validation', async () => {
    const { default: app } = await import('./boot')
    delete process.env.ONE_AUTH_JWKS_URL
    delete process.env.ONE_AUTH_ISSUER
    delete process.env.ONE_AUTH_AUDIENCE
    const organization = await app.request('/api/profile-toolkit/organization')
    expect(organization.status).toBe(200)
    const personal = await app.request('/api/profile-toolkit/personal')
    expect(personal.status).toBe(200)
    const invalid = await app.request('/api/profile-toolkit/not-a-profile')
    expect(invalid.status).toBe(400)
  })

  it('requires authentication when no explicit preview is enabled', async () => {
    delete process.env.PROFILE_TOOLKIT_PREVIEW
    const { default: app } = await import('./boot')
    delete process.env.ONE_AUTH_JWKS_URL
    delete process.env.ONE_AUTH_ISSUER
    delete process.env.ONE_AUTH_AUDIENCE
    const response = await app.request('/api/profile-toolkit/organization')
    expect(response.status).toBe(401)
    expect((await response.json() as { state: string }).state).toBe('authentication_required')
  })
})
