# Spine Workspace billing analysis

## Bottom line

Adopt a **hybrid workspace subscription with included usage and controlled expansion**. Use one payment route for the first launch segment, behind a provider-neutral billing boundary. Do not set public price points until willingness-to-pay, alternatives, serving costs, and target margins are known.

This is a product and architecture recommendation, not a claim that billing is connected. The existing Billing and Usage console content is sample-driven; no live payment or subscription provider wiring is established by this change.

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
