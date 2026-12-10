import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono, type Context } from 'hono'
import { serve } from '@hono/node-server'
import { authenticateOneAuth, oauthRequired, oneAuthConfigured, type AuthFailure, type McpAuthenticator } from './auth'
import { InvocationReceiptStore } from './receipts'
import { McpProtocol, SUPPORTED_PROTOCOL_VERSIONS } from './server'
import { publicTools } from './registry'

export type CreateMcpAppOptions = {
  authenticator?: McpAuthenticator
  receipts?: InvocationReceiptStore
  fetchImpl?: typeof fetch
  now?: () => Date
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
})

function correlationIdFor(request: Request) {
  const supplied = request.headers.get('x-correlation-id') ?? ''
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(supplied) ? supplied : `mcp_${randomUUID()}`
}

function gatewayConfiguration() {
  const value = process.env.SPINE_GATEWAY_URL?.trim()
  if (!value) return { configured: false, valid: false }
  try {
    const url = new URL(value)
    const valid = !url.username && !url.password && !url.search && !url.hash && (process.env.NODE_ENV !== 'production' || url.protocol === 'https:')
    return { configured: true, valid: Boolean(valid) }
  } catch {
    return { configured: true, valid: false }
  }
}

function runtimeState() {
  const authRequired = oauthRequired()
  const gateway = gatewayConfiguration()
  const samplesEnabled = process.env.NODE_ENV !== 'production' && process.env.MCP_SAMPLE_DATA === '1'
  const authReady = authRequired ? oneAuthConfigured() : process.env.NODE_ENV !== 'production'
  const dataPlaneReady = gateway.valid || samplesEnabled
  return {
    ready: authReady && dataPlaneReady,
    authentication: authRequired ? (oneAuthConfigured() ? 'configured' : 'configuration_required') : 'development_bypass',
    gateway: gateway.valid ? 'configured_not_observed' : gateway.configured ? 'configuration_invalid' : 'not_configured',
    sampleData: samplesEnabled ? 'enabled_development_only' : 'disabled',
    externalObservations: 'not_observed',
  }
}

function allowedOrigin(origin: string) {
  const configured = (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  if (configured.includes(origin)) return origin
  if (configured.includes('*') && process.env.NODE_ENV !== 'production') return '*'
  return null
}

function authFailure(failure: AuthFailure, request: Request) {
  const metadata = `${new URL(request.url).origin}/.well-known/oauth-protected-resource`
  const headers: Record<string, string> = {}
  if (failure.status === 401) headers['www-authenticate'] = `Bearer realm="Spine Network", error="invalid_token", resource_metadata="${metadata}"`
  if (failure.status === 403) headers['www-authenticate'] = `Bearer error="insufficient_scope"${failure.requiredScope ? `, scope="${failure.requiredScope}"` : ''}, resource_metadata="${metadata}"`
  return json({ error: failure.error, error_description: failure.message, ...(failure.requiredScope ? { required_scope: failure.requiredScope } : {}) }, failure.status, headers)
}

export function createMcpApp(options: CreateMcpAppOptions = {}) {
  const app = new Hono()
  const receipts = options.receipts ?? new InvocationReceiptStore()
  const protocol = new McpProtocol({ receipts, fetchImpl: options.fetchImpl, now: options.now })
  const authenticator = options.authenticator ?? authenticateOneAuth

  const cors = async (c: Context, next: () => Promise<void>) => {
    const origin = c.req.header('origin')
    if (!origin) {
      await next()
      return
    }
    const allowed = allowedOrigin(origin)
    if (!allowed) return json({ error: 'origin_forbidden', error_description: 'This browser origin is not allowlisted for Spine Network MCP.' }, 403)
    await next()
    c.header('access-control-allow-origin', allowed)
    c.header('vary', 'Origin')
    c.header('access-control-allow-headers', 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id, X-Correlation-ID')
    c.header('access-control-allow-methods', 'POST, OPTIONS')
    c.header('access-control-expose-headers', 'MCP-Protocol-Version, X-Correlation-ID')
  }
  app.use('/mcp', cors)
  app.use('/', cors)
  app.options('/mcp', c => c.body(null, 204))
  app.options('/', c => c.body(null, 204))

  const health = () => json({
    service: 'mcp-connector',
    status: 'ok',
    observed: true,
    observation: 'process_request_observed',
    version: '2026-12-11.v1',
    publicTools: publicTools.length,
    dependencies: runtimeState().externalObservations,
  })
  const readiness = () => {
    const state = runtimeState()
    return json({ service: 'mcp-connector', status: state.ready ? 'ready' : 'not_ready', evidence: 'configuration_check_only', ...state }, state.ready ? 200 : 503)
  }
  app.get('/health', health)
  app.get('/mcp/health', health)
  app.get('/health/ready', readiness)
  app.get('/mcp/health/ready', readiness)

  const metadata = (c: Context) => {
    const origin = new URL(c.req.url).origin
    return json({
      resource: `${origin}/mcp`,
      authorization_servers: [process.env.ONE_AUTH_ISSUER || 'https://auth.spineworkspace.com'],
      scopes_supported: ['mcp.read', 'mcp.propose', 'mcp.approve'],
      bearer_methods_supported: ['header'],
      resource_tools: publicTools.length,
    })
  }
  app.get('/.well-known/oauth-protected-resource', metadata)
  app.get('/.well-known/oauth-protected-resource/mcp', metadata)
  app.get('/api/v1/service/info', () => json({
    name: 'mcp-connector',
    version: '2026-12-11.v1',
    owner: 'Capability Fabric',
    contract: 'spine-network-mcp.v1',
    transport: 'streamable-http-json',
    path: '/mcp',
    publicContract: 'iw-spine-network@1.1.0',
    publicToolCount: publicTools.length,
    internalToolsExposed: false,
    observation: 'declaration_only',
  }))

  const handlePost = async (c: Context) => {
    const correlationId = correlationIdFor(c.req.raw)
    const authenticated = await authenticator(c.req.raw)
    if (!authenticated.ok) return authFailure(authenticated, c.req.raw)
    const protocolHeader = c.req.header('mcp-protocol-version')
    if (protocolHeader && !SUPPORTED_PROTOCOL_VERSIONS.includes(protocolHeader as typeof SUPPORTED_PROTOCOL_VERSIONS[number])) {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Unsupported MCP protocol version' } }, 400, { 'x-correlation-id': correlationId })
    }
    const contentLength = Number(c.req.header('content-length') || 0)
    if (contentLength > 131_072) return json({ error: 'request_too_large' }, 413, { 'x-correlation-id': correlationId })
    const text = await c.req.text()
    if (text.length > 131_072) return json({ error: 'request_too_large' }, 413, { 'x-correlation-id': correlationId })
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, { 'x-correlation-id': correlationId })
    }
    const result = await protocol.handle(message, authenticated, correlationId)
    if (result.status === 202) return c.body(null, 202, { 'x-correlation-id': correlationId })
    return json(result.body ?? {}, result.status, { 'x-correlation-id': correlationId, 'mcp-protocol-version': SUPPORTED_PROTOCOL_VERSIONS[0] })
  }
  app.post('/mcp', handlePost)
  app.post('/', handlePost)
  app.get('/mcp', () => json({ error: 'method_not_allowed', message: 'Use JSON-RPC POST; this stateless deployment does not open an SSE stream.' }, 405, { allow: 'POST, OPTIONS' }))
  app.delete('/mcp', () => json({ error: 'method_not_allowed', message: 'The transport is stateless; no server session exists to delete.' }, 405, { allow: 'POST, OPTIONS' }))
  app.notFound(c => json({ error: 'not_found' }, 404))
  app.onError(() => json({ error: 'internal_error', error_description: 'The request failed without dispatching an action.' }, 500))
  return app
}

const app = createMcpApp()
const entry = process.argv[1] ? resolve(process.argv[1]) : null
if (entry && fileURLToPath(import.meta.url) === entry) {
  const port = Number(process.env.PORT || 4107)
  serve({ fetch: app.fetch, port }, () => console.log(`Spine Network MCP listening on http://localhost:${port}/mcp`))
}

export default app
