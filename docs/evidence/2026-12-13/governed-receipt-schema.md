# Separate governed receipt storage

Draft PR #7, `SpineInnovTech/spineworkspace-live-1` (repository ID `1490594429`). Baseline: `f4f48493b179124ff86b85f1e51e5980b08da34c`. This slice preserves onboarding storage and the external receipt DTO while removing governed execution's dependency on an unrelated onboarding foreign key. It does not authorize a deployment or shared-database migration.

## Identifier and reader audit

Onboarding and governed plans use separate globally primary-keyed `plan_hash` columns (VARCHAR96), with tenant/workspace IDs (VARCHAR64). Sharing a SHA-256 format does not give them shared ownership. The onboarding freeze hashes `spine-onboarding-plan.v1` and normalized scope/input; its store reads/writes plans and provisioning forwards the frozen reference. No current direct onboarding receipt reader/writer was found, but historical/external consumers and the exported schema remain supported.

MySQL's existing `execution_receipts.plan_hash` references `onboarding_plans`. PostgreSQL's legacy receipt table has native evidence but no parent FK. Both old tables, exports, data and historical SQL remain unchanged. Governed REST services and the direct Cloudflare adapter move to `governed_execution_receipts`; no legacy receipt is silently imported or reinterpreted.

The new table keeps a global receipt ID, scoped plan/idempotency uniqueness, native server-owned evidence and millisecond timestamps. A composite tenant/workspace/plan FK references an additive unique index on governed plans. Deletes and updates are RESTRICT. These constraints tie receipts to the plan's scope; they do not add tenant-registry FKs to the existing plan contract. Mandatory scoped store reads/writes check saved-plan ownership first and preserve the external receipt DTO. Foreign-key comparisons follow existing column collation; application reads also enforce exact signed tenant/workspace values. Collation aliases are filtered from scoped lists and bindings; a receipt whose stored scope differs exactly is quarantined. Receipt lists require both receipt and parent-plan scopes to match exactly, so querying under a persisted alias cannot recover that quarantined row. Signed identifiers are not normalized. The public MCP contract remains 29 tools.

## Legacy handling

A legacy receipt matching an owned governed plan produces `legacy_governed_receipt_requires_review`, even when a new receipt exists. The hold applies to get/put/list/claim. Foreign scopes receive plan-not-found without learning about legacy history. New-table absence and provider-controlled legacy evidence cannot authorize redispatch. New schema availability is required before claiming or dispatching. No automatic backfill, dual write, fabricated onboarding parent or constraint removal is introduced.

## Migration and rollback

MySQL migration `0008_governed_execution_receipts.sql` adds only the parent index and new table. The authoritative runner and Docker probe inventory include it. A per-database migration lock serializes replay. INFORMATION_SCHEMA validation rejects conflicting columns, indexes, engine, collation or scoped FK rather than silently declaring success after CREATE IF NOT EXISTS. MySQL DDL implicitly commits: interrupted application can leave additive objects in place; replay and validation recover it. No destructive down migration or atomic DDL rollback is claimed. InnoDB data-transaction rollback is a separate property.

PostgreSQL receives an additive migration in its actual Drizzle journal. A pre-existing snapshot metadata chain pointed `0003.prevId` at the zero root; correcting it to the verified predecessor permits generation. Historical SQL remains unchanged. Existing unrelated PostgreSQL journal/snapshot omissions are not silently repaired: `billing_audit_events`, `billing_customers`, `billing_entitlements`, `billing_invoices`, `billing_provider_events`, `billing_subscriptions`, `marketplace_listings` and `tenant_installations` are declared by the prior snapshot but missing from the historical journal. No PostgreSQL engine proof is claimed.

Rollback requires stopping governed dispatch, retaining both tables and all plan/claim state, and reviewing pending or ambiguous executions. Exact pre-slice binary `f4f4849` does not read new receipts. Retained executing claims can prevent redispatch, but that binary cannot recover new receipts; earlier pre-claim binaries are not supported rollback targets. Do not run mixed old/new governed writers or reset claims. Onboarding compatibility is preserved independently. Resume only with a schema-aware reviewed binary and resolved legacy holds.

## Real-engine findings and fixes

The disposable MySQL run exposed two failures hidden by the compatibility fixtures. MySQL's whole-second organization-memory timestamp rounds fractional input, while the existing event hash floors to seconds. New SQL writes now store the same normalized timestamp used by that hash, preserving the historical `planHash` algorithm, approved-plan reference and existing rows. Invalid historical provenance is not silently repaired. Tests exercise fractions at and above .500 seconds and second rollover.

The legacy receipt table uses `utf8mb4_unicode_ci`, while governed plans inherit the database default. A cross-table comparison needs explicit legacy comparison semantics; no existing column or collation is rewritten. Final native results below determine whether the fixed join and timestamp behavior passed.

## Verification scope

Tested source: `49fc69a26536ab641e68b2d47274a5e2ade4b7f5`, Node 22.24.0 / pnpm 9.15.9. Final evidence/taskboard changes are documentation only. Full root build passed at `efe5ff4`; database and Platform rebuilt after the final fixes. Root regression: **759 passed, 0 failed, 5 skipped**. The five gated MySQL tests were run separately against the real engine below. This is root-script coverage, not all-repository coverage. Separate focused checks passed: 13 schema/database contracts, 21 governed-store tests, 27 memory/provenance tests and 37 route integration tests; these overlap the root suite and must not be summed. PostgreSQL generation reports no schema drift, without engine validation. The external receipt DTO, 29-tool public MCP file and 11 protected legacy artifacts are unchanged; all 58 SBOM checksums and three release profiles validate.

```sh
pnpm build
pnpm --filter @spineworkspace/database build
pnpm --filter @spineworkspace/platform build
pnpm test
node tests/governed-receipt-mysql.mjs --run --bridge-network
node tools/release.mjs --check
```

**Verified real MySQL:** local run `mxl5gbwn5ca14f98`, 2026-12-13 01:12:56–01:13:30 UTC, MySQL Community Server **8.4.13 / InnoDB**, exit 0. Image `mysql@sha256:32e5836cf9530d670b55a27114f647c7d6bca27efacb87b47f83b41e7362c378`. Container ID `7dbae08200410cf70e14ef799232a23814f95fd36b759554955e259631e85245`; temporary endpoint `127.0.0.1:32772`.

| Check | Observed result |
| --- | --- |
| Migration and replay | Injected interruption after the parent index left that index present after ROLLBACK and the child table absent. Actual source migrator applied and reapplied 0001–0008, **44 statements each**, with schema validation passing. |
| Legacy preservation | Original onboarding plan, receipt and `execution_plan_fk` remained identical. Old hash collation was `utf8mb4_unicode_ci`; governed plan/new receipt hashes were `utf8mb4_0900_ai_ci`. The corrected listing returned the intended legacy hold. |
| Constraints and data rollback | Orphan/wrong-scope FK and duplicate plan/idempotency rejected; different-scope idempotency accepted; parent update/delete restricted; native evidence and millisecond precision preserved. Explicit InnoDB transaction rollback removed inserted plan/receipt data. |
| Actual application entry point | **5 passed, 0 failed, 0 skipped** through Hono routes, signed fixture JWT/JWKS, loopback synthetic MCP, real MySQL execution and organization-memory stores. First approval/readback, concurrent approvals dispatching once, adapter reopen/replay, cross-tenant/workspace/case denial, stored alias quarantine, caller-owned transaction rollback and legacy 409 all passed. A deterministic .999 timestamp retained valid provenance and replay. |
| Restart | Restarted only the owned MySQL container; same server UUID, plans/legacy data and **5 governed receipts, 11 journal events, 8 memory events** remained identical. This is database restart persistence, not a live provider crash guarantee. |
| Bounded binary rollback | Exact previous adapter `f4f4849` could not read the new receipt. Its retained executing claim could not be reset or reclaimed. This does not establish mixed-binary compatibility. |
| Cleanup | Exact labelled container, network and volume were absent; temporary credentials removed. The image remains an inert local cache. |

The private fixture manifest bound the endpoint and generated credentials; the public server key was pinned from the owned container, without automatic key retrieval. This daemon did not publish internal-network ports, so the final attempt used a fresh ordinary bridge with loopback-only publication. Docker egress restriction and TLS are not claimed for this disposable fixture. No shared/live database or existing environment data was accessed.

The committed [run summary](governed-receipt-mysql/summary.json), [redacted commands](governed-receipt-mysql/commands.json) and [API results](governed-receipt-mysql/api-tests.json) contain the final native proof. The local evidence archive also contains source checksums, build/regression logs, pre-fix failures and all six earlier failed attempts. Four attempts failed during Docker/network/key setup; two reached MySQL and exposed the application failures corrected above. The original legacy SELECT driver's errno was not captured; the actual differing collations and successful corrected listing are verified. An independent final audit confirmed all 21 owned Docker resources and seven temporary credential directories absent across the seven attempts. Migration advisory-lock contention, PostgreSQL engine behavior, deployment-specific data/collations, cross-database atomicity and provider exactly-once behavior remain unverified. Synthetic identity/provider responses do not establish live customer readiness.

Local MySQL validation does not replace the GitHub Actions Docker smoke milestone. Owner action remains: inspect the known zero-job startup annotation, apply both reviewed workflow patches on PR #7 using existing workflow-write access, and obtain exact-SHA Compose migration/readiness/cleanup evidence. No workflow is dispatched or rerun. Deployment-specific schema/collation and legacy collisions require review before any authorized live migration. Independent identity/current membership, interactive approval authority, org-owned provider binding, provider write/readback/reconciliation and live Workbench refresh remain unverified. Netlify stays the separate frontend lane; no old environment, production, DNS, billing or Terraform changes are part of this slice.
