---
name: payment-analysis
description: Analyze SaaS payments, pricing value metrics, subscriptions, hybrid and usage-based billing, prepaid credits, add-ons, enterprise invoicing, and payment-provider routes. Use for payment analysis, monetization design, billing model selection, plan packaging, dunning and entitlement implications, or comparing Stripe, Razorpay, billing orchestration, and merchant-of-record options.
---

# Payment analysis

## Separate the decision layers

1. **Value metric:** what the customer pays for.
2. **Packaging:** what each plan includes.
3. **Price point:** the tested commercial number.
4. **Billing:** rating, proration, credits, invoicing, tax, and collections.
5. **Payment:** provider, method, mandate, webhook, and settlement.
6. **Entitlement:** what the verified subscription permits in a tenant/workspace.

Never let a checkout response, browser state, or AI proposal grant access directly.

## Workflow

1. Record customer segment, geography, sales motion, contract size, usage variability, serving-cost drivers, and predictability needs. Mark unknowns.
2. Read [references/billing-models.md](references/billing-models.md) and compare feasible models. Start with value metric, then packaging, then price research.
3. Read [references/spine-recommendation.md](references/spine-recommendation.md) for Spine Workspace-specific packaging and provider routes.
4. Evaluate invoice predictability, expansion, cost alignment, gaming risk, implementation effort, failure recovery, and customer understanding.
5. Define canonical states for measured, rated, invoiced, paid, past due, credited, and reconciled. Keep them distinct.
6. Specify provider webhooks, signature verification, idempotency, tenant mapping, entitlement projection, dunning, and reconciliation.
7. Output a recommendation, rejected alternatives, assumptions, validation experiments, and implementation sequence. Do not invent price points.

## Guardrails

Use official provider documentation for current capabilities. Keep card and bank details with the payment provider. Treat tax, legal, and accounting decisions as specialist-reviewed requirements. Do not claim a provider is connected, a subscription is active, or a payment is collected without authoritative evidence.
