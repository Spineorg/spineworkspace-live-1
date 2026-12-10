import test from 'node:test'
import assert from 'node:assert/strict'
import { environmentFromSecrets } from '../dist/index.js'

test('runtime environment binds only required infrastructure secrets and aliases', () => {
  const environment = environmentFromSecrets([
    { secretKey: 'DATABASE_URL', secretValue: 'mysql://example' },
    { secretKey: 'JWKS_URL', secretValue: 'https://example/jwks' },
    { secretKey: 'OAUTH_RESOURCE', secretValue: 'spine-runtime' },
    { secretKey: 'CLERK_ISSUER', secretValue: 'https://example/issuer' },
    { secretKey: 'COMPOSIO_API_KEY', secretValue: 'composio-example' },
    { secretKey: 'DO_TOKEN', secretValue: 'do-example' },
    { secretKey: 'UNRELATED_SECRET', secretValue: 'do-not-bind' },
  ])
  assert.equal(environment.DATABASE_URL, 'mysql://example')
  assert.equal(environment.ONE_AUTH_JWKS_URL, 'https://example/jwks')
  assert.equal(environment.ONE_AUTH_ISSUER, 'https://example/issuer')
  assert.equal(environment.ONE_AUTH_AUDIENCE, 'spine-runtime')
  assert.equal(environment.DIGITALOCEAN_TOKEN, 'do-example')
  assert.equal(environment.COMPOSIO_API_KEY, 'composio-example')
  assert.equal(environment.UNRELATED_SECRET, undefined)
})

test('missing secrets remain unconfigured rather than fabricated', () => {
  const environment = environmentFromSecrets([])
  assert.deepEqual(environment, {})
})
