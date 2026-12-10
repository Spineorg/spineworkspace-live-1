import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { assignTwinObjective, getTwinContext, ingestHostRecord, storeUserContext } from '../services/ingestion'
import { scopeFor } from './governed-execution'

const syncSchema = z.object({ bindingId: z.string().min(1).max(96), accountId: z.string().max(160).optional() })
const storeSchema = z.object({ title: z.string().trim().min(3).max(160), body: z.string().trim().min(3).max(5000) })
const objectiveSchema = z.object({ objective: z.string().trim().min(3).max(500) })

function failure(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : 'ingestion_failed'
  const status = reason === 'binding_not_found' ? 404 : reason === 'binding_not_authorized' ? 403 : reason === 'context_fields_required' || reason === 'objective_required' ? 400 : 503
  return c.json({ state: 'failed', reason }, status)
}

export const ingestionRoutes = new Hono()

ingestionRoutes.use('*', async (c, next) => {
  const origin = c.req.header('origin')
  const allowed = (process.env.WORKBENCH_ORIGINS || 'http://localhost:3001,http://localhost:5173,http://127.0.0.1:3001,http://127.0.0.1:5173').split(',').map(value => value.trim())
  if (origin && origin !== new URL(c.req.url).origin && !allowed.includes(origin)) return c.json({ error: 'origin_forbidden' }, 403)
  if (origin) {
    c.header('access-control-allow-origin', origin)
    c.header('access-control-allow-headers', 'Authorization, Content-Type, X-Correlation-ID')
    c.header('access-control-allow-methods', 'GET, POST, OPTIONS')
    c.header('vary', 'Origin')
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  await next()
})

ingestionRoutes.post('/sync', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = syncSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    return c.json(await ingestHostRecord(input.data, c.req.raw))
  } catch (error) { return failure(c, error) }
})

ingestionRoutes.post('/store', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = storeSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const projection = await storeUserContext({ ...input.data, actor: scope.actor })
    return c.json({ state: 'pending_governed_review', projection }, 201)
  } catch (error) { return failure(c, error) }
})

ingestionRoutes.get('/context', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    return c.json(await getTwinContext())
  } catch (error) { return failure(c, error) }
})

ingestionRoutes.post('/assign', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = objectiveSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    return c.json(await assignTwinObjective(input.data.objective, scope.actor), 201)
  } catch (error) { return failure(c, error) }
})
