# Triage Documentation Reconciliation — SpineWorkspace / SpineWorkspace

**Status:** CANONICAL RECONCILIATION TARGET
**Date:** 2026-08-24

## Canonical doctrine

**Triage classifies. Governance decides. The Pipeline promotes. Spine owns organizational memory. Twin consumes the governed result.**

## Existing sources reviewed

| Source                                                               | Current role                        | Status under v3.1                                                                    |
| -------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------ |
| `services/iw-agent-runtime/src/agents/triage-agent.ts`               | Runtime intake/classification       | Retain; align output with candidate/staging semantics                                |
| `services/intelligence/src/agents/specialized/triage.ts`             | Cognitive triage                    | Retain; remove `AUTO_APPROVE` as an authority outcome                                |
| `services/intelligence/src/workflows/triage-workflow.ts`             | Durable triage workflow             | Refactor; remove direct auto-promotion and direct multi-store canonical writes       |
| `services/knowledge/src/triage-bot.ts`                               | AI extraction + Slack review        | Retain as extraction adapter; all outputs remain pending candidates                  |
| `apps/web/public/docs/ip/tech/FLOW_C_AI_MEMORY_AND_TRIAGE.md`        | Flow C doctrine                     | Update to operational sandbox → triage → staging → governance → promotion            |
| `apps/web/public/docs/ip/tech/TRIAGE_BOT_SPEC.md`                    | Older institutional-memory doctrine | Retain only as historical source; supersede its direct-writer/auto-approve semantics |
| `sql-migrations/058_triage_approval_status.sql`                      | Approval state                      | Retain; it already matches the required review state model                           |
| `apps/web/public/docs/domains/platform/sql/memory/memory_triage.sql` | Memory triage schema                | Reconcile against the canonical staging contract                                     |

## Deprecated terminology

`Book of Projects` is legacy terminology. The canonical term is **Organizational Memory**.

`Triage Bot is the sole writer` is deprecated and replaced with:

> Triage is the cognitive intake/staging boundary; the governed promotion path is the sole publisher of canonical Organizational Memory.

`AUTO_APPROVE` is deprecated for organizational-memory promotion.

## Canonical data flow

```text
Source / User / Twin / Agent
        ↓
Operational Sandbox / Flow C Intake
        ↓
Triage
        ↓
Candidate + Evidence + Classification + Provenance
        ↓
Staging
        ↓
Governance / Human Review
   ┌────┼───────────┐
 reject defer      approve
   │      │           │
   ▼      ▼           ▼
terminal pending    Pipeline Promotion
                       ↓
                Organizational Memory
                       ↓
               Index / Projection
                       ↓
                   Twin / User
```

## Canonical write authority

Only the governed promotion path may publish organizational memory. Triage may write its own operational/staging state but cannot write canonical truth.

## Acceptance tests

1. AI-generated candidate is visible in staging.
2. Candidate is not visible to governed Organizational Memory queries while pending.
3. Reject leaves no published memory.
4. Defer leaves no published memory and can return to review.
5. Approve records approver identity/time and triggers exactly one promotion.
6. Promotion creates provenance/lineage and an outbox event.
7. Search/index receives only published memory.
8. Twin reads published memory through bounded context projection, not raw canonical storage.
9. Canonical direct writes from Triage are impossible through runtime credentials/bindings.
10. Reconciliation confirms the published record is retrievable after promotion.
