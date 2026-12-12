import { listWorkbenchSources } from '../services/workbench-source'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { assignTwinObjective, getTwinContext, ingestHostRecord, storeUserContext } from '../services/ingestion'
import { ingestKimiHostObservation } from '../services/kimi-observation'
import { scopeFor } from './governed-execution'
import type { ExecutionAuthorityOptions } from '../services/execution-authority'
import { workbenchCors } from '../lib/workbench-cors'

const bindingId = z.string().trim().min(1).max(96)
const syncSchema = z.object({ bindingId, accountId: z.string().trim().min(1).max(160) }).strict()
const storeSchema = z.object({ title: z.string().trim().min(3).max(160), body: z.string().trim().min(3).max(5000) })
const objectiveSchema = z.object({
  bindingId, objective: z.string().trim().min(3).max(500), operation: z.literal('connector.binding.suspend'),
}).strict()
const kimiObservationSchema = z.object({
  provider: z.enum(['github', 'notion', 'google-drive', 'slack', 'mailchimp']),
  providerObjectId: z.string().trim().min(1).max(240),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(3).max(5000),
  sourceRevision: z.string().trim().min(1).max(240),
  planHash: z.string().startsWith('sha256:').transform(value => value as `sha256:${string}`),
  readback: z.enum(['matched', 'not_observed']),
  evidenceRefs: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
})

function failure(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : 'ingestion_failed'
  const status = reason === 'binding_not_found' ? 404 : reason === 'binding_not_authorized' || reason === 'host_connection_unavailable' ? 403 : reason === 'context_fields_required' || reason === 'objective_required' ? 400 : reason === 'observation_plan_mismatch' ? 409 : 503
  return c.json({ state: 'failed', reason }, status)
}

export function createIngestionRoutes(options?: ExecutionAuthorityOptions) {
  const ingestionRoutes = new Hono()

  ingestionRoutes.use('*', workbenchCors)

  ingestionRoutes.get('/sources', async c => {
    c.header('Cache-Control', 'private, no-store')
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    try {
      return c.json({ sources: await listWorkbenchSources(scope) })
    } catch { return c.json({ state: 'unavailable', reason: 'sources_unavailable' }, 503) }
  })

  ingestionRoutes.post('/sync', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    const input = syncSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
    try {
      return c.json(await ingestHostRecord(scope, input.data, c.req.raw))
    } catch (error) { return failure(c, error) }
  })

  ingestionRoutes.post('/store', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    const input = storeSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
    try {
      const projection = await storeUserContext({ ...input.data, actor: scope.actor, tenantId: scope.tenantId, workspaceId: scope.workspaceId })
      return c.json({ state: 'pending_governed_review', projection }, 201)
    } catch (error) { return failure(c, error) }
  })

  ingestionRoutes.post('/kimi-observation', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    const input = kimiObservationSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
    try {
      const result = await ingestKimiHostObservation(scope, input.data)
      return c.json(result, result.state === 'deduplicated' ? 200 : 201)
    } catch (error) { return failure(c, error) }
  })

  ingestionRoutes.get('/context', async c => {
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    try {
      return c.json(await getTwinContext(scope))
    } catch (error) { return failure(c, error) }
  })

  ingestionRoutes.post('/assign', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, options)
    if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
    const input = objectiveSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
    try {
      return c.json(await assignTwinObjective(scope, input.data, c.req.raw, options), 201)
    } catch (error) { return failure(c, error) }
  })

  return ingestionRoutes
}

// Outside local preview, routes without an execution authority fail closed. Production mounts createIngestionRoutes with the current membership authority.
export const ingestionRoutes = createIngestionRoutes()
