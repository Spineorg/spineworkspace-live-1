# Governed readback, approval provenance and recovery

Scope: draft PR #7 in `SpineInnovTech/spineworkspace-live-1`, repository ID `1490594429`, stacked on unchanged draft PR #6. This extends the [integrated repository knowledge proof](platform-integrated-flow.md). No workflow was launched, provider activated, migration applied, resource purchased, or deployment/merge performed.

## Required operation assertions

The shared validator is used by the actual governed execution service and direct Cloudflare adapter. It rejects missing or extra expectation keys, malformed objects/arrays, explicit error/partial/incomplete/denied envelopes, sample evidence outside the explicit development fixture path, and mismatched target identity. Presence of all required fields establishes these assertions only; it does not establish an undocumented provider completeness guarantee.

| Operation | Required frozen assertions and independent readback |
| --- | --- |
| `connector.binding.suspend` | Exactly `{state:"suspended"}`; own readback `id` equals the frozen `accountId` or binding ID, and own state equals `suspended`. |
| `connector.binding.activate` | Exactly `{state:"enabled"}` plus a frozen nonblank listing ID; readback ID is the binding ID and state is `enabled`. |
| `marketplace.connection.publish` | Exactly published state and SHA-256 manifest checksum; frozen listing ID, provider ID, version, manifest and checksum all match registry readback. |
| `cloudflare.worker.subdomain.set` | Frozen script name and boolean `enabled`; independent response contains the same boolean. |
| `cloudflare.pages.deployment.retry` / `.rollback` | Frozen project/source deployment/action agree; mutation and independent GET each contain an explicit, matching deployment ID. Empty responses cannot fall back to the requested ID. This proves identity only; a queued deployment is not build success or an active rollback. |
| `account.health.update` | **Blocked:** source contains no reviewed operation-specific provider response/required-assertion contract. Preparation fails before dispatch. |

Preparation forwards the authenticated request and frozen tenant/workspace/binding/operation/payload in the existing MCP input object. This adapter requires a canonical SHA-256 plan reference and preserves the saved proposal on identical preparation replay. Non-preview dispatch requires the binding's exact capability and rejects sample authorization. No public MCP tool or public tool schema changes: the contract remains 29.

An execution acknowledgement must explicitly bind the same plan hash, `dispatched:true`, and `state:"executed_unverified"`, without error, partial or forbidden sample markers. These are the existing local adapter fixture semantics, not a claimed guarantee of any live provider. The current public MCP approval implementation returns interactive human approval pending (or development approval without dispatch); those responses now stop before registry writes or readback. Wiring a real human-approved dispatch adapter remains a release gate.

## Distinct immutable references

Receipt `planHash` remains the immutable approved execution reference. Governed memory events now explicitly carry `approvedPlanHash`, and projections retain it alongside the store-generated `eventHash` and stable `originEventId`. For new memory writes the legacy `planHash` field remains the old store-generated event digest; historical values (including fixture labels) remain unchanged. It is not the approved plan reference. Historical rows do not acquire inferred approval provenance.

A versioned, reserved metadata envelope in the existing JSON payload preserves new fields through both MySQL and PostgreSQL adapters; it is stripped from the public payload and verified on reads. Caller-supplied reserved metadata, `eventHash` or `originEventId`, conflicting replay and tampering fail closed; the explicit server-supplied `approvedPlanHash` is accepted intentionally. Event hashes bind tenant/workspace, event identity/revision, approval reference, origin and content. Only the new `eventHash` normalizes `occurredAt` to whole-second precision to match the existing MySQL column. The governed recovery event uses receipt creation after the claim and before dispatch as its stable operation audit time, not readback completion or event insertion time.

## Smallest recovery contract

1. Approve/reject can transition only a proposal. The existing governed-plan row supports an atomic, scoped `approved → executing` claim. Only its winner may dispatch.
2. Persist the initial execution receipt before the provider call. An absent acknowledgement after a crash/timeout is ambiguous. The claim is not released, and retry does not dispatch again; it returns an explicit pending/unknown/recovery-required result.
3. Persist provider acknowledgement, then independently read. Failed reads may be retried without another write. Valid readback is stored as `verifying_readback` before projection.
4. The existing organization-memory event primary key supports `appendEventOnce`: a deterministic scoped origin and immutable semantic comparison return the same event on replay, including duplicate-key races. Reusing the same scoped origin with different immutable event content fails; different origins are permitted.
5. Save the projection journal and finally mark the receipt reconciled. Replays repair missing local projection work from the persisted verified observation. Atomic protected receipt updates prevent delayed mismatches or executing writes from replacing verified/reconciled proof; callers use the authoritative returned checkpoint.

This is a durable local claim and resumable local reconciliation contract, **not provider exactly-once execution** or a cross-database transaction/outbox. The direct Cloudflare path also claims once; uncertain direct executions require operator recovery, with no blind retry. Broader outbox scheduling, provider idempotency/status lookup, durable knowledge workers and live multi-process database behavior remain separate gates.

## Validation scope

Production source: `b6c8b6543aa4757873c222d5cee4e2214770a205`. Regression source: `f0bb74db3997ddcd9da253c5da03662a33fce09a` (the only later code difference removes two obsolete source-string checks in `tests/replit.test.mjs`; actual execution ordering is covered by integration tests). Documentation-only commits follow validation. Runtime: Node 22.24.0 / pnpm 9.15.9.

| Check | Result |
| --- | --- |
| `pnpm run build` | Passed. Existing root build selectors cover 57 scoped projects; this is not an all-repository target claim. |
| `pnpm --filter @spineworkspace/platform build` | Passed again after the final outer-envelope correction, proving the final affected application bundle. |
| `pnpm run test` | **732 passed, 0 failed, 0 skipped**, exit 0. Platform 306; Payment 6; MCP Vitest 202; Execution 2; root Node groups 216 (including 21 MCP transport/knowledge/browser tests). |
| Actual governed route suite | 33 passed, including two file-backed SQL compatibility-driver reopen cases and stale rejection/approval race. Included in root regression. |
| Readback helper + Cloudflare adapter | 79 passed, including outer error/partial/sample envelope faults. Included in root regression. |
| Organization-memory provenance | 14 passed; actual memory integration plus mocked MySQL/PostgreSQL driver/JSON round trips. Included in root regression. |
| Durable governed-store fixture | 9 passed; file-backed SQL claim/checkpoint/restart and receipt identity tests. Included in root regression. |
| Release profiles / SBOM / public MCP | All three release profiles verified; all 58 manifest checksums match. Public tool contract is byte-identical to `66163b3`, exactly 29 tools. |

The first root regression stopped on two old string assertions requiring `reconciled` to be written immediately after readback. Those assertions encoded the unsafe previous ordering; they were retired in favor of the actual route crash/recovery tests, and the root suite was rerun. The initial failed log is retained. No build or dependency change was needed. The previous Knowledge-only 170-test result and omitted shared-package failures are historical evidence, not newly rerun or all-repository coverage.

Raw commands, logs, source checksums and independent review are retained in `/workspace/execution-gates-evidence` and its task deliverable archive.

Local integration uses actual Hono routes, locally signed JWT/JWKS, the actual loopback HTTP MCP adapter and synthetic records. This is not independent external identity, actual customer approval or a live provider write. Durable restart tests run the actual Drizzle MySQL adapter's SQL through a file-backed SQLite test driver; SQL dialect translation is explicit fixture code. Organization projection integration uses the isolated memory fixture; MySQL/PostgreSQL organization-memory provenance round trips use mocked Drizzle/driver fixtures and JSON serialization; they do not execute either SQL engine or the real query pipeline. None counts as a real MySQL/PostgreSQL runtime, migration, Docker or GitHub Actions pass.

## Exact release prerequisites

- **MySQL schema decision:** `execution_receipts.plan_hash` currently references active `onboarding_plans`, while governed actions are stored in `governed_action_plans`. A governed receipt fails that foreign key under the current schema. Review a separate governed receipt table or an explicit shared-plan migration that preserves onboarding consumers; do not silently drop/retarget the FK. Then prove migrations and these adapter transitions on disposable real MySQL. PostgreSQL concurrency and persistence need its own real database proof if selected.
- **Owner-only GitHub Actions:** the previously observed PR #6 run [49033035833](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49033035833) and PR #7 run [49036209120](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49036209120) failed startup with zero jobs on older SHAs. They were not rerun or treated as results for this change. Owner inspects the startup annotation and, using existing workflow-write authorization, reviews/applies both `docs/ci/docker-smoke-workflow.patch` and `docs/ci/knowledge-checkout-workflow.patch` on PR #7. [Exact owner branch commands](../../knowledge/repository-flow.md). Capture exact-SHA runner URL, real migrations/readiness and cleanup; no merge to force a run.
- **Live authority and provider wiring:** current independent identity/membership and approver authority; exact org-owned connector/custody/ACL scope; an interactive human approval receipt bound to immutable plan; a compatible dispatch acknowledgement and independent provider read contract; explicit synthetic non-production authorization. Provider plan binding to the complete context must be independently attested, not inferred from a returned digest.
- **Remaining runtime gates:** actual Fabric binary write/readback, cross-host reconciliation, Workbench refresh from a live persisted receipt, domain-registry and Cloudflare resource/binding decisions. Netlify remains a separately authorized isolated frontend preview lane. Full source backfill/webhook/worker activation and curated NotebookLM reader output remain separately scoped.

Keep both PRs draft and unmerged. There is no live-readiness claim.
