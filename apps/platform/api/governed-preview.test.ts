import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCapabilityTransport } from './services/capability-transport'
import { authorizeTenantBinding } from './services/governed-execution'
import { scopeFor } from './routes/governed-execution'

beforeEach(() => {
  vi.stubEnv('GOVERNED_EXECUTION_PREVIEW', '1')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('REPLIT_DEPLOYMENT', undefined)
  vi.stubEnv('SPINE_GATEWAY_URL', undefined)
  vi.stubEnv('ONE_AUTH_JWKS_URL', undefined)
  vi.stubEnv('ONE_AUTH_ISSUER', undefined)
  vi.stubEnv('ONE_AUTH_AUDIENCE', undefined)
})

afterEach(() => vi.unstubAllEnvs())

describe('governed preview boundary', () => {
  it.each([
    ['NODE_ENV', 'production'],
    ['REPLIT_DEPLOYMENT', '1'],
  ])('denies preview fallback when %s=%s despite the preview flag', async (name, value) => {
    vi.stubEnv(name, value)

    expect(() => createCapabilityTransport()).toThrow('capability_transport_unavailable')
    await expect(authorizeTenantBinding({ tenantId: 'tenant-development', workspaceId: 'workspace-development', providerId: 'zendesk', subjectType: 'organization', subjectId: 'tenant-development', oauthCustody: 'Spine Broker' })).rejects.toThrow('provider_oauth_required')
    expect(await scopeFor(new Request('http://localhost/api/governed-execution/bindings'))).toEqual({ error: 'one_auth_not_configured' })
  })

  it('retains explicit preview behavior in a non-production environment', async () => {
    expect(() => createCapabilityTransport()).not.toThrow()
    expect(await scopeFor(new Request('http://localhost/api/governed-execution/bindings'))).toEqual({ tenantId: 'tenant-development', workspaceId: 'workspace-development', actor: 'preview-user' })
  })
})
