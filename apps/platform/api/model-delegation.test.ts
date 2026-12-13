import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { resetModelDelegationPreview } from '../../../packages/database/src/model-delegation'
import { delegateModelTask, getModelDelegation, getModelDelegationCatalog, listModelDelegations } from './services/model-delegation'

const original = { ...process.env }
const servers = new Set<Server>()
const environmentKeys = ['ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'MODEL_DELEGATION_PERSISTENCE', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GOOGLE_API_KEY', 'GOOGLE_BASE_URL', 'XAI_API_KEY', 'XAI_BASE_URL']

afterEach(async () => {
  for (const key of environmentKeys) {
    const value = original[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetModelDelegationPreview()
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()))
  servers.clear()
})

async function evidenceServer() {
  const keyPair = await generateKeyPair('RS256')
  const publicJwk = await exportJWK(keyPair.publicKey)
  let providerCalls = 0
  const server = createServer((request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ keys: [publicJwk] }))
      return
    }
    if (request.url === '/chat/completions' && request.method === 'POST') {
      providerCalls += 1
      let body = ''
      request.on('data', chunk => { body += chunk })
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ choices: [{ message: { content: 'Grounded test response' } }], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }))
      })
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  servers.add(server)
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('address_missing')
  const base = `http://127.0.0.1:${address.port}`
  const token = await new SignJWT({ runtime_profile: 'development', tenant_id: 'tenant-test', workspace_id: 'workspace-test', binding_subject_id: 'tenant-test', binding_subject_type: 'organization', profile_verified: true })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setSubject('subject-1')
    .setIssuer(base)
    .setAudience('spine-runtime')
    .setExpirationTime('5m')
    .sign(keyPair.privateKey)
  return { base, token, providerCalls: () => providerCalls }
}

function configureAuth(base: string) {
  process.env.ONE_AUTH_JWKS_URL = `${base}/jwks`
  process.env.ONE_AUTH_ISSUER = base
  process.env.ONE_AUTH_AUDIENCE = 'spine-runtime'
  process.env.MODEL_DELEGATION_PERSISTENCE = 'memory'
}

describe('models.dev catalog and delegation', () => {
  it('requires both credential and endpoint before declaring a route runnable', () => {
    for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GOOGLE_API_KEY', 'GOOGLE_BASE_URL', 'XAI_API_KEY', 'XAI_BASE_URL']) delete process.env[key]
    process.env.ANTHROPIC_API_KEY = 'test-key'
    let catalog = getModelDelegationCatalog('development')
    expect(catalog.route.state).toBe('not_configured')
    expect(catalog.providers.find(provider => provider.provider === 'anthropic')?.state).toBe('endpoint_not_configured')

    process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9999'
    catalog = getModelDelegationCatalog('development')
    expect(catalog.route.state).toBe('declared_route')
    expect(catalog.route.selectedModel).toBe('claude-3.7-sonnet')
  })

  it('requires an authorized principal before creating a run', async () => {
    delete process.env.ONE_AUTH_JWKS_URL
    const result = await delegateModelTask(new Request('https://platform.test/api'), { agentId: 'evidence-review', prompt: 'Review this evidence' })
    expect(result.state).toBe('authentication_required')
    expect(result.delegation).toBeUndefined()
  })

  it('persists an unavailable run when no live provider route is configured', async () => {
    const { base, token } = await evidenceServer()
    configureAuth(base)
    for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GOOGLE_API_KEY', 'GOOGLE_BASE_URL', 'XAI_API_KEY', 'XAI_BASE_URL']) delete process.env[key]
    const request = new Request('https://platform.test/api', { headers: { authorization: `Bearer ${token}` } })
    const result = await delegateModelTask(request, { agentId: 'evidence-review', prompt: 'Review this evidence', contextRevision: 3 })
    expect(result.state).toBe('unavailable')
    expect(result.delegation?.simulated).toBe(false)
    expect(result.delegation?.contextRevision).toBe(3)
    expect(result.delegation?.output).toBeNull()
    const readback = await getModelDelegation(request, result.delegation!.id)
    expect(readback?.id).toBe(result.delegation!.id)
    expect((await listModelDelegations(request)).map(item => item.id)).toContain(result.delegation!.id)
  })

  it('delegates through a real OpenAI-compatible endpoint and persists the response', async () => {
    const { base, token, providerCalls } = await evidenceServer()
    configureAuth(base)
    process.env.OPENAI_API_KEY = 'test-only-key'
    process.env.OPENAI_BASE_URL = base
    for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GOOGLE_API_KEY', 'GOOGLE_BASE_URL', 'XAI_API_KEY', 'XAI_BASE_URL']) delete process.env[key]
    const request = new Request('https://platform.test/api', { headers: { authorization: `Bearer ${token}` } })
    const result = await delegateModelTask(request, { agentId: 'evidence-review', prompt: 'Review this evidence', preferredModel: 'gpt-5.2', contextRevision: 7 })
    expect(result.state).toBe('completed')
    expect(providerCalls()).toBe(1)
    expect(result.delegation?.output).toBe('Grounded test response')
    expect(result.delegation?.model).toBe('gpt-5.2')
    expect(result.delegation?.provider).toBe('openai')
    expect(result.delegation?.simulated).toBe(false)
    expect(JSON.stringify(result)).not.toContain('test-only-key')
    const readback = await getModelDelegation(request, result.delegation!.id)
    expect(readback?.output).toBe('Grounded test response')
    expect(readback?.contextRevision).toBe(7)
  })
})
