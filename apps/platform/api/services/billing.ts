import { createHash, randomUUID } from 'node:crypto'
import { createBillingStore, type BillingStore } from '../../../../packages/database/src/billing'
import type { BillingAuditEvent, BillingEntitlement, BillingProviderId, BillingScope, BillingSubscription, BillingWorkspaceView, PaymentGatewayProvider, ProviderSubscription, VerifiedBillingEvent } from '../../contracts/billing'
import { createBillingProvider } from './billing-provider'

export type BillingDependencies = { store?: BillingStore; provider?: PaymentGatewayProvider }
type BillingConfiguration = {
  planPrices: Record<string, string>
  checkoutSuccessUrl?: string
  checkoutCancelUrl?: string
  portalReturnUrl?: string
  apiCredentials: boolean
  webhookSecret: boolean
  portalSupported: boolean
}

function providerIdFor(dependencies: BillingDependencies): BillingProviderId {
  return dependencies.provider?.id ?? (process.env.BILLING_PROVIDER === 'stripe' ? 'stripe' : 'razorpay')
}
function configuration(providerId: BillingProviderId): BillingConfiguration {
  let planPrices: Record<string, string> = {}
  try {
    const parsed = JSON.parse(process.env.BILLING_PLAN_PRICE_MAP || '{}') as unknown
    const idPattern = providerId === 'stripe' ? /^price_[A-Za-z0-9]+$/ : /^plan_[A-Za-z0-9]+$/
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [planKey, priceId] of Object.entries(parsed)) {
        if (/^[a-z][a-z0-9_-]{1,63}$/.test(planKey) && typeof priceId === 'string' && idPattern.test(priceId)) planPrices[planKey] = priceId
      }
    }
  } catch { /* Invalid configuration is reported as unavailable, never silently priced. */ }
  return {
    planPrices, checkoutSuccessUrl: process.env.BILLING_CHECKOUT_SUCCESS_URL, checkoutCancelUrl: process.env.BILLING_CHECKOUT_CANCEL_URL,
    portalReturnUrl: process.env.BILLING_PORTAL_RETURN_URL,
    apiCredentials: providerId === 'stripe' ? Boolean(process.env.STRIPE_SECRET_KEY) : Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    webhookSecret: providerId === 'stripe' ? Boolean(process.env.STRIPE_WEBHOOK_SECRET) : Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
    portalSupported: providerId === 'stripe',
  }
}
function storeFor(dependencies: BillingDependencies) { return dependencies.store ?? createBillingStore() }
function providerFor(dependencies: BillingDependencies) { return dependencies.provider ?? createBillingProvider(providerIdFor(dependencies)) }
function now() { return new Date().toISOString() }
function scopeKey(scope: BillingScope) { return `${scope.tenantId}:${scope.workspaceId}` }
function idempotencyKey(kind: string, scope: BillingScope, supplied: string) {
  return `spine_${kind}_${createHash('sha256').update(`${scopeKey(scope)}:${supplied}`).digest('hex')}`
}
function metadataScope(metadata: Record<string, string>): BillingScope | null {
  const tenantId = metadata.tenant_id; const workspaceId = metadata.workspace_id
  return tenantId && workspaceId && tenantId.length <= 64 && workspaceId.length <= 64 ? { tenantId, workspaceId } : null
}
function assertMatchingScope(left: BillingScope, right: BillingScope) {
  if (left.tenantId !== right.tenantId || left.workspaceId !== right.workspaceId) throw new Error('billing_scope_conflict')
}
async function audit(store: BillingStore, scope: BillingScope, input: { action: string; actor: string; correlationId: string; state: string; evidence?: Record<string, unknown> }) {
  const event: BillingAuditEvent = { id: `blla_${randomUUID()}`, ...scope, ...input, evidence: input.evidence ?? {}, createdAt: now() }
  await store.appendAudit(event)
  return event
}
function restrictedEntitlement(scope: BillingScope, reason = 'no_verified_subscription'): BillingEntitlement {
  return { id: `ble_${randomUUID()}`, ...scope, state: 'restricted', reason, planKey: null, externalSubscriptionId: null, sourceEventId: null, updatedAt: now() }
}

export async function getWorkspaceBilling(scope: BillingScope, dependencies: BillingDependencies = {}): Promise<BillingWorkspaceView> {
  const store = storeFor(dependencies); const providerId = providerIdFor(dependencies); const config = configuration(providerId)
  const [customer, allSubscriptions, allInvoices, storedEntitlement, auditEvents] = await Promise.all([
    store.getCustomer(scope, providerId), store.listSubscriptions(scope), store.listInvoices(scope), store.getEntitlement(scope), store.listAudit(scope, 20),
  ])
  const subscriptions = allSubscriptions.filter(item => item.provider === providerId)
  const invoices = allInvoices.filter(item => item.provider === providerId)
  const checkout = config.apiCredentials && Object.keys(config.planPrices).length > 0 && (providerId === 'razorpay' || Boolean(config.checkoutSuccessUrl && config.checkoutCancelUrl))
  const portal = config.portalSupported && config.apiCredentials && Boolean(config.portalReturnUrl)
  const configured = checkout || portal || config.webhookSecret
  const reconciled = subscriptions.length > 0 && subscriptions.every(item => item.reconciliationState === 'matched')
  const observed = Boolean(customer || subscriptions.length || invoices.length)
  return {
    state: !configured ? 'not_configured' : reconciled ? 'reconciled' : observed ? 'observed' : 'pending', provider: providerId, persistence: store.kind,
    configuration: { checkout, portal, webhook: config.webhookSecret, readback: config.apiCredentials, planKeys: Object.keys(config.planPrices).sort() },
    customer, subscriptions, invoices, entitlement: storedEntitlement ?? restrictedEntitlement(scope), audit: auditEvents,
    notice: !configured ? 'Payment provider configuration is required. No subscription, invoice, collection, or entitlement has been observed.'
      : observed ? 'Provider evidence is shown separately from entitlement and reconciliation. A checkout return never grants access.'
        : `${providerId === 'razorpay' ? 'Razorpay' : 'Stripe'} is configured for declared capabilities, but this workspace has no provider billing evidence.`,
  }
}

export async function createWorkspaceCheckout(scope: BillingScope, actor: string, planKey: string, suppliedIdempotencyKey: string, dependencies: BillingDependencies = {}) {
  const providerId = providerIdFor(dependencies); const config = configuration(providerId); const priceId = config.planPrices[planKey]
  const urlsConfigured = providerId === 'razorpay' || Boolean(config.checkoutSuccessUrl && config.checkoutCancelUrl)
  if (!config.apiCredentials || !urlsConfigured) throw new Error('billing_checkout_not_configured')
  if (!priceId) throw new Error('billing_plan_not_configured')
  const store = storeFor(dependencies); const customer = await store.getCustomer(scope, providerId)
  const session = await providerFor(dependencies).createCheckout({
    scope, actor, planKey, priceId, successUrl: config.checkoutSuccessUrl ?? '', cancelUrl: config.checkoutCancelUrl ?? '',
    externalCustomerId: customer?.externalCustomerId, idempotencyKey: idempotencyKey('checkout', scope, suppliedIdempotencyKey),
  })
  await audit(store, scope, { action: 'checkout.session.create', actor, correlationId: session.externalSessionId, state: 'redirect_required', evidence: { planKey, provider: providerId, entitlementChanged: false } })
  return { state: 'redirect_required', url: session.url, externalSessionId: session.externalSessionId, entitlementChanged: false, readback: 'not_observed' }
}

export async function createWorkspacePortal(scope: BillingScope, actor: string, suppliedIdempotencyKey: string, dependencies: BillingDependencies = {}) {
  const providerId = providerIdFor(dependencies); const config = configuration(providerId)
  if (!config.portalSupported) throw new Error('billing_portal_not_supported')
  if (!config.apiCredentials || !config.portalReturnUrl) throw new Error('billing_portal_not_configured')
  const store = storeFor(dependencies); const customer = await store.getCustomer(scope, providerId)
  if (!customer) throw new Error('billing_customer_required')
  const session = await providerFor(dependencies).createPortal({ scope, externalCustomerId: customer.externalCustomerId, returnUrl: config.portalReturnUrl, idempotencyKey: idempotencyKey('portal', scope, suppliedIdempotencyKey) })
  await audit(store, scope, { action: 'customer_portal.session.create', actor, correlationId: `portal_${randomUUID()}`, state: 'redirect_required', evidence: { provider: providerId, entitlementChanged: false } })
  return { state: 'redirect_required', url: session.url, entitlementChanged: false }
}

async function projectEntitlement(store: BillingStore, subscription: BillingSubscription, sourceEventId: string | null) {
  const scope = { tenantId: subscription.tenantId, workspaceId: subscription.workspaceId }; const invoices = await store.listInvoices(scope)
  const collections = invoices.filter(invoice => invoice.externalSubscriptionId === subscription.externalSubscriptionId)
    .sort((left, right) => left.lastEventCreated - right.lastEventCreated || left.updatedAt.localeCompare(right.updatedAt))
  const latestCollection = collections[collections.length - 1]
  const failedCollection = latestCollection?.collectionState === 'payment_failed' && latestCollection.amountRemaining > 0
  let state: BillingEntitlement['state'] = 'restricted'; let reason = `subscription_${subscription.status}`
  if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired' || subscription.status === 'unpaid') { state = 'revoked'; reason = `subscription_${subscription.status}` }
  else if (failedCollection) reason = 'payment_failed'
  else if (subscription.reconciliationState !== 'matched') reason = subscription.reconciliationState === 'mismatch' ? 'provider_readback_mismatch' : 'awaiting_provider_readback'
  else if (subscription.status === 'active') { state = 'active'; reason = 'provider_readback_matched' }
  else if (subscription.status === 'trialing') { state = 'trialing'; reason = 'provider_readback_matched' }
  return store.putEntitlement({ id: `ble_${randomUUID()}`, ...scope, state, reason, planKey: subscription.planKey, externalSubscriptionId: subscription.externalSubscriptionId, sourceEventId, updatedAt: now() })
}

async function reconcileOne(store: BillingStore, provider: PaymentGatewayProvider, existing: BillingSubscription, actor: string, sourceEventId: string | null) {
  let readback: ProviderSubscription
  try { readback = await provider.readSubscription(existing.externalSubscriptionId) }
  catch {
    const updated = { ...existing, reconciliationState: 'unavailable' as const, updatedAt: now() }
    await store.putSubscription(updated); await projectEntitlement(store, updated, sourceEventId)
    await audit(store, existing, { action: 'provider.subscription.readback', actor, correlationId: sourceEventId ?? existing.externalSubscriptionId, state: 'unavailable', evidence: { subscriptionId: existing.externalSubscriptionId } })
    return updated
  }
  if (readback.metadata.tenant_id && readback.metadata.workspace_id) assertMatchingScope(existing, { tenantId: readback.metadata.tenant_id, workspaceId: readback.metadata.workspace_id })
  const matched = (existing.status === 'pending' || readback.status === existing.status) && readback.externalCustomerId === existing.externalCustomerId
  const readbackHash = `sha256:${createHash('sha256').update(JSON.stringify(readback)).digest('hex')}`
  const updated: BillingSubscription = {
    ...existing, status: readback.status, planKey: readback.planKey ?? existing.planKey, priceId: readback.priceId ?? existing.priceId,
    currentPeriodStart: readback.currentPeriodStart, currentPeriodEnd: readback.currentPeriodEnd, cancelAtPeriodEnd: readback.cancelAtPeriodEnd,
    reconciliationState: matched ? 'matched' : 'mismatch', reconciledAt: now(), readbackHash, updatedAt: now(),
  }
  await store.putSubscription(updated); await projectEntitlement(store, updated, sourceEventId)
  await audit(store, existing, { action: 'provider.subscription.readback', actor, correlationId: sourceEventId ?? existing.externalSubscriptionId, state: updated.reconciliationState, evidence: { subscriptionId: existing.externalSubscriptionId, readbackHash, entitlementChanged: true } })
  return updated
}

async function resolveEventScope(store: BillingStore, providerId: BillingProviderId, event: VerifiedBillingEvent): Promise<BillingScope | null> {
  if (event.kind === 'checkout.completed') return metadataScope(event.metadata)
  if (event.kind === 'subscription.upserted' || event.kind === 'subscription.deleted') {
    const existing = await store.findSubscription(providerId, event.subscription.externalSubscriptionId); const fromMetadata = metadataScope(event.subscription.metadata)
    if (existing && fromMetadata) assertMatchingScope(existing, fromMetadata)
    if (existing) return { tenantId: existing.tenantId, workspaceId: existing.workspaceId }
    const customer = await store.findCustomer(providerId, event.subscription.externalCustomerId)
    if (customer && fromMetadata) assertMatchingScope(customer, fromMetadata)
    return fromMetadata ?? (customer ? { tenantId: customer.tenantId, workspaceId: customer.workspaceId } : null)
  }
  if (event.kind === 'invoice.paid' || event.kind === 'invoice.payment_failed') {
    const fromMetadata = metadataScope(event.invoice.metadata)
    const subscription = event.invoice.externalSubscriptionId ? await store.findSubscription(providerId, event.invoice.externalSubscriptionId) : null
    if (subscription && fromMetadata) assertMatchingScope(subscription, fromMetadata)
    if (subscription) return { tenantId: subscription.tenantId, workspaceId: subscription.workspaceId }
    const customer = await store.findCustomer(providerId, event.invoice.externalCustomerId)
    if (customer && fromMetadata) assertMatchingScope(customer, fromMetadata)
    return fromMetadata ?? (customer ? { tenantId: customer.tenantId, workspaceId: customer.workspaceId } : null)
  }
  return { tenantId: 'unresolved', workspaceId: 'unresolved' }
}

export async function processBillingWebhook(payload: string, signature: string, externalEventId: string | undefined, dependencies: BillingDependencies = {}) {
  const store = storeFor(dependencies); const provider = providerFor(dependencies); const actor = `${provider.id}_webhook`
  const verified = provider.verifyWebhook(payload, signature, externalEventId); const scope = await resolveEventScope(store, provider.id, verified)
  const evidence: Record<string, unknown> = { kind: verified.kind }
  if (verified.kind !== 'ignored') evidence.providerObjectObserved = true
  else evidence.objectId = verified.objectId
  const recorded = await store.recordEvent({
    id: `${provider.id}:${verified.externalEventId}`, ...(scope ?? { tenantId: 'unresolved', workspaceId: 'unresolved' }), provider: provider.id,
    externalEventId: verified.externalEventId, eventType: verified.eventType, eventCreated: verified.eventCreated, payloadSha256: verified.payloadSha256,
    processingState: 'received', evidence, receivedAt: now(), processedAt: null,
  })
  if (recorded.duplicate) return { received: true, state: 'duplicate', eventId: verified.externalEventId, entitlementChanged: false }
  if (!scope || scope.tenantId === 'unresolved') {
    await store.markEvent(provider.id, verified.externalEventId, verified.kind === 'ignored' ? 'ignored' : 'pending_scope')
    return { received: true, state: verified.kind === 'ignored' ? 'ignored' : 'pending_scope', eventId: verified.externalEventId, entitlementChanged: false }
  }
  try {
    if (verified.kind === 'ignored') {
      await store.markEvent(provider.id, verified.externalEventId, 'ignored')
      return { received: true, state: 'ignored', eventId: verified.externalEventId, entitlementChanged: false }
    }
    if (verified.kind === 'checkout.completed') {
      if (!verified.externalCustomerId) throw new Error('billing_customer_missing')
      const timestamp = now()
      await store.putCustomer({ id: `blc_${randomUUID()}`, ...scope, provider: provider.id, externalCustomerId: verified.externalCustomerId, email: verified.email, createdAt: timestamp, updatedAt: timestamp })
      if (verified.externalSubscriptionId) {
        const planKey = verified.metadata.spine_plan_key ?? null
        await store.putSubscription({ id: `bls_${randomUUID()}`, ...scope, provider: provider.id, externalSubscriptionId: verified.externalSubscriptionId, externalCustomerId: verified.externalCustomerId, status: 'pending', planKey, priceId: configuration(provider.id).planPrices[planKey ?? ''] ?? null, currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, lastEventCreated: verified.eventCreated, lastEventId: verified.externalEventId, reconciliationState: 'pending', reconciledAt: null, readbackHash: null, createdAt: timestamp, updatedAt: timestamp })
        await store.putEntitlement({ ...restrictedEntitlement(scope, 'awaiting_provider_readback'), planKey, externalSubscriptionId: verified.externalSubscriptionId, sourceEventId: verified.externalEventId })
        await reconcileOne(store, provider, (await store.findSubscription(provider.id, verified.externalSubscriptionId))!, actor, verified.externalEventId)
      }
      await audit(store, scope, { action: 'checkout.session.completed', actor, correlationId: verified.externalEventId, state: 'observed', evidence: { subscriptionObserved: Boolean(verified.externalSubscriptionId), browserReturnUsed: false } })
    }
    if (verified.kind === 'subscription.upserted' || verified.kind === 'subscription.deleted') {
      const incoming = verified.subscription; const existing = await store.findSubscription(provider.id, incoming.externalSubscriptionId)
      if (existing && verified.eventCreated < existing.lastEventCreated) {
        await store.markEvent(provider.id, verified.externalEventId, 'superseded')
        return { received: true, state: 'superseded', eventId: verified.externalEventId, entitlementChanged: false }
      }
      const timestamp = now()
      if (incoming.externalCustomerId) {
        const existingCustomer = await store.getCustomer(scope, provider.id)
        await store.putCustomer({ id: existingCustomer?.id ?? `blc_${randomUUID()}`, ...scope, provider: provider.id, externalCustomerId: incoming.externalCustomerId, email: existingCustomer?.email ?? null, createdAt: existingCustomer?.createdAt ?? timestamp, updatedAt: timestamp })
      }
      const subscription: BillingSubscription = {
        id: existing?.id ?? `bls_${randomUUID()}`, ...scope, provider: provider.id, externalSubscriptionId: incoming.externalSubscriptionId, externalCustomerId: incoming.externalCustomerId,
        status: verified.kind === 'subscription.deleted' ? 'canceled' : incoming.status, planKey: incoming.planKey ?? existing?.planKey ?? null, priceId: incoming.priceId ?? existing?.priceId ?? null,
        currentPeriodStart: incoming.currentPeriodStart, currentPeriodEnd: incoming.currentPeriodEnd, cancelAtPeriodEnd: incoming.cancelAtPeriodEnd,
        lastEventCreated: verified.eventCreated, lastEventId: verified.externalEventId, reconciliationState: 'pending', reconciledAt: null, readbackHash: null,
        createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp,
      }
      await store.putSubscription(subscription); await projectEntitlement(store, subscription, verified.externalEventId)
      await reconcileOne(store, provider, subscription, actor, verified.externalEventId)
    }
    if (verified.kind === 'invoice.paid' || verified.kind === 'invoice.payment_failed') {
      const incoming = verified.invoice; const invoices = await store.listInvoices(scope); const existing = invoices.find(item => item.externalInvoiceId === incoming.externalInvoiceId)
      if (existing && verified.eventCreated < existing.lastEventCreated) {
        await store.markEvent(provider.id, verified.externalEventId, 'superseded')
        return { received: true, state: 'superseded', eventId: verified.externalEventId, entitlementChanged: false }
      }
      const timestamp = now()
      await store.putInvoice({ id: existing?.id ?? `bli_${randomUUID()}`, ...scope, provider: provider.id, ...incoming, lastEventCreated: verified.eventCreated, createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp })
      if (verified.kind === 'invoice.payment_failed') await store.putEntitlement({ ...restrictedEntitlement(scope, 'payment_failed'), planKey: null, externalSubscriptionId: incoming.externalSubscriptionId, sourceEventId: verified.externalEventId })
      if (incoming.externalSubscriptionId) {
        const subscription = await store.findSubscription(provider.id, incoming.externalSubscriptionId)
        if (subscription) await reconcileOne(store, provider, subscription, actor, verified.externalEventId)
      }
      await audit(store, scope, { action: verified.kind, actor, correlationId: verified.externalEventId, state: incoming.collectionState, evidence: { invoiceId: incoming.externalInvoiceId, amountDue: incoming.amountDue, amountPaid: incoming.amountPaid, currency: incoming.currency } })
    }
    await store.markEvent(provider.id, verified.externalEventId, 'processed')
    return { received: true, state: 'processed', eventId: verified.externalEventId, entitlementChanged: true }
  } catch (error) {
    await store.markEvent(provider.id, verified.externalEventId, 'failed')
    await audit(store, scope, { action: 'provider.webhook.projection', actor, correlationId: verified.externalEventId, state: 'failed', evidence: { reason: error instanceof Error && error.message === 'billing_scope_conflict' ? 'billing_scope_conflict' : 'projection_failed' } })
    throw error
  }
}

export async function processRazorpayWebhook(payload: string, signature: string, externalEventId: string, dependencies: BillingDependencies = {}) {
  return processBillingWebhook(payload, signature, externalEventId, { ...dependencies, provider: dependencies.provider ?? createBillingProvider('razorpay') })
}
export async function processStripeWebhook(payload: string, signature: string, dependencies: BillingDependencies = {}) {
  return processBillingWebhook(payload, signature, undefined, { ...dependencies, provider: dependencies.provider ?? createBillingProvider('stripe') })
}
export async function reconcileWorkspaceBilling(scope: BillingScope, actor: string, dependencies: BillingDependencies = {}) {
  const store = storeFor(dependencies); const provider = providerFor(dependencies)
  const subscriptions = (await store.listSubscriptions(scope)).filter(item => item.provider === provider.id)
  for (const subscription of subscriptions) await reconcileOne(store, provider, subscription, actor, null)
  return getWorkspaceBilling(scope, dependencies)
}
