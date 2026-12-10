---
name: billing-operations
description: Implement and audit Spine subscription lifecycle, usage rating, invoices, payment webhooks, entitlements, dunning, proration, credits, refunds, and reconciliation. Use for billing service architecture, payment state synchronization, invoice disputes, subscription changes, or Billing and Usage console behavior.
---

# Billing operations

## Canonical flow

Provider event → signature verification → immutable event store → subscription projection → entitlement projection → One Access → independent reconciliation.

## Workflow

1. Bind every customer and subscription to the authoritative tenant and workspace; reject ambiguous mappings.
2. Verify provider signatures and enforce event idempotency, ordering tolerance, replay, and an audit trail.
3. Separate usage measurement, rating, invoice issuance, payment collection, credit, and settlement states.
4. Apply plan changes through explicit effective times, proration rules, and immutable commercial terms.
5. Model trials, active, grace, past due, paused, canceled, and unpaid states without silently widening access.
6. Reconcile provider records with internal invoices and entitlements; surface mismatches for review.
7. Require approval for manual entitlement overrides and record owner, reason, expiry, and readback.

## Security and UX

Store provider references, not raw payment credentials. Show users the authoritative invoice and entitlement state, pending changes, and unavailable evidence. A sample Billing screen is not a payment integration.
