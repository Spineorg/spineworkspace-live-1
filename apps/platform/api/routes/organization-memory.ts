import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { developmentOrganizationProfile } from '../../../../contracts/organization-memory-seed'
import { addOrganizationConnector, getOrganizationMemoryProjection } from '../services/organization-memory'
import { resolveOneAuthPrincipal } from '../services/one-auth'

const connectorSchema = z.object({
  providerId: z.enum(['salesforce', 'hubspot', 'slack', 'notion', 'google-drive', 'zendesk']),
  name: z.string().trim().min(3).max(120),
  scope: z.enum(['Organization', 'Workspace', 'User']),
})

type ResolvedScope = { tenantId: string; workspaceId: string } | { error: string }

async function resolveScope(request: Request): Promise<ResolvedScope> {
  if (process.env.ORGANIZATION_MEMORY_PREVIEW === '1' && process.env.REPLIT_DEPLOYMENT !== '1') {
    return { tenantId: developmentOrganizationProfile.tenantId, workspaceId: developmentOrganizationProfile.workspaceId }
  }
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal) return { error: reason ?? 'one_auth_required' }
  if (!principal.tenantId || !principal.workspaceId) return { error: 'runtime_scope_required' }
  return { tenantId: principal.tenantId, workspaceId: principal.workspaceId }
}

export const organizationMemoryRoutes = new Hono()

organizationMemoryRoutes.use('*', async (c, next) => {
  const origin = c.req.header('origin')
  const configured = (process.env.WORKBENCH_ORIGINS || 'http://localhost:3001,http://localhost:5173,http://127.0.0.1:3001,http://127.0.0.1:5173').split(',').map(value => value.trim()).filter(Boolean)
  if (origin && origin !== new URL(c.req.url).origin && !configured.includes(origin)) return c.json({ error: 'origin_forbidden' }, 403)
  if (origin) {
    c.header('access-control-allow-origin', origin)
    c.header('access-control-allow-headers', 'Authorization, Content-Type, X-Correlation-ID')
    c.header('access-control-allow-methods', 'GET, POST, OPTIONS')
    c.header('vary', 'Origin')
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  await next()
})

organizationMemoryRoutes.get('/projection', async c => {
  const scope = await resolveScope(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId)
    return c.json(projection)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'projection_unavailable'
    return c.json({ state: reason === 'organization_profile_not_found' ? 'not_found' : 'configuration_required', reason }, reason === 'organization_profile_not_found' ? 404 : 503)
  }
})

organizationMemoryRoutes.post('/connectors', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await resolveScope(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const parsed = connectorSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ state: 'invalid_params', issues: parsed.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const result = await addOrganizationConnector(scope.tenantId, scope.workspaceId, parsed.data)
    return c.json({ state: 'approval_required', evidence: 'development_sample', ...result }, 201)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'connector_proposal_failed'
    return c.json({ state: reason === 'organization_profile_not_found' ? 'not_found' : 'configuration_required', reason }, reason === 'organization_profile_not_found' ? 404 : 503)
  }
})
