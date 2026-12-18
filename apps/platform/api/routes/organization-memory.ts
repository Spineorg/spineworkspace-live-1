import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { developmentOrganizationProfile } from '../../../../contracts/organization-memory-seed'
import { addOrganizationConnector, getOrganizationMemoryProjection } from '../services/organization-memory'
import { resolveCurrentAuthority, type CurrentMembershipResolver } from '../services/current-authority'
import { workbenchCors } from '../lib/workbench-cors'

const connectorSchema = z.object({
  providerId: z.enum(['salesforce', 'hubspot', 'slack', 'notion', 'google-drive', 'zendesk']),
  name: z.string().trim().min(3).max(120),
  scope: z.enum(['Organization', 'Workspace', 'User']),
})

type ResolvedScope = { tenantId: string; workspaceId: string; principalId: string } | { error: string; status: 401 | 403 | 503 }
export type OrganizationMemoryRouteOptions = { membership?: CurrentMembershipResolver }

async function resolveScope(request: Request, options: OrganizationMemoryRouteOptions, write = false): Promise<ResolvedScope> {
  if (!options.membership && process.env.ORGANIZATION_MEMORY_PREVIEW === '1' && process.env.REPLIT_DEPLOYMENT !== '1' && process.env.NODE_ENV !== 'production') {
    return { tenantId: developmentOrganizationProfile.tenantId, workspaceId: developmentOrganizationProfile.workspaceId, principalId: 'preview-user' }
  }
  const current = await resolveCurrentAuthority(request, options.membership, write ? 'work:write' : 'work:read', write)
  if (!current.ok) return { error: current.code, status: current.status }
  return { tenantId: current.actor.tenantId, workspaceId: current.context.workspaceId!, principalId: current.context.actorId }
}

export function createOrganizationMemoryRoutes(options: OrganizationMemoryRouteOptions = {}) {
const organizationMemoryRoutes = new Hono()

organizationMemoryRoutes.use('*', workbenchCors)

organizationMemoryRoutes.get('/projection', async c => {
  const scope = await resolveScope(c.req.raw, options)
  if ('error' in scope) return c.json({ state: scope.status === 503 ? 'configuration_required' : 'authorization_required', reason: scope.error }, scope.status)
  try {
    const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: scope.principalId })
    return c.json(projection)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'projection_unavailable'
    return c.json({ state: reason === 'organization_profile_not_found' ? 'not_found' : 'configuration_required', reason }, reason === 'organization_profile_not_found' ? 404 : 503)
  }
})

organizationMemoryRoutes.post('/connectors', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await resolveScope(c.req.raw, options, true)
  if ('error' in scope) return c.json({ state: scope.status === 503 ? 'configuration_required' : 'authorization_required', reason: scope.error }, scope.status)
  const parsed = connectorSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ state: 'invalid_params', issues: parsed.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const result = await addOrganizationConnector(scope.tenantId, scope.workspaceId, parsed.data, { principalId: scope.principalId })
    return c.json({ state: 'approval_required', evidence: 'development_sample', ...result }, 201)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'connector_proposal_failed'
    return c.json({ state: reason === 'organization_profile_not_found' ? 'not_found' : 'configuration_required', reason }, reason === 'organization_profile_not_found' ? 404 : 503)
  }
})

return organizationMemoryRoutes
}

export const organizationMemoryRoutes = createOrganizationMemoryRoutes()
