import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createMcpApp } from '../src/index'

let server: Server
let issuer: string
let privateKey: CryptoKey
let publicJwk: Record<string, unknown>

test.before(async () => {
  const pair = await generateKeyPair('ES256')
  privateKey = pair.privateKey
  publicJwk = await exportJWK(pair.publicKey)
  server = createServer((request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ keys: [{ ...publicJwk, kid: 'mcp-test', alg: 'ES256', use: 'sig' }] }))
      return
    }
    response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('JWKS test server did not bind')
  issuer = `http://127.0.0.1:${address.port}`
  process.env.NODE_ENV = 'test'
  process.env.MCP_REQUIRE_OAUTH = '1'
  process.env.ONE_AUTH_JWKS_URL = `${issuer}/jwks`
  process.env.ONE_AUTH_ISSUER = issuer
  process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
  process.env.MCP_SAMPLE_DATA = '1'
  delete process.env.SPINE_GATEWAY_URL
})

test.after(async () => {
  server.close()
  await once(server, 'close')
})

async function token(claims: Record<string, unknown> = {}) {
  return new SignJWT({
    runtime_profile: 'external',
    profile_verified: true,
    tenant_id: 'tenant_a',
    workspace_id: 'workspace_a',
    binding_subject_type: 'user',
    scope: 'mcp.read mcp.propose mcp.approve',
    ...claims,
  })
    .setProtectedHeader({ alg: 'ES256', kid: 'mcp-test' })
    .setSubject('user_a')
    .setIssuer(issuer)
    .setAudience('spine-runtime')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)
}

async function post(app: ReturnType<typeof createMcpApp>, bearer: string, method = 'tools/list') {
  return app.request('/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: method === 'tools/list' ? {} : { name: 'prepare_action', arguments: { capability_id: 'connector.binding.suspend', intent: 'test' } } }),
  })
}

test('One Auth verifies JWKS, issuer, audience, membership and tool scopes', async () => {
  const app = createMcpApp()
  const valid = await post(app, await token())
  assert.equal(valid.status, 200)
  const body = await valid.json() as { result: { tools: unknown[] } }
  assert.equal(body.result.tools.length, 29)

  const readOnly = await post(app, await token({ scope: 'mcp.read' }), 'tools/call')
  assert.equal(readOnly.status, 403)
  assert.equal((await readOnly.json() as { required_scope: string }).required_scope, 'mcp.propose')
})

test('unverified membership is forbidden and an invalid signature is unauthorized', async () => {
  const app = createMcpApp()
  const unverified = await post(app, await token({ profile_verified: false }))
  assert.equal(unverified.status, 403)
  assert.equal((await unverified.json() as { error: string }).error, 'profile_membership_unverified')

  const preview = await post(app, await token({ preview: true }))
  assert.equal(preview.status, 403)
  assert.equal((await preview.json() as { error: string }).error, 'runtime_scope_required')

  const other = await generateKeyPair('ES256')
  const forged = await new SignJWT({ runtime_profile: 'external', profile_verified: true, tenant_id: 'tenant_a', workspace_id: 'workspace_a', scope: 'mcp.read' })
    .setProtectedHeader({ alg: 'ES256', kid: 'mcp-test' })
    .setSubject('user_a')
    .setIssuer(issuer)
    .setAudience('spine-runtime')
    .setExpirationTime('5m')
    .sign(other.privateKey)
  const invalid = await post(app, forged)
  assert.equal(invalid.status, 401)
  assert.match(invalid.headers.get('www-authenticate') ?? '', /invalid_token/)
})
