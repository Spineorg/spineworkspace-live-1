export type BillingProviderId = 'razorpay' | 'stripe'

export type BillingScope = {
  tenantId: string
  workspaceId: string
}

export type BillingSubscriptionStatus =
  | 'incomplete'
  | 'incomplete_expired'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'paused'
  | 'pending'

export type BillingCustomer = BillingScope & {
  id: string
  provider: BillingProviderId
  externalCustomerId: string
  email: string | null
  createdAt: string
  updatedAt: string
}

export type BillingSubscription = BillingScope & {
  id: string
  provider: BillingProviderId
  externalSubscriptionId: string
  externalCustomerId: string
  status: BillingSubscriptionStatus
  planKey: string | null
  priceId: string | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  lastEventCreated: number
  lastEventId: string | null
  reconciliationState: 'pending' | 'matched' | 'mismatch' | 'unavailable'
  reconciledAt: string | null
  readbackHash: string | null
  createdAt: string
  updatedAt: string
}

export type BillingInvoice = BillingScope & {
  id: string
  provider: BillingProviderId
  externalInvoiceId: string
  externalCustomerId: string
  externalSubscriptionId: string | null
  status: string
  collectionState: 'not_observed' | 'paid' | 'payment_failed' | 'void' | 'uncollectible'
  amountDue: number
  amountPaid: number
  amountRemaining: number
  currency: string
  hostedInvoiceUrl: string | null
  invoicePdf: string | null
  periodStart: string | null
  periodEnd: string | null
  lastEventCreated: number
  createdAt: string
  updatedAt: string
}

export type BillingEntitlement = BillingScope & {
  id: string
  state: 'active' | 'trialing' | 'restricted' | 'revoked'
  reason: string
  planKey: string | null
  externalSubscriptionId: string | null
  sourceEventId: string | null
  updatedAt: string
}

export type BillingProviderEvent = BillingScope & {
  id: string
  provider: BillingProviderId
  externalEventId: string
  eventType: string
  eventCreated: number
  payloadSha256: string
  processingState: 'received' | 'processed' | 'duplicate' | 'superseded' | 'pending_scope' | 'ignored' | 'failed'
  evidence: Record<string, unknown>
  receivedAt: string
  processedAt: string | null
}

export type BillingAuditEvent = BillingScope & {
  id: string
  action: string
  actor: string
  correlationId: string
  state: string
  evidence: Record<string, unknown>
  createdAt: string
}

export type ProviderSubscription = {
  externalSubscriptionId: string
  externalCustomerId: string
  status: BillingSubscriptionStatus
  planKey: string | null
  priceId: string | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  metadata: Record<string, string>
}

export type ProviderInvoice = {
  externalInvoiceId: string
  externalCustomerId: string
  externalSubscriptionId: string | null
  status: string
  collectionState: BillingInvoice['collectionState']
  amountDue: number
  amountPaid: number
  amountRemaining: number
  currency: string
  hostedInvoiceUrl: string | null
  invoicePdf: string | null
  periodStart: string | null
  periodEnd: string | null
  metadata: Record<string, string>
}

export type VerifiedBillingEvent = {
  externalEventId: string
  eventType: string
  eventCreated: number
  payloadSha256: string
} & (
  | {
      kind: 'checkout.completed'
      externalCustomerId: string
      externalSubscriptionId: string | null
      email: string | null
      metadata: Record<string, string>
    }
  | { kind: 'subscription.upserted' | 'subscription.deleted'; subscription: ProviderSubscription }
  | { kind: 'invoice.paid' | 'invoice.payment_failed'; invoice: ProviderInvoice }
  | { kind: 'ignored'; objectId: string | null }
)

export type PaymentGatewayProvider = {
  id: BillingProviderId
  createCheckout: (input: {
    scope: BillingScope
    planKey: string
    priceId: string
    successUrl: string
    cancelUrl: string
    idempotencyKey: string
    actor: string
    externalCustomerId?: string
  }) => Promise<{ externalSessionId: string; url: string }>
  createPortal: (input: {
    scope: BillingScope
    externalCustomerId: string
    returnUrl: string
    idempotencyKey: string
  }) => Promise<{ url: string }>
  verifyWebhook: (payload: string, signature: string, externalEventId?: string) => VerifiedBillingEvent
  readSubscription: (externalSubscriptionId: string) => Promise<ProviderSubscription>
}

export type BillingWorkspaceView = {
  state: 'not_configured' | 'pending' | 'observed' | 'reconciled' | 'unavailable'
  provider: BillingProviderId
  persistence: 'memory' | 'mysql' | 'postgres'
  configuration: {
    checkout: boolean
    portal: boolean
    webhook: boolean
    readback: boolean
    planKeys: string[]
  }
  customer: BillingCustomer | null
  subscriptions: BillingSubscription[]
  invoices: BillingInvoice[]
  entitlement: BillingEntitlement
  audit: BillingAuditEvent[]
  notice: string
}
