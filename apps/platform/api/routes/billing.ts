import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { createWorkspaceCheckout, createWorkspacePortal, getWorkspaceBilling, processRazorpayWebhook, processStripeWebhook, reconcileWorkspaceBilling } from '../services/billing'
import { resolveOneAuthPrincipal } from '../services/one-auth'
import { log } from '../lib/logger'

const checkoutSchema = z.object({ planKey: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/) })
const idempotencySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/)

type BillingPrincipal = { scope: { tenantId: string; workspaceId: string }; actor: string; profileVerified: boolean }
async function billingPrincipal(request: Request): Promise<BillingPrincipal | { error: string; status: 401 | 403 | 503 }> {
  if (process.env.BILLING_PREVIEW === '1' && process.env.NODE_ENV !== 'production' && process.env.REPLIT_DEPLOYMENT !== '1') {
    return { scope: { tenantId: 'tenant-development', workspaceId: 'workspace-development' }, actor: 'preview-user', profileVerified: true }
  }
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal) return { error: reason ?? 'one_auth_required', status: reason === 'one_auth_not_configured' ? 503 : 401 }
  if (!principal.tenantId || !principal.workspaceId || !principal.subjectId) return { error: 'runtime_scope_required', status: 403 }
  return { scope: { tenantId: principal.tenantId, workspaceId: principal.workspaceId }, actor: principal.subjectId, profileVerified: principal.profileVerified }
}
function safeReason(error: unknown) {
  const reason = error instanceof Error ? error.message : 'billing_failed'
  const known = ['razorpay_not_configured', 'razorpay_webhook_not_configured', 'razorpay_checkout_url_missing', 'razorpay_event_id_required', 'stripe_not_configured', 'stripe_webhook_not_configured', 'stripe_checkout_url_missing', 'billing_checkout_not_configured', 'billing_portal_not_configured', 'billing_portal_not_supported', 'billing_plan_not_configured', 'billing_customer_required', 'billing_customer_missing', 'billing_scope_conflict', 'billing_event_hash_conflict', 'billing_persistent_store_required', 'billing_subscription_cycles_invalid', 'DATABASE_URL is required for billing persistence']
  if (known.includes(reason)) return reason
  if (/signature|signed payload|timestamp/i.test(reason)) return 'invalid_webhook_signature'
  return 'billing_provider_or_persistence_unavailable'
}
function failure(c: Context, error: unknown) {
  const reason = safeReason(error)
  const status = reason === 'invalid_webhook_signature' || reason === 'billing_customer_missing' ? 400 : reason === 'billing_scope_conflict' || reason === 'billing_event_hash_conflict' || reason === 'billing_customer_required' ? 409 : reason === 'billing_plan_not_configured' ? 400 : 503
  log.error('billing request failed', { path: c.req.path, reason })
  return c.json({ state: 'failed', reason, entitlementChanged: false }, status)
}

export const billingRoutes = new Hono()

billingRoutes.get('/status', async c => {
  const principal = await billingPrincipal(c.req.raw)
  if ('error' in principal) return c.json({ state: 'authentication_required', reason: principal.error }, principal.status)
  try { return c.json(await getWorkspaceBilling(principal.scope)) } catch (error) { return failure(c, error) }
})

billingRoutes.post('/checkout', bodyLimit({ maxSize: 8 * 1024, onError: c => c.body(null, 413) }), async c => {
  const principal = await billingPrincipal(c.req.raw)
  if ('error' in principal) return c.json({ state: 'authentication_required', reason: principal.error }, principal.status)
  if (!principal.profileVerified) return c.json({ state: 'forbidden', reason: 'verified_profile_required' }, 403)
  const input = checkoutSchema.safeParse(await c.req.json().catch(() => null))
  const idempotencyKey = idempotencySchema.safeParse(c.req.header('idempotency-key'))
  if (!input.success || !idempotencyKey.success) return c.json({ state: 'invalid_params', reason: 'plan_and_idempotency_key_required' }, 400)
  try { return c.json(await createWorkspaceCheckout(principal.scope, principal.actor, input.data.planKey, idempotencyKey.data), 201) } catch (error) { return failure(c, error) }
})

billingRoutes.post('/portal', bodyLimit({ maxSize: 1024, onError: c => c.body(null, 413) }), async c => {
  const principal = await billingPrincipal(c.req.raw)
  if ('error' in principal) return c.json({ state: 'authentication_required', reason: principal.error }, principal.status)
  if (!principal.profileVerified) return c.json({ state: 'forbidden', reason: 'verified_profile_required' }, 403)
  const idempotencyKey = idempotencySchema.safeParse(c.req.header('idempotency-key'))
  if (!idempotencyKey.success) return c.json({ state: 'invalid_params', reason: 'idempotency_key_required' }, 400)
  try { return c.json(await createWorkspacePortal(principal.scope, principal.actor, idempotencyKey.data), 201) } catch (error) { return failure(c, error) }
})

billingRoutes.post('/reconcile', bodyLimit({ maxSize: 1024, onError: c => c.body(null, 413) }), async c => {
  const principal = await billingPrincipal(c.req.raw)
  if ('error' in principal) return c.json({ state: 'authentication_required', reason: principal.error }, principal.status)
  if (!principal.profileVerified) return c.json({ state: 'forbidden', reason: 'verified_profile_required' }, 403)
  try { return c.json(await reconcileWorkspaceBilling(principal.scope, principal.actor)) } catch (error) { return failure(c, error) }
})

billingRoutes.post('/webhooks/razorpay', bodyLimit({ maxSize: 256 * 1024, onError: c => c.body(null, 413) }), async c => {
  const signature = c.req.header('x-razorpay-signature')
  const eventId = c.req.header('x-razorpay-event-id')
  if (!signature) return c.json({ received: false, reason: 'razorpay_signature_required' }, 400)
  if (!eventId) return c.json({ received: false, reason: 'razorpay_event_id_required' }, 400)
  try {
    const result = await processRazorpayWebhook(await c.req.text(), signature, eventId)
    return c.json(result, result.state === 'pending_scope' ? 202 : 200)
  } catch (error) { return failure(c, error) }
})

billingRoutes.post('/webhooks/stripe', bodyLimit({ maxSize: 256 * 1024, onError: c => c.body(null, 413) }), async c => {
  const signature = c.req.header('stripe-signature')
  if (!signature) return c.json({ received: false, reason: 'stripe_signature_required' }, 400)
  try {
    const result = await processStripeWebhook(await c.req.text(), signature)
    return c.json(result, result.state === 'pending_scope' ? 202 : 200)
  } catch (error) { return failure(c, error) }
})
