# Repository document to Platform and MCP

This non-production flow reads a committed synthetic document from the authorized `SpineInnovTech/spineworkspace-live-1` checkout. It exercises the actual Platform routes, current-authority dependency, persistent fixture adapter, Node MCP HTTP server, official MCP SDK and first-party Workbench client. A separate headless Chromium test renders the actual Knowledge panel. Identity, approval custody and membership are fixtures; these results do not establish an external identity or live provider connection.

## Source and authority

The integration source is `tests/fixtures/knowledge/repository-document.md` at commit `073fdfd122323a63e11cc72ef6b08d809e9d6b2b`. It contains invented product context, no customer data. `tools/knowledge/repository-source.mjs` reads Git objects by immutable commit/blob IDs, checks the exact repository origin and pinned ref, and rejects shallow/partial history, unsafe paths, symlinks, invalid UTF-8 and oversized content. It never fetches, checks out another branch, executes a shell or reads worktree document contents. A matching origin string alone does not authorize a checkout: the server owner must register the already authorized repository and scope. The separate synthetic-Git constructor is for isolated adapter tests.

Server-owned source registration binds tenant, workspace, source ID, allowlisted Markdown paths, actor ACL, category and synchronizer actors. A request cannot provide a path, repository, tenant, raw document, ACL or publication approval. Current membership is checked before source observation and again before every page commit. A read grant alone is insufficient to synchronize a source.

The source adapter emits pending records unless a server-owned receipt exactly matches repository, path, commit, blob, content SHA-256, source scope, category and ACL. Receipt revisions are monotone within one source revision; a higher receipt revision can approve or revoke it. A null receipt means no new governed decision, not revocation of an earlier immutable approval. Failure to read a known authority must throw. Live approval custody and current source-ACL refresh still need an authorized adapter before activation.

## Actual entry points

| Entry point | Behavior |
| --- | --- |
| `POST /api/knowledge/sources/:sourceId/sync` | Body `{headSha,pageSize?,overlap?,maxPages?}`. Uses a registered immutable snapshot; commits bounded pages, receipts, source fingerprint, frozen lineage and checkpoint atomically. |
| `POST /api/knowledge/sources/:sourceId/reconcile` | Body `{headSha,positions}`. Re-observes bounded historical positions through the same source and governed receipt resolver; never accepts an approval decision in the request body. |
| `POST /api/knowledge/read` | Shared authorized read with `{tool,arguments}`. Default boot still has no current-membership/store adapters configured. |
| Existing `/api/v1/spine-network/tools/:name` gateway aliases | Same read service for `get_relevant_knowledge`, `get_decisions`, `get_permitted_memory`, `get_my_continuity`; no public tool or schema addition. |
| Embedded Workbench, “Knowledge available to you” | Existing session-token bridge, shared read endpoint, search and explicit Refresh. Knowledge fingerprint is independent of organization-memory revision. Denial/unavailability clears earlier content. |

The normal Platform boot selects no repository, synchronization actor, storage, provider or approval resolver. Synthetic configuration exists only in test composition. It is not enabled by preview/sample flags. Unknown/missing authority fails closed.

## Resume, history and event delivery

Positions enumerate the pinned branch's first-parent history, root to head. Every page includes the same configuration fingerprint and frozen commit lineage. Checkpoint state persists both; restarts, overlap and identical delivery are idempotent. Changed scope/configuration or divergent history fails. Direct ingestion and reconciliation also preserve lineage metadata. Page positions cannot exceed the frozen history. Older queued pages may be replayed safely; an interactive sync rejects a shortened current snapshot instead of advertising a rewound branch as current.

The durable test adapter writes a private temporary snapshot, syncs its contents and renames it atomically. It supports isolated single-process transactions and process-restart fixtures. It is not the production SQL or distributed-worker implementation. Retry/backoff/dead-letter mechanics remain in the shared sync core; the live queue, worker claims and verified webhook receiver are not wired.

**Coverage remains limited:** first-parent history only; exact allowlisted Markdown paths only; renames are deletion/addition when both paths are allowed; other branches and second-parent commits are gaps. A snapshot's `snapshotComplete` covers this declared scope only. It does not complete the [eight-source historical manifest](backfill-manifest.example.json), whose plans remain incomplete. Full historical backfill with explicit source gaps and an event-driven handoff remains the target. Periodic reconciliation is a safety net. No scheduled personal NotebookLM upload is introduced; curated Drive/NotebookLM remains a separately authorized reader projection.

## Reproduction and runner requirements

Use Node 22 and pnpm 9.15.9 in a complete authorized Git checkout. The actual-repository test deliberately fails on a shallow/archive checkout rather than pretending to have immutable history.

```sh
pnpm --filter @spineworkspace/knowledge run test --maxWorkers=1
pnpm --filter @spineworkspace/platform exec vitest run api/repository-sync.test.ts --maxWorkers=1
pnpm --filter @spineworkspace/mcp-connector-service exec tsx --test test/knowledge-flow.test.ts test/knowledge-workbench-browser.test.ts
```

The browser test uses an existing Chromium binary (`CHROMIUM_PATH`, otherwise `/usr/bin/chromium`), an isolated temporary profile and loopback-only network access. It explicitly reports a skip if no binary exists. It does not use a signed-in user browser or exercise real Clerk login.

Active GitHub workflow files remain untouched. After addressing the recorded zero-job startup failure, an owner with existing workflow-write authorization must apply PR #6's `docs/ci/docker-smoke-workflow.patch`, then `docs/ci/knowledge-checkout-workflow.patch` for `fetch-depth: 0`. Both patches were checked sequentially in an isolated temporary copy. This is a reviewable owner action, not a credential-expansion request or permission workaround. Do not merge to force a run. GitHub Actions remains the runner lane; Netlify remains the separate frontend target.

For this integrated proof, apply both patches on **`feat/knowledge-sync-slice-20261212`** (PR #7), not an unrelated environment or checkout. The older smoke runbook's PR #6 branch commands apply only when verifying that earlier branch. With the PR #7 branch selected in the authorized repository:

```sh
git apply --check docs/ci/docker-smoke-workflow.patch
git apply docs/ci/docker-smoke-workflow.patch
git apply --check docs/ci/knowledge-checkout-workflow.patch
git apply docs/ci/knowledge-checkout-workflow.patch
git diff -- .github/workflows/ci.yml .github/workflows/docker-smoke.yml
git add .github/workflows/ci.yml .github/workflows/docker-smoke.yml
git commit -m "Enable reviewed non-production verification for repository flow"
git push origin HEAD:feat/knowledge-sync-slice-20261212
```

Keep both PRs unmerged. Capture the new exact SHA and job results. If startup still yields zero jobs, capture the diagnostic and stop rather than retrying or changing credentials/providers.
