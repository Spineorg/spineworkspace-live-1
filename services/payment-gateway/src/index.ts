import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createService, startService } from '../../shared/service'

const app = createService({ name: 'payment-gateway', version: '2026-12-11.v1', owner: 'Billing Platform', contract: 'provider-neutral-billing.v1' })
const mutationLimit = bodyLimit({ maxSize: 8 * 1024, onError: c => c.json({ state: 'payload_too_large', entitlementChanged: false }, 413) })
const webhookLimit = bodyLimit({ maxSize: 256 * 1024, onError: c => c.json({ state: 'payload_too_large', entitlementChanged: false }, 413) })

async function upstream(c: Context, path: string) {
  const configured = process.env.PLATFORM_BILLING_URL?.trim()
  if (!configured) return c.json({ state: 'configuration_required', reason: 'PLATFORM_BILLING_URL is required', entitlementChanged: false }, 503)
  let parsed: URL
  try { parsed = new URL(configured) }
  catch { return c.json({ state: 'configuration_invalid', reason: 'PLATFORM_BILLING_URL must be a valid URL', entitlementChanged: false }, 503) }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:')) {
    return c.json({ state: 'configuration_invalid', reason: 'PLATFORM_BILLING_URL must be an HTTPS URL without embedded credentials, query, or fragment', entitlementChanged: false }, 503)
  }
  const base = parsed.toString().replace(/\/$/, '')
  const headers = new Headers({ accept: 'application/json' })
  for (const name of ['authorization', 'content-type', 'idempotency-key', 'stripe-signature', 'x-razorpay-signature', 'x-razorpay-event-id', 'x-correlation-id']) {
    const value = c.req.header(name)
    if (value) headers.set(name, value)
  }
  const body = c.req.method === 'GET' ? undefined : await c.req.arrayBuffer()
  return fetch(`${base}${path}`, { method: c.req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000) })
}

app.get('/api/v1/billing/status', c => upstream(c, '/api/billing/status'))
app.post('/api/v1/billing/checkout', mutationLimit, c => upstream(c, '/api/billing/checkout'))
app.post('/api/v1/billing/portal', mutationLimit, c => upstream(c, '/api/billing/portal'))
app.post('/api/v1/billing/reconcile', mutationLimit, c => upstream(c, '/api/billing/reconcile'))
app.post('/api/v1/billing/webhooks/razorpay', webhookLimit, c => upstream(c, '/api/billing/webhooks/razorpay'))
app.post('/api/v1/billing/webhooks/stripe', webhookLimit, c => upstream(c, '/api/billing/webhooks/stripe'))

startService(app, 4108)
export default app
