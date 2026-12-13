import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { approveGovernedAction, authorizeTenantBinding, getExecutionReceipt, listExecutionReceipts, listGovernedPlans, listTenantBindings, prepareGovernedAction, rejectGovernedAction, verifyGovernedReadback } from '../services/governed-execution'
import { resolveOneAuthPrincipal } from '../services/one-auth'
import { workbenchCors } from '../lib/workbench-cors'
import { isGovernedExecutionPreview } from '../lib/governed-preview'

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
  if (isGovernedExecutionPreview()) {
    return { tenantId: 'tenant-development', workspaceId: 'workspace-development', actor: 'preview-user' }
  }
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal) return { error: reason ?? 'one_auth_required' }
  if (!principal.tenantId || !principal.workspaceId || !principal.subjectId) return { error: 'runtime_scope_required' }
  return { tenantId: principal.tenantId, workspaceId: principal.workspaceId, actor: principal.subjectId }
}

function failure(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : 'governed_execution_failed'
  const status = reason === 'binding_not_found' || reason === 'plan_not_found' || reason === 'execution_receipt_not_found' ? 404 : reason === 'binding_not_authorized' || reason === 'binding_operation_mismatch' || reason === 'sample_evidence_not_authorized' ? 403 : reason === 'receipt_scope_conflict' || reason === 'legacy_governed_receipt_requires_review' || reason === 'plan_hash_conflict' || reason === 'plan_not_approvable' || reason === 'execution_claim_pending' || reason === 'execution_outcome_unknown' ? 409 : reason === 'audit_reason_required' || reason.startsWith('readback_plan_invalid:') ? 400 : 503
  return c.json({ state: 'failed', reason, reconciled: false }, status)
}

export const governedExecutionRoutes = new Hono()

governedExecutionRoutes.use('*', workbenchCors)

governedExecutionRoutes.get('/bindings', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const bindings = await listTenantBindings(scope.tenantId, scope.workspaceId)
    return c.json({ state: 'observed', evidence: isGovernedExecutionPreview() ? 'development_sample' : 'observed', bindings })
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
    const receipt = await getExecutionReceipt(scope, c.req.param('planHash'))
    return c.json({ state: receipt.stage, receipt })
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/proposals', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = proposalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try {
    const result = await prepareGovernedAction({ ...input.data, tenantId: scope.tenantId, workspaceId: scope.workspaceId, createdBy: scope.actor }, c.req.raw)
    return c.json(result, 201)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/approvals/:planHash', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try {
    const result = await approveGovernedAction(scope, c.req.param('planHash'), input.data.auditReason, scope.actor, c.req.raw)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/approvals/:planHash/reject', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try {
    const result = await rejectGovernedAction(scope, c.req.param('planHash'), input.data.auditReason, scope.actor)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})

governedExecutionRoutes.post('/receipts/:planHash/readback', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try {
    const result = await verifyGovernedReadback(scope, c.req.param('planHash'), scope.actor, c.req.raw)
    return c.json(result)
  } catch (error) { return failure(c, error) }
})
