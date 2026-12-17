# Triage Code Patch Plan

This file is intentionally implementation-specific and separate from the canonical architecture.

## A. `services/intelligence/src/agents/specialized/triage.ts`

Replace the governance action enum:

```ts
action: "STAGE_FOR_REVIEW" | "REJECT";
```

Do not allow the model to return `AUTO_APPROVE` for Organizational Memory.

Recommended final-state mapping:

```ts
let finalStatus = "pending_approval";
if (evaluation.governance.action === "REJECT") {
  finalStatus = "rejected";
}
```

The agent returns a candidate and reasoning, not authority.

## B. `services/intelligence/src/workflows/triage-workflow.ts`

Remove the branch that interprets `approved` as permission to write `org_memory`.

The durable workflow should:

1. execute Triage;
2. persist candidate/staging state;
3. route `pending_approval` to the review mechanism;
4. stop there until an explicit approval event exists;
5. on approval, invoke the governed promotion path;
6. publish an outbox event;
7. index the promoted memory.

The workflow must not directly write R2 + Postgres + D1 as its own canonical promotion transaction. That ownership belongs to the governed Pipeline promotion service.

## C. `services/iw-agent-runtime/src/agents/triage-agent.ts`

This runtime may maintain `triage_items` as operational state and emit `emitTriageInput`.

Required changes:

- derive tenant identity from authenticated runtime context;
- keep tenant-scoped triage state;
- treat `memory`/`signal` emission as candidate/evidence only;
- never publish canonical organizational memory;
- route governance decisions through the shared review/promotion contract.

## D. `services/knowledge/src/triage-bot.ts`

Keep extraction behavior but always create `approval_status = pending` candidates.

Slack is a review channel, not an authority bypass.

A Slack reaction must become a verified approval event bound to the triage item, tenant, principal and candidate version before promotion.

## E. `services/knowledge/src/index.ts`

Keep `PATCH /v1/knowledge/triage/:id` as the human decision boundary, but require:

- authenticated principal;
- tenant authority;
- optimistic/version check;
- approver identity/time;
- immutable decision audit;
- promotion event to Pipeline.

The endpoint itself should not become a second canonical writer.
