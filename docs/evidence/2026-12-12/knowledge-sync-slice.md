# Synthetic continuous knowledge sync verification

Verified source commit: `4b00167e8e93c8b7736c823a77de71e9fd78342a`, branch `feat/knowledge-sync-slice-20261212`, based on draft PR #6 at `9ae08f4083caa22232090d6f92ca224ba93edf27`. This report is a subsequent documentation-only commit. Main remains `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`; PR #6 and its workflow patch are preserved.

## Verified source results

Node **22.24.0**, pnpm **9.15.9**, frozen lockfile, synthetic fixtures only. No skipped tests in the three target suites.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile --ignore-scripts` | Passed; 59 workspace projects, cached packages |
| Prerequisite schema/capability/types bootstrap and 12 dependency-package builds | Passed |
| `pnpm --filter @spineworkspace/knowledge build` | Passed, including TypeScript |
| `pnpm --filter @spineworkspace/platform build` | Passed; Vite frontend and Node API bundle |
| `pnpm --filter @spineworkspace/mcp-connector-service build` | Passed, including TypeScript |
| `pnpm --filter @spineworkspace/knowledge run test --maxWorkers=1` | **158 passed**, 11 files |
| `pnpm --filter @spineworkspace/platform run test --maxWorkers=1` | **149 passed**, 19 files |
| `pnpm --filter @spineworkspace/mcp-connector-service run test` | **202 Vitest + 19 Node tests passed**, including public contract parity/protocol/auth |
| Manifest validation, public-tool byte comparison and `git diff --check` | Passed; 8 source plans incomplete, exactly 29 unchanged public tools |

Total: **528 passed, zero failed** in these target suites, including **42 new tests** (14 sync, 9 read-boundary, 19 Platform/MCP integration). This is targeted source validation, not a fresh rerun of every repository package. Existing unrelated failures recorded in the PR #6 evidence remain unresolved. Builds emit bundle-size warnings; existing SQLite fixture tests emit Node experimental-feature warnings.

## What the tests demonstrate

- Immutable approved/pending/revoked/tombstone record revisions, source URLs/revision links, tenant/workspace/source partitioning, identical replay, conflicting event/revision refusal and late older-version history without rollback.
- Atomic page materialization, event receipts and high-water mark. Incomplete pages, gaps, wrong scope and invalid source positions fail. A fault immediately before file commit leaves records and checkpoint unchanged; replay succeeds afterward.
- Resume with overlap and late-event reconciliation without moving the high-water mark backward. Retry attempts, bounded exponential backoff, dead letters and successful retry removal survive reopening the file store. A separate Node 22 child process reads the committed record, receipt and checkpoint.
- Latest revision selection precedes approval, actor access and query filtering. Newer pending/revoked/deleted/inaccessible revisions suppress old approved content. Personal memory is owner-only; cross-tenant/workspace and unauthorized organization records are excluded.
- Platform `POST /api/knowledge/read` and the active Node MCP gateway alias share `SearchService.readVersioned`. An actual synthetic page is ingested, the store reopened, an overlapping revision applied, and all four existing tools return identical latest revisions/provenance through direct Platform and Node MCP `callTool` forwarding.
- Membership is resolved on each request; revocation blocks both paths. Request bodies/headers cannot override identity. Missing identity, current authority or store never becomes an empty success. Preview/sample switches cannot enable this endpoint. The production/default factory has no store or current-membership resolver wired.
- Independent review found and fixed ambiguous equal-revision snapshots. The schema, selector and file loader now reject duplicate record-version, receipt, checkpoint and retry keys, preventing an approved copy from hiding a conflicting revocation.

The Node file adapter is a private, atomic, single-process **fixture** with restart persistence. It is not a production database, distributed queue, webhook receiver, source-of-truth migration, or multi-process/power-loss guarantee. The endpoint returns at most 20 approved context excerpts (4,000 code units each, with `textTruncated`), provenance and a visible-snapshot fingerprint. It does not provide historical pagination, client delta cursors or full source export.

## Blocked / unwired gates and next action

1. Review this separate draft branch; do not merge PR #6 or this work to force CI. No workflow or production configuration is changed.
2. Wire a server-owned current tenant/workspace/actor membership and source-access resolver plus the reviewed canonical SQL/storage transaction adapter. Preserve Organization Base Spine and the existing Knowledge owner; select no inherited Cloudflare binding. Default reads remain closed until this exists.
3. Authorize the exact GitHub repository/ref/document source and minimal read/webhook permissions. Implement verified event ingress, immutable provider ordering, approval/ACL hydration, durable worker leasing/retry and deletion/revocation handling. No live provider adapter, webhook, credentials or broader scopes are enabled here.
4. Execute the [per-source historical manifest](../../knowledge/backfill-manifest.example.json): frozen history boundary, all pages, counts, ACLs, retained gaps and event handoff. All eight plans remain incomplete. Start with GitHub commits/document revisions; Vault sessions/decisions require their own source/consent/approval wiring later. Periodic reconciliation is a safety net, not the main delivery mechanism.
5. Prove authorized ChatGPT/other host identity and live source/Platform/MCP revision parity separately. No live host, provider or Docker proof is claimed. NotebookLM remains a human read projection of separately authorized curated Drive documents, never the query backend; no document upload occurred.
6. GitHub Actions remains a separate blocked gate. PR #6 head run [49032995813](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49032995813) was verified as `startup_failure` with zero jobs. The owner must inspect the startup annotation and apply the [reviewable workflow patch](../../ci/docker-smoke-workflow.patch) using existing workflow-write authorization, following the [smoke runbook](../../ci/GITHUB_DOCKER_SMOKE.md). Do not broaden credentials, merge to force a run, switch providers or repeat zero-job startup attempts.

No production deployment, live OAuth, DNS, billing, Terraform, customer data, old environment/resource access or external communication was used. Local logs are retained in `/workspace/knowledge-sync-evidence`; the parent task receives a downloadable evidence archive. Full source inventory and documented historical gaps are in [continuous-sync.md](../../knowledge/continuous-sync.md).
