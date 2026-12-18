import { createServer, type Server } from 'node:http'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'

export type OneAuthFixture = Awaited<ReturnType<typeof startOneAuthFixture>>

/**
 * Loopback JWKS issuer for isolated tests. It signs synthetic One Auth tokens
 * so the real verification path runs; it is not Clerk and proves no live
 * identity, session or membership.
 */
export async function startOneAuthFixture(audience = 'spine-current-membership-fixture') {
  const keyPair = await generateKeyPair('RS256')
  const publicJwk = await exportJWK(keyPair.publicKey)
  const server: Server = createServer((request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [publicJwk] }))
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('one_auth_fixture_unavailable')
  const issuer = `http://127.0.0.1:${address.port}`
  const environment = { ONE_AUTH_JWKS_URL: `${issuer}/jwks`, ONE_AUTH_ISSUER: issuer, ONE_AUTH_AUDIENCE: audience }
  return {
    environment,
    /** Applies the loopback issuer to process.env and returns a restore function. */
    configure() {
      const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
      Object.assign(process.env, environment)
      return () => {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }
      }
    },
    async token(input: { principalId: string; tenantId: string; workspaceId: string; claims?: Record<string, unknown> }) {
      return new SignJWT({ runtime_profile: 'development', profile_verified: true, tenant_id: input.tenantId, workspace_id: input.workspaceId, ...input.claims })
        .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setSubject(input.principalId)
        .setIssuer(issuer).setAudience(audience).setExpirationTime('5m').sign(keyPair.privateKey)
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
