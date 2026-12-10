---
name: spine-governance
description: Design and audit Spine One Access policies, approvals, immutable execution plans, governed actions, independent readback, and Fortress Audit evidence. Use for permissions, deny-wins evaluation, plan hashes, execution receipts, reconciliation, access reviews, or approval workflows.
---

# Spine governance

## Non-negotiable rules

- Deny by default. Client-selected roles, profiles, tenant IDs, and entitlements are not proof of authority.
- Freeze consequential plans before approval. Bind identity, scope, tools, arguments, context revision, and expiry into the plan hash.
- Require explicit human approval for consequential actions. Approval is not execution, and execution is not reconciliation.
- Compare provider readback independently before recording a verified outcome.

## Workflow

1. Resolve authenticated identity, membership, effective permissions, and tenant/workspace scope.
2. Evaluate policy with deny-wins semantics and record the policy revision.
3. Freeze or verify the immutable plan and its hash.
4. Confirm the approver is authorized and distinct where separation of duties applies.
5. Inspect dispatch receipts, cancellation, retries, and idempotency evidence.
6. Reconcile independent readback and append the complete audit trace.

Refuse missing evidence explicitly. Never bypass approval to make a workflow appear complete.
