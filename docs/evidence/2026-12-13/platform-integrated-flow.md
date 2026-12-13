# Integrated Platform flow and release verification

Repository: `SpineInnovTech/spineworkspace-live-1` (ID `1490594429`). Tested source SHA: **`8b3a989828b69809f41082ceb2df0a6cec1153f6`**, branch `feat/knowledge-sync-slice-20261212`, draft PR #7 stacked on draft PR #6. Subsequent documentation-only commits record these results. PR #6 remains at `9ae08f4083caa22232090d6f92ca224ba93edf27`; main remains at `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`.

## Verified integrated behavior

The actual read-only Git adapter reads the committed synthetic document `tests/fixtures/knowledge/repository-document.md` at `073fdfd122323a63e11cc72ef6b08d809e9d6b2b`, through a registered source and the real Platform ingestion route. The source contains invented product context, not customer data. Independent Git-object readback records:

- Blob: `b4ce937fb9b8d20ca3242334c7d5f985ee1e7275`.
- Content SHA-256: `ccf63509f714468ecde374fc6efea17a1f594772260e2dcf06633f1a78a0cd06`; 962 bytes.
- Declared history: 36 first-parent positions ending at the pinned commit; one allowlisted Markdown path. This is not all branches or all historical knowledge.

`services/mcp-connector/test/knowledge-flow.test.ts` starts three real loopback HTTP servers: ephemeral ES256 JWKS, Platform routes and the actual Node MCP app. It uses real signed-token verification, the official MCP SDK's initialize/list/call transport, the same first-party client used by Workbench, the repository adapter and the file-backed versioned store. Neither fetch nor the MCP authenticator is mocked. Current membership and approval custody are explicit server-owned fixtures, not live identity evidence.

The test demonstrates pending ingestion stays unreadable; a receipt bound to exact commit/blob/content/scope/ACL/category permits the record; reopened storage preserves versions/checkpoint; overlap replay deduplicates; all four existing knowledge tools return the same revision/provenance as the Platform client; foreign tenant, missing scope, expired token and forged signature fail; current membership revocation and a higher-revision publication revocation remove access. All **29 public MCP tools and their schemas remain unchanged**.

`knowledge-workbench-browser.test.ts` uses existing headless Chromium with an isolated profile and loopback-only access. It renders the actual Knowledge panel and first-party client against the shared Platform read route. Refresh replaces revision 1 with revision 2, displays the excerpt indicator, then a membership denial removes the previous record content. This component test uses a synthetic token, membership and record adapter. Real Clerk login, externally hosted identity, a real ChatGPT account connection and live Workbench/provider reconciliation remain unverified.

Independent review found and fixed missing source-binding persistence and a route that could accept a page from a differently scoped adapter. Fingerprint/lineage now persist in all ingestion/reconciliation entry points; the route binds every page to the granted scope and frozen manifest. Current shortened snapshots fail with 409; bounded historical retry replay remains valid. Scope, revision, corrupted snapshot, failed commit and approval/revocation regression tests pass.

## Actionable blockers closed

| Fix | Evidence |
| --- | --- |
| Marketplace regression required absent `/spine-marketplace` checkout | Explicit `compile-bindings.mjs --check` verifies independently pinned committed projections and vendored rules. Existing catalog bytes are unchanged; regeneration still requires an explicitly authorized clean, pinned source checkout. Replit regression now passes. |
| Connector revoked/suspended after proposal could dispatch at approval | Shared lifecycle predicate rechecked before marking approval/dispatch. Both states reproduced the defect before the fix; regression proves no dispatch, receipt or journal update. |
| Empty expected state could reconcile vacuously | Empty assertions now produce readback failure, no canonical version and no memory/projection revision. Operation-specific required assertions remain a follow-up. |
| Preview helpers could select synthetic behavior in production | Shared preview predicate requires non-production and non-deployment. Route, transport, binding authorization and evidence labels use it; production/Replit bypass regressions pass. |

## Commands and results

Node **22.24.0**, pnpm **9.15.9**, existing Chromium. All commands ran in the isolated review checkout. The same frozen lockfile and dependencies were used; no package manifest, public MCP schema or active workflow file changed.

| Command | Result |
| --- | --- |
| `pnpm run build` | **Passed**, root workspace build and root frontend/API artifacts. Existing package selector exclusions and declared skip-build scripts remain; this is not a claim that every possible target was independently compiled. |
| `pnpm run test` | **580 passed, 0 failed, 0 skipped**. Includes Platform 163, Payment 6, MCP 202 Vitest + 21 Node (including real HTTP and Chromium), Execution 2, and other root Node contract/package checks. |
| `pnpm --filter @spineworkspace/knowledge run test --maxWorkers=1` | **170 passed, 0 failed, 0 skipped**, 12 files; separate from root's selected suites. |
| `pnpm --filter @spineworkspace/mcp-connector-service exec tsc --noEmit` | Passed; also covered by its root build. |
| `pnpm --filter @spineworkspace/platform exec tsc -p tsconfig.app.json --noEmit --incremental false` | Passed. |
| `node apps/platform/scripts/compile-bindings.mjs --check` | Passed; 1083/1082/1082 listings by profile. No catalog regeneration or provider readback. |
| `node tools/release.mjs --check` | Passed for development, Customer Zero and external profiles. |
| Read-only SBOM verification | All **58** component paths exactly match the application/service/package manifest inventory, and all SHA-256 manifest checksums match. |
| `pnpm audit --audit-level moderate` | Passed; one low advisory remains. |
| `RUN_DEPLOY=0 node tools/deploy.mjs --check` | Passed static plan check. No deployment hook ran. |
| Public-contract byte comparison; `git diff --check`; sequential owner patch checks in a temporary copy | Passed. |

**750 distinct tests passed across root and Knowledge suites.** Focused agent checks overlap these results and are not added again. Previous failures in omitted shared-package suites recorded in PR #6 were not all rerun or repaired; root regression success is not a claim of all-repository or live readiness. Bundle-size and Node SQLite experimental warnings remain.

The read-only SBOM check used this assertion for each component, plus exact inventory-set equality:

```python
assert component['checksum'] == 'sha256:' + hashlib.sha256(
    Path(component['path']).read_bytes()
).hexdigest()
```

Full commands, logs, test-count parser output, Git-object checksums and review notes are retained under `/workspace/platform-flow-evidence` and supplied as an evidence archive to the task owner.

## Failed runner and exact owner action

Actions and branch state were inspected once at the start of this continuation. Latest observed [PR #6 run 49033035833](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49033035833) at `9ae08f4` and [PR #7 run 49036209120](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49036209120) at `ff9f84f` both report **startup_failure with zero jobs**. These are observations of the prior heads, not CI results for the new tested source SHA. No rerun, merge, setting change, credential expansion or workflow publication was attempted. There is still **no real Docker smoke result**.

An owner must inspect the startup annotation in an authorized GitHub session and address that reported cause without assuming a billing or runner diagnosis. With existing workflow-write permission, apply PR #6's reviewed `docs/ci/docker-smoke-workflow.patch`, then this branch's `docs/ci/knowledge-checkout-workflow.patch`, on **`feat/knowledge-sync-slice-20261212`** for the integrated PR #7 proof. The second patch supplies full Git history required by the pinned-source integration test. [Exact owner commands](../../knowledge/repository-flow.md) preserve both PRs unmerged. Run the dedicated non-deploying verification and Docker smoke on the selected review SHA, retaining the runner URL, migrations, readiness and cleanup evidence. Do not merge to force a run or switch CI providers. Active workflow files remain unchanged here.

## Remaining gates

See the [release taskboard](platform-release-taskboard.md) for status and exact acceptance evidence. Live independent identity, current source ACLs, org-owned connector custody, approver authority, provider writes with independent readback, durable dispatch/reconciliation recovery, and live Workbench refresh remain blocked or unverified. The current cloud environment has no configured external sandbox identity or provider secret binding that authorizes those tests.

The normal routes remain closed until current membership and canonical storage/source adapters are deliberately wired. All eight historical backfill plans remain incomplete. The local first-parent adapter is a bounded implementation toward resumable backfill and event-driven updates; live webhook delivery and the durable worker are not activated. NotebookLM stays a separate curated reader projection, not the query backend. Netlify remains the separate frontend target; no preview site or production deployment was created. No old environment, actual customer data, live OAuth, provider activation, personal-account upload, DNS, billing or Terraform change occurred.
