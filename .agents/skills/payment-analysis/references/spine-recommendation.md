# Spine Workspace billing recommendation

## Decision

Use a **hybrid workspace subscription**:

1. Charge a recurring base amount per tenant workspace.
2. Include core Platform, Workbench, API, and MCP access with explicit plan allowances.
3. Expand through active human seats only when collaboration is the source of value.
4. Include a rated usage allowance for expensive or variable work, then use transparent overage or committed-use burndown.
5. Sell premium capabilities and enterprise commitments as a small number of understandable add-ons.
6. Keep onboarding, migration, and custom development as separate one-time services.

Do not make raw agent steps, internal tool calls, memory events, or model retries the primary customer-facing unit. These are implementation details and can produce unpredictable, contestable bills.

## Suggested packaging

| Package | Commercial shape | Boundary |
| --- | --- | --- |
| Development sandbox | No-card evaluation with hard technical limits | Not production; no implied entitlement to external execution |
| Team | Monthly or annual workspace base, included collaboration and usage | Transparent limits, upgrade path, and no automatic punitive overage |
| Business | Larger workspace commitment, more included usage, selected governance and support capabilities | Budgets, usage visibility, and controlled overage |
| Enterprise | Annual invoice, committed spend, negotiated allowances, custom terms, and usage true-up | Verified contract, tenant mapping, reconciliation, and renewal schedule |

Prices remain undecided until customer research and cost data are available.

## Usage candidates

Prefer a small number of customer-meaningful meters:

- authorized connector synchronization volume;
- Context Bundles or governed context consumed;
- completed governed executions, excluding retries and failed internal attempts;
- AI consumption presented through a budget or credit abstraction rather than raw internal token multiplication.

Each meter needs an event contract, tenant/workspace identity, idempotency key, source timestamp, ingestion timestamp, correction policy, rating revision, and audit lineage. Measure first; activate charging only after reconciliation proves the meter.

## Provider routes

| Route | Appropriate use | Architectural caution |
| --- | --- | --- |
| Stripe Billing with Metronome | Global self-serve or complex usage, credits, commits, and ramp schedules | Confirm current account, geography, tax, and commercial eligibility; keep provider-specific rating behind an adapter |
| Razorpay Subscriptions or Recurring Payments | India-oriented recurring collection and locally relevant payment methods | Confirm the exact recurring model and mandate behavior for each payment method before launch |
| Subscription orchestration such as Chargebee | Multiple plans, providers, complex dunning, or finance-led subscription operations | Adds another system of record; define canonical ownership and reconciliation |
| Merchant of record such as Paddle | A deliberate choice to outsource parts of global indirect-tax and payment operations | Evaluate product approval, data, payout, pricing control, and exit portability |
| Accounting-led enterprise invoicing | Annual contracts, purchase orders, bank transfers, and manual collections | Never mark an invoice paid or entitlement active from a manually entered browser state |

Provider capabilities and eligibility change. Verify them against current official documentation at implementation time. Stripe's current usage-based guide positions Metronome as the starting point for new integrations, while retaining basic Meters for existing integrations: https://docs.stripe.com/billing/subscriptions/usage-based. Razorpay documents plans, fixed and usage-based models, add-ons, trials, upgrades, pauses, and webhooks: https://razorpay.com/docs/payments/subscriptions/.

## Recommended implementation sequence

1. Create a provider-neutral billing contract and canonical subscription, invoice, usage, credit, and entitlement states.
2. Build tenant-scoped metering with replay and reconciliation, but keep it non-billable until accuracy is proven.
3. Integrate one provider route for the first target segment; do not launch multiple processors without demonstrated demand.
4. Verify signed webhooks, event storage, idempotency, out-of-order handling, dunning, proration, cancellation, and entitlement readback.
5. Connect the Billing and Usage console to authoritative reads and clearly label pending or unavailable provider evidence.
6. Add annual invoicing and then evaluate a second provider or merchant of record from measured customer demand.

## Required state separation

- **Observed usage:** measured operational work.
- **Rated usage:** priced under a specific commercial revision.
- **Invoiced:** issued to the customer.
- **Collected:** authoritative payment confirmation.
- **Entitled:** access derived from verified subscription and policy state.
- **Reconciled:** provider and internal records match.

None of these states implies the next one automatically.
