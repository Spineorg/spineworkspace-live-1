---
name: capability-proof
description: "Prove a capability through the complete governed execution chain with binding, approval, independent readback, reconciliation, and audit evidence."
---

# Capability Proof

A registered tool or declared route is not a proven capability. Proof must demonstrate the complete chain without collapsing declared, observed, executed, read-back, and reconciled states.

## Required chain

```text
Capability intent
→ authorized host-managed or managed-provider binding
→ frozen proposal and planHash
→ explicit human approval
→ provider execution
→ independent provider readback
→ reconciliation and audit
→ authorized projection refresh
```

## Verification sequence

1. Resolve semantic discovery before execution. Discovery alone grants no eligibility or authorization.
2. Prefer an existing host-controlled capability, then a managed provider, then a native adapter. Never create a duplicate integration merely to make a test easier.
3. Confirm tenant/workspace, actor, binding lifecycle, scopes, and current health. Authorization denial is terminal and must not trigger a fallback.
4. Freeze the exact operation, normalized input, expected provider state, and planHash. Consequential actions require explicit human approval.
5. Execute only inside the authorized runtime. Credentials stay server-side and never enter URLs, logs, receipts, or client responses.
6. Read the provider independently. A provider acknowledgement is not a reconciled result.
7. Record reconciliation and audit evidence before refreshing an authorized projection. AI output never writes directly to canonical truth.

## Evidence standard

- Preserve the plan, approval, execution receipt, observation, reconciliation record, and correlation identity.
- Keep unavailable, mismatched, stale, synthetic, and unobserved states explicit.
- Do not claim a live capability from fixtures, catalog declarations, source tests, or a successful local mock.
- For `crm.account.update`, use the real chain harness for contract evidence, then separately prove the live provider path before calling it production-ready.
