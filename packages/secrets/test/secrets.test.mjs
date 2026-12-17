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


test('Fabric database and object-storage bindings resolve without exposing values', () => {
  const environment = environmentFromSecrets([
    { secretKey: 'SPINE_FABRIC_DATABASE_URL', secretValue: 'mysql://fabric-example' },
    { secretKey: 'SPINE_FABRIC_OBJECT_PROVIDER', secretValue: 'r2' },
    { secretKey: 'SPINE_FABRIC_OBJECT_REGION', secretValue: 'auto' },
    { secretKey: 'SPINE_FABRIC_OBJECT_BUCKET', secretValue: 'fabric-example' },
    { secretKey: 'SPINE_FABRIC_OBJECT_ENDPOINT', secretValue: 'https://objects.example' },
    { secretKey: 'SPINE_FABRIC_OBJECT_ACCESS_KEY_ID', secretValue: 'example-access' },
    { secretKey: 'SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY', secretValue: 'example-secret' },
  ])
  assert.equal(environment.SPINE_FABRIC_DATABASE_URL, 'mysql://fabric-example')
  assert.equal(environment.SPINE_FABRIC_OBJECT_PROVIDER, 'r2')
  assert.equal(environment.SPINE_FABRIC_OBJECT_BUCKET, 'fabric-example')
  assert.equal(environment.SPINE_FABRIC_OBJECT_ACCESS_KEY_ID, 'example-access')
  assert.equal(environment.SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY, 'example-secret')
})

import { checkSecretRefs, resolveSecretRefs } from '../dist/index.js'

const access = { token: 'test-only-token', projectId: 'project-1', environment: 'dev' }

function infisical(handler) {
  const calls = []
  const fetchImpl = async (input, init) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    const { status = 200, body = {} } = handler(url)
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl, calls }
}

test('secret checks without a token or project send nothing and check nothing', async () => {
  const { fetchImpl, calls } = infisical(() => ({}))
  const result = await checkSecretRefs({ token: null, projectId: 'project-1', environment: 'dev' }, ['CLOUDFLARE_API_TOKEN'], fetchImpl)
  assert.equal(result.connection, 'not_configured')
  assert.deepEqual(result.refs, [{ name: 'CLOUDFLARE_API_TOKEN', state: 'not_checked' }])
  assert.equal(calls.length, 0)
})

test('secret checks read each declared name with its value hidden, and return no values', async () => {
  const { fetchImpl, calls } = infisical((url) => url.pathname.endsWith('/OPENAI_API_KEY')
    ? { status: 404, body: { message: 'Secret not found' } }
    : { body: { secret: { secretKey: 'CLOUDFLARE_API_TOKEN', secretValue: 'must-not-surface' } } })
  const result = await checkSecretRefs(access, ['CLOUDFLARE_API_TOKEN', 'OPENAI_API_KEY'], fetchImpl)
  assert.equal(result.connection, 'verified')
  assert.deepEqual(result.refs, [{ name: 'CLOUDFLARE_API_TOKEN', state: 'present' }, { name: 'OPENAI_API_KEY', state: 'missing' }])
  assert.equal(calls[0].url.pathname, '/api/v4/secrets/CLOUDFLARE_API_TOKEN')
  assert.equal(calls[0].url.searchParams.get('viewSecretValue'), 'false')
  assert.equal(calls[0].url.searchParams.get('projectId'), 'project-1')
  assert.equal(calls[0].url.searchParams.get('environment'), 'dev')
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-only-token')
  assert.ok(!JSON.stringify(result).includes('must-not-surface'))
})

test('a rejected token is reported as authentication_failed, and a forbidden secret as denied', async () => {
  const rejected = await checkSecretRefs(access, ['CLOUDFLARE_API_TOKEN'], infisical(() => ({ status: 401, body: {} })).fetchImpl)
  assert.equal(rejected.connection, 'authentication_failed')
  const forbidden = await checkSecretRefs(access, ['CLOUDFLARE_API_TOKEN'], infisical(() => ({ status: 403, body: {} })).fetchImpl)
  assert.equal(forbidden.connection, 'unavailable')
  assert.deepEqual(forbidden.refs, [{ name: 'CLOUDFLARE_API_TOKEN', state: 'denied' }])
})

test('resolving refuses undeclared names before any request and resolves declared ones', async () => {
  const { fetchImpl, calls } = infisical((url) => url.pathname.endsWith('/XAI_API_KEY')
    ? { status: 404, body: {} }
    : { body: { secret: { secretKey: 'OPENAI_API_KEY', secretValue: 'value-1' } } })
  const declared = new Set(['OPENAI_API_KEY', 'XAI_API_KEY'])
  const result = await resolveSecretRefs(access, ['OPENAI_API_KEY', 'XAI_API_KEY', 'DATABASE_URL'], declared, fetchImpl)
  assert.deepEqual(result.refused, ['DATABASE_URL'])
  assert.deepEqual(result.resolved, ['OPENAI_API_KEY'])
  assert.deepEqual(result.missing, ['XAI_API_KEY'])
  assert.equal(result.values.OPENAI_API_KEY, 'value-1')
  assert.ok(calls.every(call => !call.url.pathname.endsWith('/DATABASE_URL')))
  assert.ok(calls.every(call => call.url.searchParams.get('viewSecretValue') === 'true'))
})

test('a Secrets Store binding can supply the Infisical token', async () => {
  const { fetchImpl, calls } = infisical(() => ({ body: { secret: { secretKey: 'CLOUDFLARE_API_TOKEN' } } }))
  const result = await checkSecretRefs({ ...access, token: { get: async () => 'store-token' } }, ['CLOUDFLARE_API_TOKEN'], fetchImpl)
  assert.equal(result.connection, 'verified')
  assert.equal(calls[0].init.headers.authorization, 'Bearer store-token')
})

import { universalAuthToken } from '../dist/index.js'

test('Universal Auth logs in once and reuses the access token until shortly before it expires', async () => {
  let logins = 0
  const fetchImpl = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/api/v1/auth/universal-auth/login') {
      logins += 1
      assert.deepEqual(JSON.parse(init.body), { clientId: 'client-1', clientSecret: 'secret-1' })
      return new Response(JSON.stringify({ accessToken: `access-${logins}`, expiresIn: 7200 }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }
  const source = universalAuthToken({ clientId: 'client-1', clientSecret: { get: async () => 'secret-1' } }, fetchImpl)
  assert.equal(await source.get(), 'access-1')
  assert.equal(await source.get(), 'access-1')
  assert.equal(logins, 1)
})

test('a rejected Universal Auth login reports authentication_failed and no value', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ message: 'Invalid credentials' }), { status: 401 })
  const result = await checkSecretRefs({ ...access, token: universalAuthToken({ clientId: 'client-1', clientSecret: 'wrong-secret' }, fetchImpl) }, ['CLOUDFLARE_API_TOKEN'], fetchImpl)
  assert.equal(result.connection, 'authentication_failed')
  assert.ok(!JSON.stringify(result).includes('wrong-secret'))
})

test('a token source that fails is reported, not thrown', async () => {
  const broken = { get: async () => { throw new Error('secrets store unavailable') } }
  const checked = await checkSecretRefs({ ...access, token: broken }, ['CLOUDFLARE_API_TOKEN'], async () => new Response('{}'))
  assert.equal(checked.connection, 'unavailable')
  assert.deepEqual(checked.refs, [{ name: 'CLOUDFLARE_API_TOKEN', state: 'unreadable' }])
  const resolved = await resolveSecretRefs({ ...access, token: broken }, ['OPENAI_API_KEY'], new Set(['OPENAI_API_KEY']), async () => new Response('{}'))
  assert.deepEqual(resolved.unreadable, ['OPENAI_API_KEY'])
  assert.deepEqual(resolved.missing, [])
})

test('resolving tells a secret Infisical says is missing from one it could not read', async () => {
  const fetchImpl = async (input) => new URL(String(input)).pathname.endsWith('/XAI_API_KEY') ? new Response('{}', { status: 404 }) : new Response('{}', { status: 500 })
  const result = await resolveSecretRefs(access, ['XAI_API_KEY', 'OPENAI_API_KEY'], new Set(['XAI_API_KEY', 'OPENAI_API_KEY']), fetchImpl)
  assert.deepEqual(result.missing, ['XAI_API_KEY'])
  assert.deepEqual(result.unreadable, ['OPENAI_API_KEY'])
})
