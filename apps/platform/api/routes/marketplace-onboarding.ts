import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { approveMarketplaceActivation, approveMarketplacePublication, getWorkspaceAccess, listPublishedListings, prepareMarketplaceActivation, prepareMarketplacePublication } from '../services/marketplace-onboarding'
import { scopeFor } from './governed-execution'
import { workbenchCors } from '../lib/workbench-cors'

const publicationSchema = z.object({
  id: z.string().min(1).max(160),
  providerId: z.string().min(1).max(80),
  version: z.string().min(1).max(32),
  manifest: z.record(z.string(), z.unknown()),
  checksum: z.string().startsWith('sha256:'),
  state: z.literal('published'),
  evidence: z.enum(['development_sample', 'observed']),
  publishedAt: z.string().datetime(),
})
const activationSchema = z.object({ listingId: z.string().min(1).max(160) })
const approvalSchema = z.object({ auditReason: z.string().trim().min(3).max(1000) })

function failure(c: Context, error: unknown) {
  const reason = error instanceof Error ? error.message : 'marketplace_onboarding_failed'
  const status = reason === 'listing_not_published' || reason === 'binding_not_found' ? 404 : reason === 'receipt_scope_conflict' || reason === 'legacy_governed_receipt_requires_review' || reason === 'listing_version_exists' ? 409 : reason === 'checksum_mismatch' || reason.startsWith('readback_plan_invalid:') ? 400 : reason === 'binding_not_authorized' || reason === 'binding_operation_mismatch' || reason === 'sample_evidence_not_authorized' ? 403 : 503
  return c.json({ state: 'failed', reason }, status)
}

export const marketplaceOnboardingRoutes = new Hono()

marketplaceOnboardingRoutes.use('*', workbenchCors)

marketplaceOnboardingRoutes.get('/listings', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  try { return c.json({ state: 'observed', listings: await listPublishedListings() }) } catch (error) { return failure(c, error) }
})

marketplaceOnboardingRoutes.post('/publications', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = publicationSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try { return c.json(await prepareMarketplacePublication({ tenantId: scope.tenantId, workspaceId: scope.workspaceId, listing: input.data, actor: scope.actor }, c.req.raw), 201) } catch (error) { return failure(c, error) }
})

marketplaceOnboardingRoutes.post('/publications/:planHash/approve', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try { return c.json(await approveMarketplacePublication(scope, c.req.param('planHash'), input.data.auditReason, scope.actor, c.req.raw)) } catch (error) { return failure(c, error) }
})

marketplaceOnboardingRoutes.post('/activations', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = activationSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'invalid_params', issues: input.error.issues.map(issue => ({ path: issue.path, message: issue.message })) }, 400)
  try { return c.json(await prepareMarketplaceActivation({ tenantId: scope.tenantId, workspaceId: scope.workspaceId, listingId: input.data.listingId, actor: scope.actor }, c.req.raw), 201) } catch (error) { return failure(c, error) }
})

marketplaceOnboardingRoutes.post('/activations/:planHash/approve', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const input = approvalSchema.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ state: 'audit_reason_required' }, 400)
  try { return c.json(await approveMarketplaceActivation(scope, c.req.param('planHash'), input.data.auditReason, scope.actor, c.req.raw)) } catch (error) { return failure(c, error) }
})

marketplaceOnboardingRoutes.get('/workspace-access', async c => {
  const scope = await scopeFor(c.req.raw)
  if ('error' in scope) return c.json({ state: scope.error === 'one_auth_not_configured' ? 'configuration_required' : 'authentication_required', reason: scope.error }, scope.error === 'one_auth_not_configured' ? 503 : 401)
  const listingId = c.req.query('listingId')
  if (!listingId) return c.json({ state: 'invalid_params', reason: 'listing_id_required' }, 400)
  try { return c.json(await getWorkspaceAccess(scope.tenantId, scope.workspaceId, listingId)) } catch (error) { return failure(c, error) }
})
