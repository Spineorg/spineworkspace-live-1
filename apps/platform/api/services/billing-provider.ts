import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import Stripe from 'stripe'
import type { BillingProviderId, BillingSubscriptionStatus, PaymentGatewayProvider, ProviderInvoice, ProviderSubscription, VerifiedBillingEvent } from '../../contracts/billing'

const STRIPE_API_VERSION = '2026-11-18.endive'
const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1'
const subscriptionStatuses = new Set<BillingSubscriptionStatus>(['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused', 'pending'])

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}
function stringValue(value: unknown) { return typeof value === 'string' && value ? value : null }
function numberValue(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : null }
function idOf(value: unknown) { return stringValue(value) ?? stringValue(record(value).id) }
function metadataOf(value: unknown) {
  const result: Record<string, string> = {}
  for (const [key, item] of Object.entries(record(value))) if (typeof item === 'string') result[key] = item
  return result
}
function timestamp(value: unknown) {
  const seconds = numberValue(value)
  return seconds ? new Date(seconds * 1000).toISOString() : null
}
function subscriptionStatus(value: unknown): BillingSubscriptionStatus {
  const status = stringValue(value) ?? 'pending'
  return subscriptionStatuses.has(status as BillingSubscriptionStatus) ? status as BillingSubscriptionStatus : 'pending'
}
function subscriptionFromStripe(value: unknown): ProviderSubscription {
  const subscription = record(value)
  const items = Array.isArray(record(subscription.items).data) ? record(subscription.items).data as unknown[] : []
  const firstItem = record(items[0])
  const price = record(firstItem.price)
  const metadata = { ...metadataOf(subscription.metadata), ...metadataOf(record(record(subscription.parent).subscription_details).metadata) }
  return {
    externalSubscriptionId: stringValue(subscription.id) ?? '',
    externalCustomerId: idOf(subscription.customer) ?? '',
    status: subscriptionStatus(subscription.status),
    planKey: metadata.spine_plan_key ?? null,
    priceId: stringValue(price.id),
    currentPeriodStart: timestamp(subscription.current_period_start ?? firstItem.current_period_start),
    currentPeriodEnd: timestamp(subscription.current_period_end ?? firstItem.current_period_end),
    cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
    metadata,
  }
}
function invoiceFromStripe(value: unknown, failed = false): ProviderInvoice {
  const invoice = record(value)
  const subscriptionDetails = record(record(invoice.parent).subscription_details)
  const status = stringValue(invoice.status) ?? 'open'
  const collectionState = failed ? 'payment_failed' : status === 'paid' ? 'paid' : status === 'void' ? 'void' : status === 'uncollectible' ? 'uncollectible' : 'not_observed'
  return {
    externalInvoiceId: stringValue(invoice.id) ?? '', externalCustomerId: idOf(invoice.customer) ?? '',
    externalSubscriptionId: idOf(invoice.subscription) ?? idOf(subscriptionDetails.subscription), status, collectionState,
    amountDue: numberValue(invoice.amount_due) ?? 0, amountPaid: numberValue(invoice.amount_paid) ?? 0,
    amountRemaining: numberValue(invoice.amount_remaining) ?? 0, currency: (stringValue(invoice.currency) ?? 'usd').toLowerCase(),
    hostedInvoiceUrl: stringValue(invoice.hosted_invoice_url), invoicePdf: stringValue(invoice.invoice_pdf),
    periodStart: timestamp(invoice.period_start), periodEnd: timestamp(invoice.period_end),
    metadata: { ...metadataOf(invoice.metadata), ...metadataOf(subscriptionDetails.metadata) },
  }
}
function eventFromStripe(event: Stripe.Event, payloadSha256: string): VerifiedBillingEvent {
  const base = { externalEventId: event.id, eventType: event.type, eventCreated: event.created, payloadSha256 }
  const object = event.data.object as unknown
  if (event.type === 'checkout.session.completed') {
    const session = record(object)
    return { ...base, kind: 'checkout.completed', externalCustomerId: idOf(session.customer) ?? '', externalSubscriptionId: idOf(session.subscription), email: stringValue(record(session.customer_details).email) ?? stringValue(session.customer_email), metadata: metadataOf(session.metadata) }
  }
  if (['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type)) {
    return { ...base, kind: event.type === 'customer.subscription.deleted' ? 'subscription.deleted' : 'subscription.upserted', subscription: subscriptionFromStripe(object) }
  }
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    return { ...base, kind: event.type === 'invoice.paid' ? 'invoice.paid' : 'invoice.payment_failed', invoice: invoiceFromStripe(object, event.type === 'invoice.payment_failed') }
  }
  return { ...base, kind: 'ignored', objectId: stringValue(record(object).id) }
}
function successUrlWithSession(value: string) {
  const url = new URL(value)
  url.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}')
  return url.toString()
}

export class StripeBillingProvider implements PaymentGatewayProvider {
  readonly id = 'stripe' as const
  private readonly stripe: Stripe
  private readonly webhookSecret: string | undefined

  constructor(input: { secretKey: string; webhookSecret?: string; client?: Stripe }) {
    this.stripe = input.client ?? new Stripe(input.secretKey, { apiVersion: STRIPE_API_VERSION })
    this.webhookSecret = input.webhookSecret
  }
  async createCheckout(input: Parameters<PaymentGatewayProvider['createCheckout']>[0]) {
    const metadata = { tenant_id: input.scope.tenantId, workspace_id: input.scope.workspaceId, spine_plan_key: input.planKey, requested_by_sha256: createHash('sha256').update(input.actor).digest('hex') }
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription', line_items: [{ price: input.priceId, quantity: 1 }],
      ...(input.externalCustomerId ? { customer: input.externalCustomerId } : {}),
      client_reference_id: `${input.scope.tenantId}:${input.scope.workspaceId}`, metadata,
      subscription_data: { metadata }, success_url: successUrlWithSession(input.successUrl), cancel_url: input.cancelUrl,
    }, { idempotencyKey: input.idempotencyKey })
    if (!session.url) throw new Error('stripe_checkout_url_missing')
    return { externalSessionId: session.id, url: session.url }
  }
  async createPortal(input: Parameters<PaymentGatewayProvider['createPortal']>[0]) {
    const session = await this.stripe.billingPortal.sessions.create({ customer: input.externalCustomerId, return_url: input.returnUrl }, { idempotencyKey: input.idempotencyKey })
    return { url: session.url }
  }
  verifyWebhook(payload: string, signature: string) {
    if (!this.webhookSecret) throw new Error('stripe_webhook_not_configured')
    const event = this.stripe.webhooks.constructEvent(payload, signature, this.webhookSecret)
    return eventFromStripe(event, `sha256:${createHash('sha256').update(payload).digest('hex')}`)
  }
  async readSubscription(externalSubscriptionId: string) {
    const subscription = await this.stripe.subscriptions.retrieve(externalSubscriptionId, { expand: ['items.data.price'] })
    return subscriptionFromStripe(subscription)
  }
}

function razorpayStatus(value: unknown): BillingSubscriptionStatus {
  const status = stringValue(value)
  if (status === 'active') return 'active'
  if (status === 'authenticated' || status === 'created') return 'pending'
  if (status === 'pending') return 'past_due'
  if (status === 'halted') return 'unpaid'
  if (status === 'cancelled' || status === 'completed' || status === 'expired') return 'canceled'
  if (status === 'paused') return 'paused'
  return 'pending'
}
function subscriptionFromRazorpay(value: unknown): ProviderSubscription {
  const subscription = record(value)
  const metadata = metadataOf(subscription.notes)
  return {
    externalSubscriptionId: stringValue(subscription.id) ?? '', externalCustomerId: idOf(subscription.customer_id) ?? '',
    status: razorpayStatus(subscription.status), planKey: metadata.spine_plan_key ?? null, priceId: stringValue(subscription.plan_id),
    currentPeriodStart: timestamp(subscription.current_start), currentPeriodEnd: timestamp(subscription.current_end),
    cancelAtPeriodEnd: subscription.cancel_at_cycle_end === true || subscription.cancel_at_cycle_end === 1, metadata,
  }
}
function entityOf(payload: Record<string, unknown>, name: 'subscription' | 'payment') {
  return record(record(record(payload.payload)[name]).entity)
}
function invoiceFromRazorpay(payload: Record<string, unknown>, failed: boolean): ProviderInvoice {
  const subscription = entityOf(payload, 'subscription')
  const payment = entityOf(payload, 'payment')
  const subscriptionId = stringValue(subscription.id)
  const paymentId = stringValue(payment.id)
  const invoiceId = stringValue(payment.invoice_id)
  const amount = numberValue(payment.amount) ?? 0
  return {
    externalInvoiceId: invoiceId ?? paymentId ?? `${subscriptionId ?? 'subscription'}:collection`,
    externalCustomerId: idOf(payment.customer_id) ?? idOf(subscription.customer_id) ?? '', externalSubscriptionId: subscriptionId,
    status: failed ? 'issued' : 'paid', collectionState: failed ? 'payment_failed' : 'paid', amountDue: amount,
    amountPaid: failed ? 0 : amount, amountRemaining: failed ? amount : 0,
    currency: (stringValue(payment.currency) ?? 'inr').toLowerCase(), hostedInvoiceUrl: null, invoicePdf: null,
    periodStart: timestamp(subscription.current_start), periodEnd: timestamp(subscription.current_end), metadata: metadataOf(subscription.notes),
  }
}
function eventFromRazorpay(payloadText: string, externalEventId: string, payloadSha256: string): VerifiedBillingEvent {
  let parsed: unknown
  try { parsed = JSON.parse(payloadText) } catch { throw new Error('invalid_webhook_payload') }
  const payload = record(parsed)
  const eventType = stringValue(payload.event) ?? ''
  const eventCreated = numberValue(payload.created_at)
  if (!eventType || !eventCreated) throw new Error('invalid_webhook_payload')
  const base = { externalEventId, eventType, eventCreated, payloadSha256 }
  const subscription = entityOf(payload, 'subscription')
  if (['subscription.activated', 'subscription.authenticated', 'subscription.updated', 'subscription.pending', 'subscription.halted', 'subscription.paused', 'subscription.resumed', 'subscription.cancelled', 'subscription.completed', 'subscription.expired'].includes(eventType)) {
    if (!stringValue(subscription.id)) throw new Error('invalid_webhook_payload')
    const deleted = ['subscription.cancelled', 'subscription.completed', 'subscription.expired'].includes(eventType)
    return { ...base, kind: deleted ? 'subscription.deleted' : 'subscription.upserted', subscription: subscriptionFromRazorpay(subscription) }
  }
  if (eventType === 'subscription.charged' || (eventType === 'payment.failed' && stringValue(subscription.id))) {
    return { ...base, kind: eventType === 'payment.failed' ? 'invoice.payment_failed' : 'invoice.paid', invoice: invoiceFromRazorpay(payload, eventType === 'payment.failed') }
  }
  return { ...base, kind: 'ignored', objectId: stringValue(subscription.id) ?? stringValue(entityOf(payload, 'payment').id) }
}

export type RazorpayFetch = (input: string, init?: RequestInit) => Promise<Response>
export class RazorpayBillingProvider implements PaymentGatewayProvider {
  readonly id = 'razorpay' as const
  private readonly keyId: string
  private readonly keySecret: string
  private readonly webhookSecret?: string
  private readonly totalCount: number
  private readonly fetcher: RazorpayFetch

  constructor(input: { keyId: string; keySecret: string; webhookSecret?: string; totalCount?: number; fetcher?: RazorpayFetch }) {
    this.keyId = input.keyId; this.keySecret = input.keySecret; this.webhookSecret = input.webhookSecret
    this.totalCount = input.totalCount ?? 120; this.fetcher = input.fetcher ?? fetch
  }
  private async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`)
    headers.set('accept', 'application/json')
    if (init.body) headers.set('content-type', 'application/json')
    const response = await this.fetcher(`${RAZORPAY_API_BASE}${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`razorpay_api_${response.status}`)
    return response.json() as Promise<unknown>
  }
  async createCheckout(input: Parameters<PaymentGatewayProvider['createCheckout']>[0]) {
    const notes = {
      tenant_id: input.scope.tenantId, workspace_id: input.scope.workspaceId, spine_plan_key: input.planKey,
      requested_by_sha256: createHash('sha256').update(input.actor).digest('hex'), checkout_key: input.idempotencyKey.slice(-64),
    }
    const subscription = record(await this.request('/subscriptions', { method: 'POST', body: JSON.stringify({ plan_id: input.priceId, total_count: this.totalCount, quantity: 1, customer_notify: true, notes }) }))
    const id = stringValue(subscription.id); const url = stringValue(subscription.short_url)
    if (!id || !url) throw new Error('razorpay_checkout_url_missing')
    return { externalSessionId: id, url }
  }
  async createPortal(): Promise<{ url: string }> { throw new Error('billing_portal_not_supported') }
  verifyWebhook(payload: string, signature: string, externalEventId?: string) {
    if (!this.webhookSecret) throw new Error('razorpay_webhook_not_configured')
    if (!externalEventId || !/^[A-Za-z0-9_-]{8,128}$/.test(externalEventId)) throw new Error('razorpay_event_id_required')
    const expected = createHmac('sha256', this.webhookSecret).update(payload).digest('hex')
    const received = Buffer.from(signature, 'utf8'); const expectedBuffer = Buffer.from(expected, 'utf8')
    if (received.length !== expectedBuffer.length || !timingSafeEqual(received, expectedBuffer)) throw new Error('invalid_webhook_signature')
    return eventFromRazorpay(payload, externalEventId, `sha256:${createHash('sha256').update(payload).digest('hex')}`)
  }
  async readSubscription(externalSubscriptionId: string) {
    if (!/^sub_[A-Za-z0-9]+$/.test(externalSubscriptionId)) throw new Error('razorpay_subscription_id_invalid')
    return subscriptionFromRazorpay(await this.request(`/subscriptions/${encodeURIComponent(externalSubscriptionId)}`))
  }
}

export function createBillingProvider(providerId: BillingProviderId): PaymentGatewayProvider {
  if (providerId === 'stripe') {
    const secretKey = process.env.STRIPE_SECRET_KEY
    if (!secretKey) throw new Error('stripe_not_configured')
    return new StripeBillingProvider({ secretKey, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET })
  }
  const keyId = process.env.RAZORPAY_KEY_ID; const keySecret = process.env.RAZORPAY_KEY_SECRET
  if (!keyId || !keySecret) throw new Error('razorpay_not_configured')
  const totalCount = Number(process.env.BILLING_RAZORPAY_TOTAL_COUNT ?? '120')
  if (!Number.isInteger(totalCount) || totalCount < 1 || totalCount > 1200) throw new Error('billing_subscription_cycles_invalid')
  return new RazorpayBillingProvider({ keyId, keySecret, webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET, totalCount })
}
