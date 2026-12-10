import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { approveGovernedAction, authorizeTenantBinding, listExecutionReceipts, listGovernedPlans, listTenantBindings, prepareGovernedAction, rejectGovernedAction, verifyGovernedReadback } from '../services/governed-execution'
import { resolveOneAuthPrincipal } from '../services/one-auth'

const proposalSchema = z.object({
  bindingId: z.string().min(1).max(96),
  operation: z.enum(['connector.binding.suspend', 'account.health.update']),
  payload: z.record(z.string(), z.unknown()),
  expectedState: z.record(z.string(), z.unknown()),
  intent: z.string().trim().min(3).max(500),
})
const approvalSchema = z.object({ auditReason: z.string().trim().min(3).max(1000) })
const bindingSchema = z.object({
  providerId: z.enum(['salesforce', 'hubspot', 'slack', 'notion', 'google-drive', 'zendesk']),
  subjectType: z.enum(['user', 'organization']),
  subjectId: z.string().trim().min(1).max(96),
  oauthCustody: z.enum(['Spine Broker', 'AI Host']),
})

type Scope = { tenantId: string; workspaceId: string; actor: string }

export async function scopeFor(request: Request): Promise<Scope | { error: string }> {
  if (process.env.GOVERNED_EXECUTION_PREVIEW === '1' && process.env.REPLIT_DEPLOYMENT !== '1') {
    return { tenantId: 'tenant-development', workspaceId: 'workspace-development', actor: 'preview-user' }
  }
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal) return { error: reason ?? 'one_auth_required' }
  if (!principal.tenantId || !principal.workspaceId || !principal.subjectId) return { error: 'runtime_scope_required' }
  return { tenantId: principal.tenantId, workspaceId: principal.workspaceId, actor: principal.subjectId }
}

function failure(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : 'governed_execution_failed'
  const status = reason === 'binding_not_found' || reason === 'plan_not_found' || reason === 'execution_receipt_not_found' ? 404 : reason === 'binding_not_authorized' ? 403 : reason === 'plan_hash_conflict' || reason === 'plan_not_approvable' ? 409 : reason === 'audit_reason_required' ? 400 : 503
  return c.json({ state: 'failed', reason, reconciled: false }, status)
}

export const governedExecutionRoutes = new Hono()

governedExecutionRoutes.use('*', async (c, next) => {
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

governedExecutionRoutes.get('/bindings', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const bindings = await listTenantBindings(scope.tenantId, scope.workspaceId)
    return c.json({ state: 'observed', evidence: process.env.GOVERNED_EXECUTION_PREVIEW === '1' ? 'development_sample' : 'observed', bindings })
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/bindings', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = bindingSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const binding = await authorizeTenantBinding({ ...input.data, tenantId: scope.tenantId, workspaceId: scope.workspaceId })
    return c.json({ state: binding.lifecycleStage, binding, providerOAuthContacted: false }, 201)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.get('/plans', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const plans = await listGovernedPlans(scope.tenantId, scope.workspaceId)
    return c.json({ state: 'observed', plans })
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.get('/receipts', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const receipts = await listExecutionReceipts(scope.tenantId, scope.workspaceId)
    return c.json({ state: 'observed', receipts })
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.get('/receipts/:planHash', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const store = createGovernedExecutionStore()
    const receipt = await store.getReceipt(c.req.param('planHash'))
    if (!receipt) return c.json({ state: 'not_found', reason: 'execution_receipt_not_found' }, 404)
    return c.json({ state: receipt.stage, receipt })
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/proposals', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = proposalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const result = await prepareGovernedAction({ ...input.data, tenantId: scope.tenantId, workspaceId: scope.workspaceId, createdBy: scope.actor })
    return c.json(result, 201)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/approvals/:planHash', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try {
    const result = await approveGovernedAction(c.req.param('planHash'), input.data.auditReason, scope.actor, c.req.raw)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/approvals/:planHash/reject', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try {
    const result = await rejectGovernedAction(c.req.param('planHash'), input.data.auditReason, scope.actor)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/receipts/:planHash/readback', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const result = await verifyGovernedReadback(c.req.param('planHash'), scope.actor, c.req.raw)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})
