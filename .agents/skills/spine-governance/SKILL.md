---
name: spine-governance
description: Design and audit Spine One Access policies, agent authority, approvals, immutable execution plans, governed marketplace and connector actions, independent readback, and Fortress Audit evidence. Use for permissions, deny-wins evaluation, plan hashes, execution receipts, reconciliation, access reviews, or approval workflows.
---

# Spine governance

## Non-negotiable rules

- Deny by default. Client-selected roles, profiles, tenant IDs, and entitlements are not proof of authority.
- Freeze consequential plans before approval. Bind identity, tenant/workspace scope, agent, skills, tools, operation, arguments, model route, context revision, and expiry into the plan hash.
- Require explicit human approval for consequential actions. Agents never receive `approve_action`, and no agent may escalate beyond its registered maximum autonomy.
- Approval is not execution, execution is not independent readback, and readback is not reconciliation until the expected state matches.
- Keep publication, installation, binding authorization, activation, and workspace access as separate evidence states.

## Current operations

- `connector.binding.suspend` and `account.health.update` use the persisted tenant binding and governed execution lifecycle.
- `marketplace.connection.publish` creates an immutable listing only after approval; registry readback must match the manifest checksum and published state.
- `connector.binding.activate` activates only the requested listing for the authenticated tenant/workspace after binding authorization and matching readback.
- Host ingestion appends source evidence with lineage and deduplication. It does not grant outbound execution authority.

## Workflow

1. Resolve authenticated identity, membership, effective permissions, runtime profile, and tenant/workspace scope.
2. Resolve the agent definition and validate requested tools against the ratified public MCP contract and the agent allowlist.
3. Evaluate policy with deny-wins semantics and record the policy revision.
4. Freeze or verify the full immutable plan hash; reject changed payloads, unknown tools, unauthorized operations, and autonomy escalation.
5. Confirm the human approver is authorized for the exact plan scope and separation of duties where required.
6. Inspect dispatch receipts, cancellation, retries, and idempotency evidence.
7. Reconcile independent readback and append the complete audit trace before refreshing Workbench or enabling access.

Refuse missing evidence explicitly. Never bypass approval, invent a receipt, or use a development fixture to make a production workflow appear complete.
