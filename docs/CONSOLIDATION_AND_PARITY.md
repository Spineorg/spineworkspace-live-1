# Consolidation and parity report

Date: 2026-12-13. Branch: `claude/keen-dirac-amyutk`, which merges into `main`.

This report records how every branch was brought into one line of history. It also compares the result with two references:
- the user's architecture atlas ("Spine · Product and architecture guide", 12 December 2026, `spine-architecture-atlas-1212`);
- the predecessor repository `Spineorg/spineworkspace-live` at `85430ae`.

Live Cloudflare state was read on 2026-12-13 with GET requests only.

## 1. Outcome

- **One line of history.** All 11 branches are ancestors of this branch: `main`, the 5 already-merged branches, the 4 branches whose PRs were closed unmerged (#1, #2, #9, #10), and this branch. Each was merged with a merge commit, never a squash. After this merges, deleting the other branches loses nothing, and GitHub keeps `refs/pull/N/head` for every PR.
- **CI can run again.** The org requires actions pinned to full commit SHAs, and every job on `main` had stopped at "Set up job". All actions are now pinned. The repository identity now reads `Spineorg`, which fixes the one failing test.
- **One owner per surface.** Platform owns Service Management (section 3). The unused pre-consolidation Workbench copies are removed.
- **No secret was ever committed.** All 226 commits on every branch were scanned for GitHub, Atlassian, JWT, AWS, Slack, payment and private-key patterns. The only hit was a test asserting that no key exists.

## 2. Branch ledger

| Branch | PR | Disposition |
|---|---|---|
| `claude/busy-turing-0o9rkv` | #1 (closed unmerged) | **Merged.** Verbatim ports from `spineworkspace-live@85430ae` of the Workers production runs: gateway, tenants, dev-mcp, integration-management-mcp, webhook-ingress with the webhooks kernel, and the mcp-connector Worker. Also Service Management, and the deploy-safety tests that stop a bare deploy from replacing a live Worker or claiming a live hostname. |
| `codex/platform-auth-runtime-1212` | #2 (closed unmerged) | **Merged.** Clerk runtime auth, the service catalog, the Service Management endpoint contract and release evidence, and Docker/Caddy fixes. Where `main` had a stronger governed design (frozen plans, signed approval claims, organization-only execution bindings, re-checks at every step, target-matched readback), `main`'s design was kept. What it lacked was ported: server-side source checks on host sync, content-fingerprint dedup, a validated Reject action and actionable error messages. |
| `release/github-final` | #9 (closed unmerged) | **Merged.** The cloudflare-dev sandbox target and Netlify configs. **Not taken:** binding every Infisical secret into a file the pipeline shell-sources. `main`'s allowlisted, injection-safe `bind-secrets` stays. The reviewed single Bitbucket pipeline also stays, as its tests require. |
| `cursor/rename-human-workbench-2e02` | #10 (auto-closed) | **Merged** as its own revertable merge commit. It is co-authored by the owner and records the "Human Workbench" naming. |
| `dev`, `ci/actions-smoke-review-20261212`, `feat/knowledge-sync-slice-20261212`, `kimi-host-observation-ae016851`, `merge/spine-platform-full-20261213` | — | Already contained in `main`. |

The merge commit messages give the reasoning for each conflict.

## 3. Service Management: one implementation

Two implementations existed:
- the Console page in `apps/platform/src/flow`, backed by tRPC;
- a ten-screen standalone app backed by the live `spine-service-management-api` Worker.

The standalone screens declare that they were ported from the Console page's panels, and they extend it. Under the `unified-operations-app` decision they are now the single implementation, at `apps/platform/src/service-management`. Platform shows them in its Services module (`#/platform/services/<screen>`).

`packages/service-management-ui` is a thin wrapper that keeps its own Pages target and Clerk entry, like `packages/workbench-ui`: a portable surface for independent preview, not a fourth application (`three-application-topology`). `tests/consolidation.test.mjs` prevents a second implementation from returning.

## 4. Parity with the architecture atlas

The atlas targets **Cloudflare Workers + Neon Postgres**, with D1 and KV for operations and checkpoints, and R2 for evidence. It calls this repository (at `72e39a4`) the *preview repository*, and says its MySQL and in-memory stores are not the target. It retires `apps/web`.

| Component | Atlas layer | Old LOC | This repo LOC | Live Worker | Status |
|---|---|---:|---:|---|---|
| `apps/platform` | frontend | 48,356 | 22,615 | `spineworkspace-platform` | Present (rewritten) |
| `apps/web` | frontend(legacy,retire) | 282,323 | 0 | `spineworkspace-web` | Retired by the atlas |
| `packages/sdk` | client | 4,465 | 4,464 | — | Present |
| `packages/spine-network` | MCP & continuity | 2,072 | 0 | — | **Missing** |
| `packages/contracts` | contracts | 11,367 | 11,366 | — | Present |
| `packages/types` | contracts | 19,765 | 19,779 | — | Present |
| `packages/capability` | governed execution | 9,576 | 9,569 | — | Present |
| `packages/model-gateway` | governed execution | 6,550 | 6,550 | — | Present |
| `packages/projection-engine` | canonical & projections | 8,818 | 8,818 | — | Present |
| `services/gateway` | gateway & identity | 43,494 | 43,494 | `spineworkspace-gateway` | Present |
| `services/one-access` | gateway & identity | 388 | 0 | `spineworkspace-one-access` | **Missing** |
| `services/mcp-pool` | governed execution | 3,166 | 15 | `spineworkspace-mcp-pool` | **Missing** |
| `services/mcp-connector` | MCP & continuity | 18,177 | 18,238 | `spineworkspace-mcp-connector` | Present |
| `services/continuity` | MCP & continuity | 2,651 | 2,651 | `spineworkspace-continuity` | Present |
| `services/context-fetch` | MCP & continuity | 17,613 | 0 | `spineworkspace-context-fetch` | **Missing** |
| `services/webhook-ingress` | ingest & sync | 2,226 | 2,226 | `spineworkspace-webhook-ingress` | Present |
| `services/connector` | ingest & sync | 4,656 | 4,656 | `spineworkspace-connector` | Present |
| `services/connector-sync` | ingest & sync | 1,254 | 0 | `spineworkspace-connector-sync` | **Missing** |
| `services/loader` | ingest & sync | 10,904 | 10,904 | `spineworkspace-loader` | Present |
| `services/schema-ai` | ingest & sync | 2,348 | 0 | `spineworkspace-schema-ai` | **Missing** |
| `services/pipeline` | canonical & projections | 22,886 | 22,912 | `spineworkspace-pipeline` | Present |
| `services/spine` | canonical & projections | 4,005 | 0 | `spineworkspace-spine` | **Missing** |
| `services/projection` | canonical & projections | 699 | 0 | `spineworkspace-projection-worker` | **Missing** |
| `services/iw-agent-runtime` | governed execution (Twin) | 7,603 | 0 | `spineworkspace-agent-runtime` | **Missing** |
| `services/agent-registry` | governed execution | 710 | 0 | `spineworkspace-agent-registry` | **Missing** |
| `services/govern` | governed execution | 2,291 | 2,291 | `spineworkspace-govern` | Present |
| `services/hermes` | governed execution | 2,442 | 2,442 | `spineworkspace-hermes` | Present |
| `services/workflow` | supporting | 8,140 | 0 | `spineworkspace-workflow` | **Missing** |
| `services/signals` | supporting | 2,005 | 0 | `spineworkspace-signals` | **Missing** |
| `services/knowledge` | supporting | 22,701 | 23,262 | `spineworkspace-knowledge` | Present |
| `services/billing` | supporting | 3,481 | 0 | `spineworkspace-billing` | **Missing** |

The public MCP contract is complete: all **29 of 29** tools the atlas lists are declared in `services/mcp-connector`.

Of the 24 source files the atlas cites, 20 are present. The 4 missing are:
- `services/mcp-pool/src/effective-auth.ts`
- `services/spine/src/canonical-write-boundary.ts`
- `services/projection/src/invalidation-routes.ts`
- `packages/contracts/src/cross-host-continuity.ts`, which is in neither repository and was cited from a later revision.

**What this breaks.** In the atlas's *Act* path (Twin → Govern → Hermes → tenant MCP Pool → provider), Govern and Hermes are here, but **Twin (`iw-agent-runtime`) and the MCP Pool are not**. The governed write-back loop therefore cannot run end to end from this repository. *Read* also lacks One Access and Context Fetch, which *Ask your Twin* uses.

**Storage divergence.**
- `services/pipeline` (the canonical writer) is Neon-only, as the atlas intends.
- `packages/database` and the Platform API carry MySQL and Postgres paths, and the Docker, DigitalOcean and self-hosted targets are MySQL-first.
- Choose one canonical store before porting further. The atlas says Neon Postgres.

### 4.1 The atlas walkthroughs against this repository

The atlas walks through two journeys (`#walkthrough`). Each step names the capability, interface, service, package, infrastructure and build phase that carries it. Below, each step is checked against this repository; ❌ marks a service whose code exists only in `spineworkspace-live` and runs there as a live Worker.

**Account renewal** (15 steps, Account A-42):

| # | Step | Phase | Services named | Here |
|---|---|---|---|---|
| 1 | Sign in and choose an organization | 01 Service management | One Auth (Clerk), One Access resolver, Gateway | One Auth ✅ Gateway ✅ · One Access ❌ |
| 2 | Choose the tools | 03 Connector setup | Connector Marketplace, Installation service | ✅ |
| 3 | Authorize the connection | 03 Connector setup | Integration Manager, connector runtime, capability policy, tenant MCP Pool | ✅ ✅ ✅ · MCP Pool ❌ |
| 4 | Activate the mapping | 02 Base schema | Activation Hub, API Gateway, configuration versions, Schema AI | ✅ · Schema AI ❌ (the atlas notes it still needs integration) |
| 5 | Collect the records | 04 Ingress & Loader | Webhook ingress, Loader, Connector Sync | ✅ ✅ · Connector Sync ❌ |
| 6 | Clean and validate | 05 Normalization | Normalizer | ✅ |
| 7 | Link the evidence | 07 Evidence linking | Knowledge service | ✅ |
| 8 | Calculate the signal | 06 KPI pipelines | Signals service | ❌ |
| 9 | Build shared context | 08 Spine Fabric | Pipeline writer to Neon Postgres | ✅ |
| 10 | Open the right view | 09 Projections | Entity360, Projection Engine, Gateway | ✅ |
| 11 | Ask Twin and save a decision | 10 Twin & Work | Agent runtime, Context Fetch, Spine Network MCP | MCP ✅ (29 tools) · Agent runtime ❌ · Context Fetch ❌ |
| 12 | Resume after an update | 10 Twin & Work | Continuity assembler | ✅ |
| 13 | Review the proposed action | 11 Governed action | Govern, human approval screen | ✅ (approve and reject) |
| 14 | Send the approved change | 11 Governed action | Hermes through the tenant's authorized adapter | Hermes ✅ · adapter route through the MCP Pool ❌ |
| 15 | Verify and refresh | 12 Reconciliation | Hermes readback, re-ingest, projection invalidation | ✅ ✅ · Projection invalidation ❌ |

**Founder Ops** (6 steps, Customer Zero, overdue invoices):

| # | Step | Here |
|---|---|---|
| 1 | Select the first view (Clerk sign-in, role, permitted domains; Founder Ops for Customer Zero) | ✅ Customer Zero is `iw-customer-zero` |
| 2 | Connect HubSpot, Zoho Books and Jira through the tenant MCP Pool | Connectors ✅ · MCP Pool ❌ |
| 3 | Review cash at risk (invoices linked to the deal's Account ID) | ✅ |
| 4 | Review Twin's proposal (a frozen Jira task) | Governed prepare and freeze ✅ · Twin ❌ |
| 5 | Verify the write (execute once, read back, reconcile) | ✅ · the tenant connector route needs the MCP Pool ❌ |
| 6 | Resume in Claude through Spine Network MCP | ✅ |

**Result.** Both journeys run through every phase except where they need eight services that are not yet here: One Access, MCP Pool, Schema AI, Connector Sync, Signals, the Agent runtime (Twin), Context Fetch and projection invalidation. The MCP Pool and Twin break both journeys, so they come first in the port order in section 9.

## 5. Parity with `spineworkspace-live`

| | Old | This repo |
|---|---:|---:|
| Workspace packages | 128 | 67 |
| In both | | 46 |
| Only in old | | 82 |
| Only here | | 21 |

The shared core libraries were carried over verbatim: `spine-schema`, `connectors`, `types`, `contracts`, `capability`, `model-gateway`, `projection-engine`, `intelligence`, `pipeline`, `loader`, `knowledge`. Platform (47%) and Marketing (9%) were rewritten smaller.

Packages only in the old repository:

**Required by the atlas: port** (13): `packages/spine-network`, `services/agent-registry`, `services/billing`, `services/connector-sync`, `services/context-fetch`, `services/iw-agent-runtime`, `services/mcp-pool`, `services/one-access`, `services/projection`, `services/schema-ai`, `services/signals`, `services/spine`, `services/workflow`

**MCP or provider service outside the atlas: review** (8): `packages/descope-mcp`, `packages/mcp-bridge`, `packages/spineworkspace-mcp-tool-connector`, `services/ai-provider-mcp`, `services/deployment-mcp`, `services/mcp-connector`, `services/mcp-gateway`, `services/provider-management-mcp`

**Not named by the atlas: review** (41): `packages/adapters`, `packages/analytics`, `packages/api`, `packages/auth`, `packages/context`, `packages/core/capability-registry`, `packages/core`, `packages/db`, `packages/discovery-fabric`, `packages/gateway-sdk`, `packages/handoff-adapters`, `packages/hermes-spine-memory`, `packages/host-platform-connector`, `packages/integration-tests`, `packages/intelligence`, `packages/kernel`, `packages/loader`, `packages/memory`, `packages/operator-auth`, `packages/orchestrator`, `packages/rbac`, `packages/skills`, `packages/spine-entities`, `packages/spine-schema-generator`, `packages/tenancy`, `packages/workbench-platform-adapter`, `services/admin`, `services/capability`, `services/context`, `services/core-engine`, `services/folder-watcher`, `services/huggingface-inference`, `services/marketplace-installation`, `services/session-logs`, `services/store`, `services/task-management`, `services/telemetry`, `services/twin-local`, `services/twin-orchestrator`, `services/workbench`, `tools/scripts/spreadsheet-importer`

**UI superseded by the single Platform app** (19): `apps/admin`, `apps/agentic-home`, `apps/docs`, `packages/agentic-home-ui`, `packages/app-shell`, `packages/auth-connectors-mfe`, `packages/auth-onboarding-mfe`, `packages/bootstrap`, `packages/design-system`, `packages/governance-ui`, `packages/knowledge-bank-ui`, `packages/marketplace-ui`, `packages/one-access-ui`, `packages/platform-console`, `packages/platform-mfe`, `packages/platform-ui`, `packages/spine-fabric-ui`, `packages/ui`, `packages/workbench-ui`

**Retired by the atlas (legacy frontend)** (1): `apps/web`

Only here (new architecture): `database` (MySQL/Postgres), `secrets` (Infisical), `runtime-profiles`, `one-auth-service`, `payment-gateway`, `execution-service`, `spine-fabric-service`, `spine-guide` (Python agent), `models.dev`, `mapping-studio`, `integrations`, `agents`, `observability`, `marketplace-service`, `service-management`, `service-management-api`, plus the wrappers.

## 6. Live Cloudflare (read-only, 2026-12-13)

The account holds:
- 63 Workers, 48 production hostnames on custom domains, 10 D1 databases, 19 KV namespaces and 30 queues;
- 3 zones: `spineworkspace.com`, `spineworkspace.dev` and `spineinnovtech.com`.

| Source of each live Worker | Count |
|---|---:|
| Deployable from this repository | 18 |
| Source only in `spineworkspace-live` | 36 |
| Source in neither repository (other SpineInnovTech repos) | 9 |

- **Deployable here:** `spine-service-management-api`, `spineworkspace-connector`, `spineworkspace-continuity`, `spineworkspace-dev-mcp`, `spineworkspace-gateway`, `spineworkspace-govern`, `spineworkspace-hermes`, `spineworkspace-integration-management-mcp`, `spineworkspace-integration-management-mcp-test`, `spineworkspace-intelligence`, `spineworkspace-knowledge`, `spineworkspace-loader`, `spineworkspace-mcp-connector`, `spineworkspace-normalizer-worker`, `spineworkspace-pipeline`, `spineworkspace-tenants`, `spineworkspace-tenants-test`, `spineworkspace-webhook-ingress`
- **Old-only:** `folder-watcher-prod`, `hub-controller-api`, `spineworkspace-admin`, `spineworkspace-agent-registry`, `spineworkspace-agent-runtime`, `spineworkspace-ai-provider-mcp`, `spineworkspace-billing`, `spineworkspace-capability-worker`, `spineworkspace-connector-sync`, `spineworkspace-context-fetch`, `spineworkspace-core-engine`, `spineworkspace-deployment-mcp`, `spineworkspace-fabric`, `spineworkspace-folder-watcher`, `spineworkspace-huggingface-inference`, `spineworkspace-marketing`, `spineworkspace-marketing-test`, `spineworkspace-marketplace-installation`, `spineworkspace-mcp-gateway`, `spineworkspace-mcp-pool`, `spineworkspace-one-access`, `spineworkspace-platform`, `spineworkspace-platform-test`, `spineworkspace-projection-worker`, `spineworkspace-provider-management-mcp`, `spineworkspace-schema-ai`, `spineworkspace-session-logs`, `spineworkspace-signals`, `spineworkspace-spine`, `spineworkspace-store`, `spineworkspace-task-management`, `spineworkspace-telemetry`, `spineworkspace-twin-orchestrator`, `spineworkspace-web`, `spineworkspace-workbench`, `spineworkspace-workflow`
- **Neither:** `dns-dashboard`, `spineinnovlabs-marketing`, `spineinnovtech-corporate-site`, `spineinnovtech-marketing`, `spineinnovtech-marketing-dev`, `spineinnovtech-marketing-test`, `spineinnovtech-ops-dashboard`, `spineworkspace-account-success`, `spineworkspace-provider-management-mcp-prod`

Production is still served by the old repository's Workers: `app.`, `platform.`, `gateway.`, `auth.`, `mcp.`, `marketplace.` and more.

`spine-service-management-api` was deployed on 2026-12-12 from the branches that are now merged. Until this consolidation, that live code was not on `main`.

## 7. Infrastructure and tools

| | `spineworkspace-live` | This repository |
|---|---|---|
| Worker configs | 57 per-service Wrangler configs | Per-service configs for the merged Workers, plus a declarative `infra/cloudflare/wrangler.toml` |
| CI/CD | 20 GitHub workflows (deploy-cloudflare, deploy-workers, release-production, live-verification…), CircleCI with rollback | 4 GitHub workflows (CI, dispatch-only deploy-runtime, publish-packages, close-cursor-prs), 1 reviewed Bitbucket pipeline |
| Deploy model | Direct Worker deploys | 12-stage hook pipeline (scope → … → readback → audit), dry-run unless `RUN_DEPLOY=1`; targets for Docker, Cloudflare (incl. cloudflare-dev), AWS, DigitalOcean, GCP, self-hosted and Composio |
| Scripts | ~590 release, validate, smoke and UAT scripts | `tools/` (deploy, release, sbom, bind-secrets, mirror, knowledge, verify-domain-activation) |
| Secrets | Vault workflow | Infisical allowlist binding (`packages/secrets`, `tools/bind-secrets.mjs`) |

**Gaps to close before this repository deploys production:**
1. Real D1 and KV IDs in `infra/cloudflare/wrangler.toml`. They are blank by design, and the validator refuses to deploy until they're set.
2. A production deploy path for the per-service Workers. CI here only verifies.
3. Rollback, which the old repo had through CircleCI.
4. The live-verification and readback probes. The hooks report `not_observed` until URLs are configured.
5. The governed-execution Workflow. Both `infra/cloudflare/wrangler.toml` and `wrangler.sandbox.toml` bind `GOVERNED_EXECUTION` to a `governed-execution` script that no Worker in this repository implements, and the binding has no `class_name`, so `wrangler deploy --dry-run` rejects both files. Their KV ids are also blank, by design. This is unchanged from `main`. The 18 per-service Worker configs all bundle with `wrangler deploy --dry-run` (2026-12-13).

## 8. Security findings

- **Rotate now:** a GitHub personal access token, an Infisical access token and an Atlassian API token were pasted into Kimi sessions (2026-12-11 00:04, 2026-12-12 22:16, 2026-12-13 11:35). None of them is in any commit.
- **`Spineorg/spineworkspace-live` is public.** It contains infrastructure and production configuration. Make it private, or archive it.
- The Cloudflare API token saved on the "Platform Final" cloud environment is rejected as invalid. Replace it there.

## 9. Recommended next steps

1. Merge this consolidation, then delete every branch except `main`.
2. **Decide the canonical store.** The atlas says Neon Postgres. Decide before porting more services, so the ported Workers and the Platform API share one store.
3. **Port the 13 atlas services, in the order that completes the atlas's flows:**
   1. `mcp-pool` and `iw-agent-runtime`: the write-back loop.
   2. `one-access` and `context-fetch`: Read and Ask Twin.
   3. `spine` and `projection`: the canonical write boundary and invalidation.
   4. `connector-sync` and `schema-ai`: ingest.
   5. `agent-registry`, `signals` and `workflow`.
   6. `billing`: reconcile it with `payment-gateway` first.
   7. `packages/spine-network`.
4. Review the 8 MCP and provider services and the 41 unnamed packages listed in section 5. Port only what the atlas or a live hostname needs.
5. Re-point production hostnames Worker by Worker, after each one has readback evidence. Retire `apps/web` last.
6. **Align the Customer Zero tenant id in SQL.** Customer Zero is now the production tenant `iw-customer-zero` (`contracts/customer-zero-blueprint.ts`, organization memory, onboarding; the legacy `tenant-customer-zero` is still accepted as input). But `packages/database/migrations/0002_seed.sql` still seeds the tenancy tables with `tenant-customer-zero`, so in SQL persistence the tenancy row and the memory would disagree. This needs a forward migration and a decision on existing databases.

## 10. Amendment: work opened in parallel (2026-12-13, later)

Sections 1 and 2 describe the branches as they stood when this consolidation started. Since then, other sessions opened new work against `main` (`201e18c`). This section records that state. It does not change the earlier sections.

### The commit audit agrees with git

The owner's workbook `spineworkspace_git_commit_audit.xlsx` covers `9110d52` through `201e18c`. Its findings match `git`:

- **152 commits.** `main` has three root commits: `9110d52` (original apps), `4f07369` (the Mapping Studio checkpoint) and `d5d2427` (the Customer Zero recovery snapshot). Zero-file merges join them.
- **Where the standalone Workbench went.** `apps/workbench` existed from `9110d52` to `96b889f`. In `e0a06aa` it moved to `packages/workbench-ui`, and `apps/docs` was added. It was relocated, not deleted.
- **The master plan commit appears twice.** `1b7ab3f` and `9239da4` are the same commit applied to two parents. Nothing is lost.
- **This branch has the same applications as `main`:** `apps/docs`, `apps/marketing` and `apps/platform`.

The workbook ends at `201e18c`. It does not cover this PR or the work below.

### Work not on this branch

| Line of work | PR | Size | Relation to this PR |
|---|---|---|---|
| `feat/source-recovery-20261213` | #20 | 11 commits, 2,652 files | Recovers 26 services, 29 packages, the `apps/docs` source and the standalone Workbench source. Both PRs change 75 of the same files. 50 of those are byte-identical, because both ported the same `spineworkspace-live` source. 25 differ: `services/dev-mcp`, `services/webhook-ingress`, `services/integration-management-mcp`, `packages/webhooks`, the estate, the consolidation and estate tests, the lockfile and generated release files. |
| `docs/twin-agents-20261213` | #19 | 1 commit | Accepted decision `twin-agent-federation`. Adds `ADR-2026-12-13-03-twin-domain-specialized-agents.md`. |
| `claude/modest-mayer-3pii4r` | #23 (draft) | 1 commit | Proposed `ADR-2026-12-13-04`: one canonical Customer Zero identity. This is open item 9.6. |
| `claude/quirky-cannon-h59uru` | #22 (draft) | 1 commit | Refuses Customer Zero preview reads that carry no `Origin`. Two files, independent of this PR. |
| `feat/alignment-20261213` | none | 1 commit | Founder-accepted runtime notes. Puts Founder Ops first in `domain-workbenches.ts` and stops digesting the Bitbucket pipeline. Its "Current state" text predates `e0a06aa`. |
| `cursor/pr-auto-merge-a219` | #11 | 1 commit | Removes `close-cursor-prs.yml` and auto-approves and **squash**-merges green PRs. This conflicts with two things: the repository rule that agent PRs are not merged automatically, and the merge-commit ancestry this consolidation relies on. Do not merge it. |

The other 14 remote branches are fully contained in this branch.

### ADR numbering collision

Three PRs each add an `ADR-2026-12-13-03`: #19 (Twin agents), #20 (portable Workbench source) and this PR (the Customer Success boundary). This PR's proposal is renumbered to **ADR-2026-12-13-06**. The proposed numbering, in decision order:

- 03: Twin agents (#19)
- 04: Customer Zero identity (#23)
- 05: portable Workbench source (#20, still to be renumbered)
- 06: Customer Success boundary (this PR)

Register ids are slugs, so none of them collide.

### Effect on the next steps

PR #20 recovers every service in step 9.3 except `spine`, which it deliberately excludes. Step 9.3 therefore becomes "review #20", not "port".

### Recommended merge order

Use merge commits throughout.

1. This PR (#21).
2. #22.
3. #19.
4. #20, after merging `main` into it, resolving the 25 differing files and renumbering its ADR to 05.
5. #23.
6. `feat/alignment-20261213`, through a PR, after refreshing its "Current state" text.

Close #11. Then delete every branch except `main`.
