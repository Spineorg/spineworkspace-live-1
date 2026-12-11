import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { mappingCatalog, mappingPreview } from '../services/mapping-studio'
import { scopeFor } from './governed-execution'
import { workbenchCors } from '../lib/workbench-cors'

const mappingSchema = z.object({
  mappings: z.array(z.object({
    entityId: z.string().trim().min(1).max(80),
    category: z.string().trim().max(80).optional(),
    resourceType: z.string().trim().max(80).optional(),
    providerId: z.string().trim().max(80).optional(),
    bindingVersion: z.string().trim().max(80).optional(),
    mappings: z.array(z.object({
      sourceField: z.string().trim().min(1).max(240),
      targetField: z.string().trim().min(1).max(240),
      transform: z.enum(['identity', 'trim', 'lowercase', 'to_decimal', 'to_timestamp', 'coalesce']).optional(),
      reviewRequired: z.boolean().optional(),
      reason: z.string().max(500).optional(),
    })).max(200),
  })).max(20),
  kpiId: z.string().trim().min(1).max(80),
  kpiValues: z.record(z.string(), z.number().nullable()),
})

export const mappingStudioRoutes = new Hono()
mappingStudioRoutes.use('*', workbenchCors)

mappingStudioRoutes.get('/catalog', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  return c.json({ ...mappingCatalog(), scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId } })
})

mappingStudioRoutes.post('/preview', bodyLimit({ maxSize: 256 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = mappingSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  return c.json({ ...mappingPreview(input.data), scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId }, canonicalWrite: 'not_performed' })
})
