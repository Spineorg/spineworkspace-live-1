import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { KnowledgeAuthority } from '../../../../services/knowledge/src/knowledge-authority'
import { SearchService } from '../../../../services/knowledge/src/search/service'
import { knowledgeReadTools } from '../../../../services/knowledge/src/search/versioned-read'
import type { VersionedKnowledgeStore } from '../../../../services/knowledge/src/sync/contracts'
import { authenticateOneAuth } from '../../../../services/mcp-connector/src/auth'
import { getPublicTool } from '../../../../services/mcp-connector/src/registry'
import { validateToolArguments } from '../../../../services/mcp-connector/src/validation'
import { workbenchCors } from '../lib/workbench-cors'

export type KnowledgeAuthorityResult =
  | { ok: true; authority: KnowledgeAuthority }
  | { ok: false; status: 401 | 403 | 503; code: string }

export type KnowledgeReadOptions = {
  /** Must authenticate the request and resolve current membership on every call. */
  resolveAuthority?: (request: Request) => Promise<KnowledgeAuthorityResult>
  store?: Pick<VersionedKnowledgeStore, 'listLatest'>
}

const readTools = new Set<string>(knowledgeReadTools)
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

export async function unconfiguredKnowledgeAuthority(request: Request): Promise<KnowledgeAuthorityResult> {
  const auth = await authenticateOneAuth(request)
  if (!auth.ok) return { ok: false, status: auth.status, code: auth.error }
  // The MCP development bypass is not a Knowledge membership authority.
  if (!auth.bearer || auth.principal.preview) return { ok: false, status: 401, code: 'one_auth_required' }
  if (!auth.principal.scopes.includes('mcp.read')) return { ok: false, status: 403, code: 'insufficient_scope' }
  // Signed profile claims cannot establish current membership or a database role.
  return { ok: false, status: 503, code: 'knowledge_authority_unconfigured' }
}

export function createKnowledgeReadRoutes(options: KnowledgeReadOptions = {}) {
  const app = new Hono()
  const search = new SearchService({}, null)
  const resolveAuthority = options.resolveAuthority ?? unconfiguredKnowledgeAuthority
  const limit = bodyLimit({ maxSize: 64 * 1024, onError: c => c.json({ error: 'request_too_large' }, 413) })

  for (const path of ['/api/knowledge/read', '/api/v1/spine-network/tools/:name']) {
    app.use(path, workbenchCors)
    app.use(path, limit)
  }

  const read = async (request: Request, tool: unknown, args: unknown, extraKeys: boolean) => {
    if (typeof tool !== 'string' || !readTools.has(tool)) return { status: 404 as const, body: { error: 'knowledge_tool_not_found' } }
    let resolved: KnowledgeAuthorityResult
    try {
      resolved = await resolveAuthority(request)
    } catch {
      return { status: 503 as const, body: { error: 'knowledge_authority_unavailable' } }
    }
    if (!resolved.ok) return { status: resolved.status, body: { error: resolved.code } }
    const contract = getPublicTool(tool)
    if (!contract || extraKeys || !isObject(args)) return { status: 400 as const, body: { error: 'invalid_params' } }
    const violations = validateToolArguments(contract, args)
    if (violations.length) return { status: 400 as const, body: { error: 'invalid_params', violations } }
    if (!options.store) return { status: 503 as const, body: { error: 'knowledge_store_unconfigured' } }
    try {
      return { status: 200 as const, body: await search.readVersioned(tool, args, resolved.authority, options.store) }
    } catch (error) {
      if (error instanceof Error && error.message === 'knowledge_authority_required') return { status: 403 as const, body: { error: 'knowledge_authority_required' } }
      return { status: 503 as const, body: { error: 'knowledge_read_unavailable' } }
    }
  }

  app.post('/api/knowledge/read', async c => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return c.json({ error: 'invalid_params' }, 400)
    const result = await read(c.req.raw, body.tool, body.arguments, Object.keys(body).some(key => !['tool', 'arguments'].includes(key)))
    return c.json(result.body, result.status)
  })

  app.post('/api/v1/spine-network/tools/:name', async c => {
    const body: unknown = await c.req.json().catch(() => null)
    const result = await read(c.req.raw, c.req.param('name'), isObject(body) ? body.arguments : undefined, !isObject(body) || Object.keys(body).some(key => key !== 'arguments'))
    return c.json(result.body, result.status)
  })

  return app
}

export const knowledgeReadRoutes = createKnowledgeReadRoutes()
