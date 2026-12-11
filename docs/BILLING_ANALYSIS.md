# Spine Workspace billing analysis

## Bottom line

Adopt a **hybrid workspace subscription with included usage and controlled expansion**. Use one payment route for the first launch segment, behind a provider-neutral billing boundary. Do not set public price points until willingness-to-pay, alternatives, serving costs, and target margins are known.

This document records the commercial recommendation and the implemented source-level billing boundary. Razorpay is the default provider route behind hosted subscription links; Stripe remains optional. No merchant credentials, plan IDs, final prices, or live provider configuration are included. Fixture-based tests are not evidence of live collection, an active subscription, or production reconciliation.

## Ways Spine Workspace can bill

| Model | How it works for Spine | Verdict |
| --- | --- | --- |
| Workspace subscription | Recurring base charge per organization workspace for Platform, Workbench, API, and MCP access | Use as the foundation |
| Active human seats | Add seats for role-based collaboration; exclude agents and service principals | Use selectively, not as the only metric |
| Included usage plus overage | Include allowances for synchronization, context, governed execution, or AI budgets | Use after meters are reconciled; provide caps and alerts |
| Pure usage-based | Charge only for measured consumption | Keep optional for developer/API buyers; avoid for every customer |
| Prepaid credits or committed use | Sell an AI or execution budget and burn it down | Useful for enterprise budget control; define corrections and expiry carefully |
| Capability add-ons | Charge for advanced governance, environments, premium connectors, or support | Add a small number of clear packages |
| Annual enterprise invoice | Contract minimum, purchase order, bank transfer, and usage true-up | Support alongside self-serve billing |
| Implementation services | Charge separately for migration, custom connectors, and enablement | Use, but keep services distinct from ARR |
| Partner/reseller | Wholesale commitment with explicit tenant allocation | Defer until ownership and support boundaries are proven |
| Outcome-based | Charge against independently verified business outcomes | Defer; attribution and audit requirements are high |

## Recommended packages

- **Development sandbox:** no-card evaluation, hard limits, no production claim.
- **Team:** workspace base, included human collaboration and usage, monthly or annual.
- **Business:** larger commitment, more included usage, selected governance and support.
- **Enterprise:** annual contract, committed spend, custom allowances, invoice and true-up.

Do not charge separately for every internal agent action, memory event, model retry, or tool invocation. Use customer-meaningful units and make consumption predictable.

## Provider strategy

Choose by target segment rather than installing every provider:

1. **Global or complex usage:** evaluate Stripe Billing with Metronome. Stripe's current guide recommends Metronome for new usage-based integrations and retains basic Meters for existing integrations ([official guide](https://docs.stripe.com/billing/subscriptions/usage-based)).
2. **India-oriented recurring collection:** evaluate Razorpay Subscriptions or Recurring Payments. Its documentation describes fixed and usage-based models, add-ons, trials, plan changes, pauses, and webhooks ([official guide](https://razorpay.com/docs/payments/subscriptions/)).
3. **Finance-led multi-provider operations:** evaluate a subscription orchestration layer such as Chargebee, with canonical ownership explicitly defined.
4. **Merchant-of-record route:** evaluate providers such as Paddle when the operational trade-off is preferable to direct billing; verify current eligibility, control, and portability.
5. **Enterprise invoice-first:** keep accounting-led invoices and bank collection, but synchronize entitlement only from authoritative confirmed records.

Start with one route. A second processor adds webhook, proration, credit, refund, tax, support, and reconciliation complexity.

## Billing architecture contract

```text
Measured usage → Rating revision → Invoice → Collection → Entitlement → Reconciliation
```

These states are independent. An invoice is not a collection, a collection is not permission by itself, and an entitlement projection is not evidence that the provider and ledger reconcile.

```text
Verified provider webhook
  → immutable event store
  → tenant-scoped subscription projection
  → entitlement projection
  → One Access
  → independent readback and audit
```

Required controls:

- provider signature verification and immutable event retention;
- idempotency, replay, and out-of-order event handling;
- authoritative tenant/workspace mapping;
- explicit proration, cancellation, grace, past-due, credit, and refund rules;
- time-bounded, approved manual entitlement overrides;
- no raw payment credentials in Spine;
- no browser-only or agent-proposed entitlement mutation.

## Implementation order

1. Add provider-neutral billing contracts and canonical states.
2. Make metering tenant-scoped, replayable, and reconciled while non-billable.
3. Integrate the first provider and its signed webhook flow.
4. Prove dunning, proration, cancellation, credits, and entitlement readback.
5. Replace sample Billing and Usage reads with authoritative data or explicit unavailable states.
6. Add enterprise invoicing and evaluate further providers from measured demand.

## Open commercial inputs

Collect these before price points: target segment and geography, sales motion, next-best alternatives, willingness-to-pay evidence, cost per workspace and meter, expected usage distribution, desired gross margin, procurement needs, and acceptable bill variability.

## Implemented runtime boundary

The source tree now includes:

- `apps/platform/contracts/billing.ts`: provider-neutral billing, collection, entitlement, event, audit, and readback contracts.
- `apps/platform/api/services/billing-provider.ts`: Razorpay hosted-subscription adapter and optional Stripe Billing adapter.
- `apps/platform/api/services/billing.ts`: tenant/workspace resolution, immutable event evidence, replay and stale-event suppression, projections, independent readback, reconciliation, and fail-closed entitlement.
- `apps/platform/api/routes/billing.ts`: authenticated status, Checkout, reconciliation, optional portal, and raw-body signed webhook routes.
- `services/payment-gateway`: standalone port-4108 proxy with no local payment state. It forwards workspace identity, idempotency keys, provider event identity, signatures, and raw webhook bodies to Platform, with 8 KiB mutation and 256 KiB webhook request limits.
- MySQL and PostgreSQL migration `0006_billing` plus memory, MySQL, and PostgreSQL store implementations. The MySQL migration runner includes the Billing migration after marketplace onboarding.
- An authoritative Billing console with explicit not-configured and empty states. Sample plans and invoices are removed.

### Razorpay route

`BILLING_PROVIDER=razorpay` is the default. `BILLING_PLAN_PRICE_MAP` maps controlled internal plan keys to server-configured Razorpay `plan_...` IDs. The server creates a subscription and returns its hosted `short_url`; it does not infer an amount or publish a price. `BILLING_RAZORPAY_TOTAL_COUNT` controls the number of billing cycles and defaults to 120 as a technical setting, not a commercial term.

The webhook endpoint is `/api/billing/webhooks/razorpay`, also forwarded by the standalone gateway at `/api/v1/billing/webhooks/razorpay`. Verification uses `x-razorpay-signature` over the exact raw request body. `x-razorpay-event-id` is mandatory for immutable event identity and replay suppression. Razorpay subscription activation, pending, halted, paused, resumed, cancelled, completed, expired, charged, and related payment-failure evidence are normalized into the common contracts.

Razorpay hosted subscription links authenticate the mandate; they do not grant Platform entitlement. Active entitlement requires a verified event, an active provider subscription, matched independent API readback, and no unresolved failed collection. Pending or halted subscriptions remain restricted. Cancellation, completion, and expiry revoke access. A customer billing portal is not declared for the Razorpay route. Stripe's hosted customer portal remains available only when the optional Stripe route is selected and configured.

Provider events are first recorded as `received` and become `processed` only after projection and readback handling finish. A matching retry may reprocess `received` or `failed` evidence; successfully processed events remain replay-suppressed. Collection recovery uses the latest provider collection evidence for the subscription, so a successful Razorpay charge can resolve an earlier failed payment even when the retry has a different payment ID.

Razorpay Checkout correlation is not exactly-once creation. The adapter stores a tenant-scoped checkout key in provider notes, but does not yet have a durable atomic checkout-operation table; unattended client retries must not be described as duplicate-proof. PostgreSQL TLS verification also remains a deployment acceptance item: the current production adapter sets `rejectUnauthorized: false`, so a CA-verified database configuration is required before production payment acceptance.

### Configuration and deployment declarations

Placeholders exist in Platform, production Docker, local sandbox, and cloud-sandbox environment templates. Infisical mappings include Razorpay key ID, key secret, and webhook secret. Docker, self-hosted Caddy, DigitalOcean production and sandbox, AWS service inventories, and Cloudflare route declarations include the payment gateway. These are source declarations, not deployed or observed services.

No provider API call is made by the automated tests. Hosted-link creation, signature verification, projection, and readback behavior use local fixtures and fake network clients. Before controlled-beta acceptance, configure test merchant credentials and plan IDs through the approved secret flow, run signed provider events, compare independent API readback, test retries and dunning, and obtain explicit approval for any migration or deployment.

### Commercial gates that remain open

D-07 remains unresolved: final prices, included allowances, trials, tax, proration, refunds/credits, grace periods, dunning timing, annual invoicing, and manual override policy still require commercial and specialist review. Usage rating and enterprise invoice-first collection are not implemented by the subscription webhook flow. Platform Services remain separately scoped from recurring product subscriptions.
