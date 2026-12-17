import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { mappingCatalog, mappingPreview, mappingPreviewSchema, resolveKpiMappingAuthority } from '../services/mapping-studio'
import type { CurrentMembershipResolver } from '../services/current-authority'
import { scopeFor } from './governed-execution'
import { workbenchCors } from '../lib/workbench-cors'

export function createMappingStudioRoutes(membership?: CurrentMembershipResolver) {
  const routes = new Hono()
  const scopeOptions = membership ? { membership } : undefined
  routes.use('*', workbenchCors)

  routes.get('/catalog', async c => {
    const scope = await scopeFor(c.req.raw, scopeOptions)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.status ?? (scope.error === 'one_auth_not_configured' ? 503 : 401))
    const authority = await resolveKpiMappingAuthority(c.req.raw, membership)
    c.header('Cache-Control', 'private, no-store')
    return c.json({ ...mappingCatalog(), canMapKpis: authority.ok, scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId } })
  })

  routes.post('/preview', bodyLimit({ maxSize: 256 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, scopeOptions)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.status ?? (scope.error === 'one_auth_not_configured' ? 503 : 401))
    const input = mappingPreviewSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
    if (input.data.kpiId !== undefined) {
      const authority = await resolveKpiMappingAuthority(c.req.raw, membership)
      if (!authority.ok) return c.json({ state: 'authorization_required', reason: authority.code }, authority.status)
      const { tenantId, workspaceId } = authority.context
      return c.json({ ...mappingPreview(input.data), scope: { tenantId, workspaceId }, canonicalWrite: 'not_performed' })
    }
    return c.json({ ...mappingPreview(input.data), scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId }, canonicalWrite: 'not_performed' })
  })
  return routes
}

export const mappingStudioRoutes = createMappingStudioRoutes()
