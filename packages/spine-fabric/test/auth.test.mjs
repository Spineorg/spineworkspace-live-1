import test from 'node:test'
import assert from 'node:assert/strict'
import {
  oauthRequired,
  oneAuthConfigured,
  authenticateFabric,
  requireFabricRead,
  missingScopes,
  scopeFailure,
} from '../dist/auth.js'

function restoreEnvironment(original) {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

test('oauthRequired cannot be disabled in production or Replit', () => {
  const original = { NODE_ENV: process.env.NODE_ENV, REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT, FABRIC_REQUIRE_OAUTH: process.env.FABRIC_REQUIRE_OAUTH }
  try {
    process.env.NODE_ENV = 'development'
    delete process.env.REPLIT_DEPLOYMENT
    process.env.FABRIC_REQUIRE_OAUTH = '0'
    assert.equal(oauthRequired(), false)
    process.env.FABRIC_REQUIRE_OAUTH = '1'
    assert.equal(oauthRequired(), true)
    process.env.FABRIC_REQUIRE_OAUTH = '0'
    process.env.NODE_ENV = 'production'
    assert.equal(oauthRequired(), true)
    process.env.NODE_ENV = 'development'
    process.env.REPLIT_DEPLOYMENT = '1'
    assert.equal(oauthRequired(), true)
  } finally {
    restoreEnvironment(original)
  }
})

test('oneAuthConfigured requires JWKS, issuer, and audience', () => {
  const original = { ONE_AUTH_JWKS_URL: process.env.ONE_AUTH_JWKS_URL, ONE_AUTH_ISSUER: process.env.ONE_AUTH_ISSUER, ONE_AUTH_AUDIENCE: process.env.ONE_AUTH_AUDIENCE }
  try {
    delete process.env.ONE_AUTH_JWKS_URL
    delete process.env.ONE_AUTH_ISSUER
    delete process.env.ONE_AUTH_AUDIENCE
    assert.equal(oneAuthConfigured(), false)
    process.env.ONE_AUTH_JWKS_URL = 'https://auth.example.com/jwks'
    assert.equal(oneAuthConfigured(), false)
    process.env.ONE_AUTH_ISSUER = 'https://auth.example.com'
    assert.equal(oneAuthConfigured(), false)
    process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
    assert.equal(oneAuthConfigured(), true)
  } finally {
    restoreEnvironment(original)
  }
})

test('development-only authentication returns a fixed development principal', async () => {
  const original = { NODE_ENV: process.env.NODE_ENV, REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT, FABRIC_REQUIRE_OAUTH: process.env.FABRIC_REQUIRE_OAUTH }
  try {
    process.env.NODE_ENV = 'development'
    delete process.env.REPLIT_DEPLOYMENT
    process.env.FABRIC_REQUIRE_OAUTH = '0'
    const result = await authenticateFabric(new Request('http://localhost?tenant_id=injected&workspace_id=injected'))
    assert.equal(result.ok, true)
    assert.equal(result.principal.tenantId, 'tenant_development')
    assert.equal(result.principal.workspaceId, 'workspace_development')
    assert.equal(result.principal.subjectId, 'development-user')
    assert.equal(result.principal.subjectType, 'user')
    assert(result.principal.scopes.includes('fabric.read'))
    assert.equal(result.bearer, null)
  } finally {
    restoreEnvironment(original)
  }
})

test('authenticateFabric returns 503 when One Auth is not configured', async () => {
  const original = { NODE_ENV: process.env.NODE_ENV, FABRIC_REQUIRE_OAUTH: process.env.FABRIC_REQUIRE_OAUTH, ONE_AUTH_JWKS_URL: process.env.ONE_AUTH_JWKS_URL, ONE_AUTH_ISSUER: process.env.ONE_AUTH_ISSUER, ONE_AUTH_AUDIENCE: process.env.ONE_AUTH_AUDIENCE }
  try {
    process.env.NODE_ENV = 'production'
    delete process.env.ONE_AUTH_JWKS_URL
    delete process.env.ONE_AUTH_ISSUER
    delete process.env.ONE_AUTH_AUDIENCE
    const result = await authenticateFabric(new Request('http://localhost'))
    assert.equal(result.ok, false)
    assert.equal(result.status, 503)
    assert.equal(result.error, 'one_auth_not_configured')
  } finally {
    restoreEnvironment(original)
  }
})

test('authenticateFabric requires a well-formed bearer token', async () => {
  const original = { NODE_ENV: process.env.NODE_ENV, FABRIC_REQUIRE_OAUTH: process.env.FABRIC_REQUIRE_OAUTH, ONE_AUTH_JWKS_URL: process.env.ONE_AUTH_JWKS_URL, ONE_AUTH_ISSUER: process.env.ONE_AUTH_ISSUER, ONE_AUTH_AUDIENCE: process.env.ONE_AUTH_AUDIENCE }
  try {
    process.env.NODE_ENV = 'production'
    process.env.ONE_AUTH_JWKS_URL = 'https://auth.example.com/jwks'
    process.env.ONE_AUTH_ISSUER = 'https://auth.example.com'
    process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
    const missing = await authenticateFabric(new Request('http://localhost'))
    assert.equal(missing.ok, false)
    assert.equal(missing.status, 401)
    assert.equal(missing.error, 'one_auth_required')
    const malformed = await authenticateFabric(new Request('http://localhost', { headers: { authorization: 'Basic example' } }))
    assert.equal(malformed.ok, false)
    assert.equal(malformed.status, 401)
  } finally {
    restoreEnvironment(original)
  }
})

const principal = { tenantId: 'tenant-one', workspaceId: 'workspace-one', subjectId: 'user-one', subjectType: 'user', scopes: ['fabric.read'] }

test('requireFabricRead allows the required scope', () => {
  assert.equal(requireFabricRead(principal), null)
})

test('requireFabricRead denies missing scope with metadata', () => {
  const failure = requireFabricRead({ ...principal, scopes: ['other.scope'] })
  assert.equal(failure.ok, false)
  assert.equal(failure.status, 403)
  assert.equal(failure.error, 'insufficient_scope')
  assert.equal(failure.requiredScope, 'fabric.read')
})

test('missingScopes reports only absent permissions', () => {
  assert.deepEqual(missingScopes(principal, ['fabric.read']), [])
  assert.deepEqual(missingScopes(principal, ['fabric.read', 'fabric.admin']), ['fabric.admin'])
})

test('scopeFailure returns a stable authorization failure', () => {
  const failure = scopeFailure('fabric.read')
  assert.equal(failure.ok, false)
  assert.equal(failure.status, 403)
  assert.equal(failure.error, 'insufficient_scope')
  assert.equal(failure.requiredScope, 'fabric.read')
})

test('authenticateFabric rejects malformed or credential-bearing JWKS configuration', async () => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT,
    FABRIC_REQUIRE_OAUTH: process.env.FABRIC_REQUIRE_OAUTH,
    ONE_AUTH_JWKS_URL: process.env.ONE_AUTH_JWKS_URL,
    ONE_AUTH_ISSUER: process.env.ONE_AUTH_ISSUER,
    ONE_AUTH_AUDIENCE: process.env.ONE_AUTH_AUDIENCE,
  }
  process.env.NODE_ENV = 'production'
  process.env.FABRIC_REQUIRE_OAUTH = '1'
  process.env.ONE_AUTH_ISSUER = 'https://auth.example.com'
  process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
  const request = new Request('http://localhost', { headers: { authorization: 'Bearer invalid-example' } })
  try {
    process.env.ONE_AUTH_JWKS_URL = 'not-a-url'
    const malformed = await authenticateFabric(request)
    assert.equal(malformed.ok, false)
    assert.equal(malformed.status, 503)
    assert.equal(malformed.error, 'one_auth_not_configured')

    process.env.ONE_AUTH_JWKS_URL = 'https://user:pass@auth.example.com/jwks'
    const credentialed = await authenticateFabric(request)
    assert.equal(credentialed.ok, false)
    assert.equal(credentialed.status, 503)

    process.env.ONE_AUTH_JWKS_URL = 'http://auth.example.com/jwks'
    const insecure = await authenticateFabric(request)
    assert.equal(insecure.ok, false)
    assert.equal(insecure.status, 503)
  } finally {
    restoreEnvironment(original)
  }
})
