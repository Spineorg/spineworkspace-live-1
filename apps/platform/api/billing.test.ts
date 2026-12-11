import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBillingStore, resetBillingPreview, type BillingStore } from '../../../packages/database/src/billing'
import type { BillingScope, PaymentGatewayProvider, ProviderSubscription } from '../contracts/billing'
import { createWorkspaceCheckout, getWorkspaceBilling, processRazorpayWebhook, processStripeWebhook } from './services/billing'
import { RazorpayBillingProvider, StripeBillingProvider } from './services/billing-provider'
import { billingRoutes } from './routes/billing'

const webhookSecret = 'whsec_development_fixture_only'
const scope: BillingScope = { tenantId: 'tenant-a', workspaceId: 'workspace-a' }
const otherScope: BillingScope = { tenantId: 'tenant-b', workspaceId: 'workspace-b' }
const metadata = { tenant_id: scope.tenantId, workspace_id: scope.workspaceId, spine_plan_key: 'team_monthly' }

function subscriptionFixture(overrides: Partial<ProviderSubscription> = {}): ProviderSubscription {
  return {
    externalSubscriptionId: 'sub_fixture', externalCustomerId: 'cus_fixture', status: 'active', planKey: 'team_monthly', priceId: 'price_fixture',
    currentPeriodStart: '2026-12-01T00:00:00.000Z', currentPeriodEnd: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: false, metadata, ...overrides,
  }
}
function eventPayload(kind: 'checkout' | 'subscription' | 'deleted' | 'invoice_paid' | 'invoice_failed', created = 100, eventId = `evt_${kind}_${created}`, eventScope = scope) {
  const eventMetadata = { ...metadata, tenant_id: eventScope.tenantId, workspace_id: eventScope.workspaceId }
  if (kind === 'checkout') return JSON.stringify({ id: eventId, type: 'checkout.session.completed', created, data: { object: { id: 'cs_fixture', customer: 'cus_fixture', subscription: 'sub_fixture', customer_details: { email: 'billing@example.test' }, metadata: eventMetadata } } })
  if (kind === 'subscription' || kind === 'deleted') return JSON.stringify({ id: eventId, type: kind === 'deleted' ? 'customer.subscription.deleted' : 'customer.subscription.updated', created, data: { object: {
    id: 'sub_fixture', customer: 'cus_fixture', status: kind === 'deleted' ? 'canceled' : 'active', metadata: eventMetadata, cancel_at_period_end: false,
    items: { data: [{ price: { id: 'price_fixture' }, current_period_start: 1796073600, current_period_end: 1798752000 }] },
  } } })
  const paid = kind === 'invoice_paid'
  return JSON.stringify({ id: eventId, type: paid ? 'invoice.paid' : 'invoice.payment_failed', created, data: { object: {
    id: 'in_fixture', customer: 'cus_fixture', parent: { subscription_details: { subscription: 'sub_fixture', metadata: eventMetadata } },
    status: paid ? 'paid' : 'open', amount_due: 1000, amount_paid: paid ? 1000 : 0, amount_remaining: paid ? 0 : 1000, currency: 'usd',
    period_start: 1796073600, period_end: 1798752000,
  } } })
}

class FixtureProvider implements PaymentGatewayProvider {
  readonly id = 'stripe' as const
  readonly verifier: StripeBillingProvider
  readonly stripe: Stripe
  readback = subscriptionFixture()
  checkoutKeys: string[] = []
  constructor() {
    this.stripe = new Stripe('sk_test_development_fixture_only')
    this.verifier = new StripeBillingProvider({ secretKey: 'sk_test_development_fixture_only', webhookSecret, client: this.stripe })
  }
  async createCheckout(input: Parameters<PaymentGatewayProvider['createCheckout']>[0]) {
    this.checkoutKeys.push(input.idempotencyKey)
    return { externalSessionId: 'cs_fixture', url: 'https://checkout.stripe.test/session' }
  }
  async createPortal() { return { url: 'https://billing.stripe.test/portal' } }
  verifyWebhook(payload: string, signature: string) { return this.verifier.verifyWebhook(payload, signature) }
  async readSubscription() { return structuredClone(this.readback) }
  async signature(payload: string) { return this.stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: webhookSecret }) }
}

describe('provider-neutral billing and Stripe webhook lifecycle', () => {
  let store: BillingStore
  let provider: FixtureProvider

  beforeEach(() => {
    process.env.BILLING_PERSISTENCE = 'memory'
    process.env.BILLING_PREVIEW = '1'
    process.env.STRIPE_SECRET_KEY = 'sk_test_development_fixture_only'
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret
    process.env.BILLING_PLAN_PRICE_MAP = JSON.stringify({ team_monthly: 'price_fixture' })
    process.env.BILLING_CHECKOUT_SUCCESS_URL = 'https://app.example.test/billing/success'
    process.env.BILLING_CHECKOUT_CANCEL_URL = 'https://app.example.test/billing/cancel'
    process.env.BILLING_PORTAL_RETURN_URL = 'https://app.example.test/billing'
    resetBillingPreview()
    store = createBillingStore()
    provider = new FixtureProvider()
  })
  afterEach(() => {
    resetBillingPreview()
    for (const key of ['BILLING_PERSISTENCE', 'BILLING_PREVIEW', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BILLING_PLAN_PRICE_MAP', 'BILLING_CHECKOUT_SUCCESS_URL', 'BILLING_CHECKOUT_CANCEL_URL', 'BILLING_PORTAL_RETURN_URL']) delete process.env[key]
  })

  async function runEvent(payload: string) {
    return processStripeWebhook(payload, await provider.signature(payload), { store, provider })
  }

  it('creates checkout without granting entitlement and hashes tenant-scoped idempotency', async () => {
    const first = await createWorkspaceCheckout(scope, 'user-a', 'team_monthly', 'idem_fixture_12345', { store, provider })
    await createWorkspaceCheckout(otherScope, 'user-b', 'team_monthly', 'idem_fixture_12345', { store, provider })
    expect(first).toMatchObject({ state: 'redirect_required', entitlementChanged: false, readback: 'not_observed' })
    expect(provider.checkoutKeys[0]).not.toBe(provider.checkoutKeys[1])
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement.state).toBe('restricted')
  })

  it('hashes actor identity in Stripe checkout metadata', async () => {
    let requestMetadata: Record<string, unknown> | null = null
    const client = { checkout: { sessions: { create: async (params: Stripe.Checkout.SessionCreateParams) => {
      requestMetadata = params.metadata ?? null
      return { id: 'cs_fixture', url: 'https://checkout.stripe.test/session' }
    } } } } as unknown as Stripe
    const adapter = new StripeBillingProvider({ secretKey: 'sk_test_development_fixture_only', client })
    await adapter.createCheckout({ scope, actor: 'user-a', planKey: 'team_monthly', priceId: 'price_fixture', successUrl: 'https://app.example.test/success', cancelUrl: 'https://app.example.test/cancel', idempotencyKey: 'spine_checkout_fixture' })
    expect(requestMetadata).toMatchObject({ tenant_id: scope.tenantId, workspace_id: scope.workspaceId, requested_by_sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(JSON.stringify(requestMetadata)).not.toContain('user-a')
  })

  it('projects checkout only after signed evidence and independent subscription readback', async () => {
    const result = await runEvent(eventPayload('checkout'))
    expect(result.state).toBe('processed')
    const billing = await getWorkspaceBilling(scope, { store, provider })
    expect(billing.customer?.externalCustomerId).toBe('cus_fixture')
    expect(billing.subscriptions[0]).toMatchObject({ status: 'active', reconciliationState: 'matched' })
    expect(billing.entitlement).toMatchObject({ state: 'active', reason: 'provider_readback_matched' })
  })

  it('deduplicates immutable provider events without replaying projection or readback', async () => {
    const payload = eventPayload('subscription')
    await runEvent(payload)
    const before = await getWorkspaceBilling(scope, { store, provider })
    const replay = await runEvent(payload)
    const after = await getWorkspaceBilling(scope, { store, provider })
    expect(replay.state).toBe('duplicate')
    expect(after.subscriptions).toHaveLength(1)
    expect(after.audit).toHaveLength(before.audit.length)
  })

  it('does not let an older event overwrite newer subscription state', async () => {
    await runEvent(eventPayload('subscription', 200))
    const result = await runEvent(eventPayload('deleted', 100, 'evt_old_cancellation'))
    const billing = await getWorkspaceBilling(scope, { store, provider })
    expect(result.state).toBe('superseded')
    expect(billing.subscriptions[0].status).toBe('active')
    expect(billing.entitlement.state).toBe('active')
  })

  it('keeps tenant and workspace projections isolated', async () => {
    await runEvent(eventPayload('checkout'))
    const other = await getWorkspaceBilling(otherScope, { store, provider })
    expect(other.customer).toBeNull()
    expect(other.subscriptions).toHaveLength(0)
    expect(other.entitlement.state).toBe('restricted')
  })

  it('rejects cross-tenant metadata reuse for an existing subscription', async () => {
    await runEvent(eventPayload('subscription', 200))
    const conflicting = eventPayload('subscription', 300, 'evt_scope_conflict', otherScope)
    await expect(runEvent(conflicting)).rejects.toThrow('billing_scope_conflict')
    expect((await getWorkspaceBilling(scope, { store, provider })).subscriptions[0].lastEventCreated).toBe(200)
    expect((await getWorkspaceBilling(otherScope, { store, provider })).subscriptions).toHaveLength(0)
  })

  it('restricts on payment failure and restores only after paid invoice plus matched readback', async () => {
    await runEvent(eventPayload('subscription', 100))
    await runEvent(eventPayload('invoice_failed', 200))
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'restricted', reason: 'payment_failed' })
    await runEvent(eventPayload('invoice_paid', 300))
    const billing = await getWorkspaceBilling(scope, { store, provider })
    expect(billing.invoices.find(invoice => invoice.externalInvoiceId === 'in_fixture')?.collectionState).toBe('paid')
    expect(billing.entitlement.state).toBe('active')
  })

  it('revokes canceled subscriptions after signed cancellation and readback', async () => {
    await runEvent(eventPayload('subscription', 100))
    provider.readback = subscriptionFixture({ status: 'canceled' })
    await runEvent(eventPayload('deleted', 200))
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'revoked', reason: 'subscription_canceled' })
  })

  it('fails closed when independent readback does not match the event', async () => {
    provider.readback = subscriptionFixture({ status: 'past_due' })
    await runEvent(eventPayload('subscription'))
    const billing = await getWorkspaceBilling(scope, { store, provider })
    expect(billing.subscriptions[0].reconciliationState).toBe('mismatch')
    expect(billing.entitlement).toMatchObject({ state: 'restricted', reason: 'provider_readback_mismatch' })
  })

  it('rejects invalid signatures without storing provider evidence', async () => {
    await expect(processStripeWebhook(eventPayload('checkout'), 't=1,v1=invalid', { store, provider })).rejects.toThrow()
    expect((await getWorkspaceBilling(scope, { store, provider })).customer).toBeNull()
  })

  it('reprocesses a matching provider retry after a transient projection failure', async () => {
    const putSubscription = store.putSubscription.bind(store)
    let fail = true
    store.putSubscription = async input => {
      if (fail) { fail = false; throw new Error('development_transient_projection_failure') }
      return putSubscription(input)
    }
    const payload = eventPayload('subscription', 100, 'evt_retry_after_failure')
    await expect(runEvent(payload)).rejects.toThrow('development_transient_projection_failure')
    expect((await getWorkspaceBilling(scope, { store, provider })).subscriptions).toHaveLength(0)
    expect(await runEvent(payload)).toMatchObject({ state: 'processed', entitlementChanged: true })
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'active', reason: 'provider_readback_matched' })
  })

  it('reprocesses a matching provider retry after transient scope resolution', async () => {
    const parsed = JSON.parse(eventPayload('subscription', 100, 'evt_retry_after_pending_scope'))
    parsed.data.object.metadata = {}
    const payload = JSON.stringify(parsed)
    expect(await runEvent(payload)).toMatchObject({ state: 'pending_scope', entitlementChanged: false })
    expect((await getWorkspaceBilling(scope, { store, provider })).subscriptions).toHaveLength(0)
    const timestamp = new Date().toISOString()
    await store.putCustomer({ id: 'blc_scope_retry', ...scope, provider: 'stripe', externalCustomerId: 'cus_fixture', email: null, createdAt: timestamp, updatedAt: timestamp })
    expect(await runEvent(payload)).toMatchObject({ state: 'processed', entitlementChanged: true })
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'active', reason: 'provider_readback_matched' })
    expect(await runEvent(payload)).toMatchObject({ state: 'duplicate', entitlementChanged: false })
  })

  it('exposes a safe signed-webhook boundary and protects workspace reads', async () => {
    const invalid = await billingRoutes.request('/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=invalid', 'content-type': 'application/json' }, body: '{}' })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ state: 'failed', reason: 'invalid_webhook_signature' })
    const status = await billingRoutes.request('/status')
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({ provider: 'razorpay', entitlement: { state: 'restricted' } })
  })
})


describe('Razorpay hosted subscription adapter', () => {
  let store: BillingStore
  beforeEach(() => {
    process.env.BILLING_PERSISTENCE = 'memory'
    process.env.BILLING_PREVIEW = '1'
    resetBillingPreview()
    store = createBillingStore()
  })
  afterEach(() => {
    resetBillingPreview()
    delete process.env.BILLING_PERSISTENCE
    delete process.env.BILLING_PREVIEW
  })

  it('creates a hosted subscription link without exposing secrets in notes or granting entitlement', async () => {
    let requestBody = ''
    const provider = new RazorpayBillingProvider({
      keyId: 'rzp_test_fixture', keySecret: 'development_fixture_secret', totalCount: 12,
      fetcher: async (_url, init) => {
        requestBody = String(init?.body ?? '')
        return new Response(JSON.stringify({ id: 'sub_razorpay_fixture', short_url: 'https://rzp.io/i/fixture' }), { status: 200, headers: { 'content-type': 'application/json' } })
      },
    })
    const result = await provider.createCheckout({ scope, actor: 'user-a', planKey: 'team_monthly', priceId: 'plan_razorpay_fixture', successUrl: '', cancelUrl: '', idempotencyKey: 'spine_checkout_fixture' })
    expect(result).toEqual({ externalSessionId: 'sub_razorpay_fixture', url: 'https://rzp.io/i/fixture' })
    const request = JSON.parse(requestBody)
    expect(request).toMatchObject({ plan_id: 'plan_razorpay_fixture', total_count: 12, quantity: 1, customer_notify: true, notes: { tenant_id: scope.tenantId, workspace_id: scope.workspaceId, spine_plan_key: 'team_monthly' } })
    expect(requestBody).not.toContain('development_fixture_secret')
    expect(requestBody).not.toContain('user-a')
  })

  it('verifies Razorpay raw-body HMAC and requires immutable provider event identity', async () => {
    const { createHmac } = await import('node:crypto')
    const provider = new RazorpayBillingProvider({ keyId: 'rzp_test_fixture', keySecret: 'development_fixture_secret', webhookSecret })
    const payload = JSON.stringify({ event: 'subscription.activated', created_at: 100, payload: { subscription: { entity: { id: 'sub_razorpay_fixture', customer_id: 'cust_fixture', status: 'active', plan_id: 'plan_razorpay_fixture', notes: metadata } } } })
    const signature = createHmac('sha256', webhookSecret).update(payload).digest('hex')
    expect(provider.verifyWebhook(payload, signature, 'evt_razorpay_fixture')).toMatchObject({ externalEventId: 'evt_razorpay_fixture', kind: 'subscription.upserted', subscription: { status: 'active', externalCustomerId: 'cust_fixture' } })
    expect(() => provider.verifyWebhook(payload, signature)).toThrow('razorpay_event_id_required')
    expect(() => provider.verifyWebhook(payload, '0'.repeat(64), 'evt_razorpay_fixture')).toThrow('invalid_webhook_signature')
  })

  it('restores entitlement when a later Razorpay charge uses a new payment ID', async () => {
    const { createHmac } = await import('node:crypto')
    const subscription = { id: 'sub_razorpayrecovery', customer_id: 'cust_razorpay_recovery', status: 'active', plan_id: 'plan_razorpay_fixture', notes: metadata, current_start: 1796073600, current_end: 1798752000 }
    const provider = new RazorpayBillingProvider({
      keyId: 'rzp_test_fixture', keySecret: 'development_fixture_secret', webhookSecret,
      fetcher: async () => new Response(JSON.stringify(subscription), { status: 200, headers: { 'content-type': 'application/json' } }),
    })
    const run = async (event: string, created: number, eventId: string, paymentId?: string) => {
      const payload = JSON.stringify({ event, created_at: created, payload: {
        subscription: { entity: subscription },
        ...(paymentId ? { payment: { entity: { id: paymentId, customer_id: subscription.customer_id, amount: 1000, currency: 'INR' } } } : {}),
      } })
      const signature = createHmac('sha256', webhookSecret).update(payload).digest('hex')
      return processRazorpayWebhook(payload, signature, eventId, { store, provider })
    }
    await run('subscription.activated', 100, 'evt_razorpay_recovery_active')
    expect((await getWorkspaceBilling(scope, { store, provider })).subscriptions[0]).toMatchObject({ reconciliationState: 'matched' })
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'active', reason: 'provider_readback_matched' })
    await run('payment.failed', 200, 'evt_razorpay_recovery_failed', 'pay_razorpay_failed')
    expect((await getWorkspaceBilling(scope, { store, provider })).entitlement).toMatchObject({ state: 'restricted', reason: 'payment_failed' })
    await run('subscription.charged', 300, 'evt_razorpay_recovery_paid', 'pay_razorpay_paid')
    const billing = await getWorkspaceBilling(scope, { store, provider })
    expect(billing.invoices.map(invoice => invoice.externalInvoiceId).sort()).toEqual(['pay_razorpay_failed', 'pay_razorpay_paid'])
    expect(billing.entitlement).toMatchObject({ state: 'active', reason: 'provider_readback_matched' })
  })
})
