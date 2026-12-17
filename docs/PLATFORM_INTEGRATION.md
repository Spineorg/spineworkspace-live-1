# Spine Platform consolidation and integration ledger

Last verified: 2026-12-12T13:37:52Z (2026-12-12T21:37:52+08:00)

## Purpose and boundaries

This ledger records the consolidation of the Spine Platform and Workbench into one coherent source tree. It distinguishes source recovery, local verification, remote observation, and publication. None of these states implies another.

> **Superseded 2026-12-13:** release authority and runtime allocation are governed by [ADR-2026-12-13-01](canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md). GitHub is the only release authority; the Bitbucket cutover and the standalone Service Management application are retired.

- Target repository: `Spineorg/spineworkspace-live-1`.
- Original recovery source: `Spineorg/spineworkspace-live`.
- Product repositories and the platform repository remain separate.
- Platform owns the Service Management implementation (`apps/platform/src/service-management`) and shows it in the Services module at `#/platform/services`. `packages/service-management-ui` is a portable thin wrapper that keeps its own publish target and Clerk entry, and the control-plane API stays the separate `services/service-management-api` Worker; neither is absorbed into the Platform kernel. The Console's earlier Service Management page, whose panels were ported into these screens, is retired (`tests/consolidation.test.mjs`).
- No force-push, production deployment, live-provider activation, payment collection, subscription activation, or canonical promotion is authorized by this ledger.
- Replit state is not merged or reconciled while the Replit connection is unavailable.

## Security and governance invariants

These rules remain unchanged throughout consolidation:

- **AI never writes directly to the Spine (SSOT).**
- **Nothing executes without explicit human approval.**
- **Don't consider only on vercel.**
- **Strict boundary between the product repository and platform repository.**
- **Spine Fabric is not only the SQL databases but its lot more than that - its the complete infra with docs, files, images, media, jsonb, sql also.**
- The ratified 29-tool public MCP contract remains unchanged.
- Declared, observed, executed, independently read-back, and reconciled states stay distinct.
- Fixtures and synthetic manifests are not provider evidence, independent readback, payment evidence, or canonical truth.
- Credentials, tokens, `.env` values, database URLs, OAuth grants, tenant secrets, and credential-bearing URLs must not be committed or printed.

The Four Hard Walls also remain intact: no cross-workspace memory; AI output does not pollute canonical truth; private and shared memory stay separate unless deliberately shared; and no consequential action occurs without explicit human approval.

## Timestamp-ordered source and merge ledger

Times are recorded in their original source timezone. The table orders integration work, not the age of every recovered file.

| Order | Time | Source or commit | Integration action and state |
| --- | --- | --- | --- |
| 1 | 2026-12-09T19:48:02Z | Original repository head `85430ae24b3fa59634b4898482e54d6cb0382da8` | Original public repository head observed through GitHub. The local recovery archive is `/tmp/spineworkspace-live-main.tar.gz`, SHA-256 `783ade7f4cb5cb17428c3aefe10fb5bd3063d5d4fba64cc4c42ec19bee3f64a3`. |
| 2 | 2026-12-11T03:40:11Z | Target remote head `83bdd71045cd5136ba5711f166368efe2231240c` | Latest target commit independently observed through authenticated GitHub read access before this consolidation batch. |
| 3 | 2026-12-11T15:36:43+08:00 | `4f07369c5f1a650346d79183aa828e5a22187668` | Restored the category-driven Mapping Studio checkpoint as the local consolidated baseline. |
| 4 | 2026-12-11T15:46:25+08:00 | `ad023171062fcb695e5eebaf46837454615a561b` | Added connector object discovery. |
| 5 | 2026-12-11T16:02:42+08:00 | `2f2fb36520ed42733a063c436e5605b28844cdca` | Added the Atlassian engineering ecosystem configuration. |
| 6 | 2026-12-11T16:12:27+08:00 | `b7a5c60c37354441328678f5851895b38c865de9` | Added the Cursor Cloud Agent environment. |
| 7 | 2026-12-11T16:48:03+08:00 | `b19b04ccf8a94adfb56b2cb63640241bda383e28` | Added Kimi Code configuration for the cloud environment. |
| 8 | 2026-12-11T17:50:53+08:00 | `65b1af60b3c1e13f5b284f76298cfdad8e97aa44` | Added the Buildx Cloud image-build workflow. |
| 9 | 2026-12-11T17:56:03+08:00 | `db829ace0c82c655506871b2c7306c12a6520d71` | Added the multi-platform Buildx Cloud publication pipeline declaration. No image publication is inferred from source recovery. |
| 10 | 2026-12-11T18:02:12+08:00 | `0293b8d7ad424f7b676aae34e3849898df515730` | Allowed the Docker Build Cloud callback for the declared Atlassian site. |
| 11 | 2026-12-11T21:03:26+08:00 | `dacbb54efbe7d855b20c2bf80af9481d7cf06e0f` | Prepared the monorepo for the Kimi Build preview. |
| 12 | 2026-12-11T21:03:48+08:00 | `5ff6ff60459112b5564d5475d2db021bf3b26ea9` | Corrected the Vite configuration module format. |
| 13 | 2026-12-11T23:17:35+08:00 | `260d9c9691e142f0a7ed727c1d05e6cecd7c8fd2` | Added Service Management, Cloudflare control, and AI operations. |
| 14 | 2026-12-11T23:47:02+08:00 | `7838e52f007f74c0c15c15af833d6aee8b90d641` | Added the Google Cloud runtime foundation. |
| 15 | 2026-12-12T00:08:16+08:00 | `25fc7773e01f697b679fd44cee8d64929edcaf0f` | Recovered schema, capability, context, contracts, projection, runtime types, Workbench configuration, and domain Workbenches. |
| 16 | 2026-12-12, this batch | Local runtime consolidation | Recovered and adapted runtime services, advanced internal MCP modules, capability configuration, Coda Pack, SQL migrations, conformance support, and test stubs. Verification is recorded below before commit and publication. |

## Recovered and reconciled architecture

### Shared schema, contracts, and Workbench

The earlier `25fc777` batch remains the base for the organization-wide schema and projection architecture. It includes `spine-schema`, `capability`, `context-contracts`, `contracts`, `projection-contracts`, `projection-engine`, shared runtime types, Workbench configuration, and twenty domain Workbench packages. Role, department, solution, and industry experiences remain projections rather than separate canonical schemas.

### Runtime and memory fabric

This batch adds or completes:

- `services/hermes`: governed execution, authority verification, replay protection, reconciliation, and promotion handoff.
- `services/pipeline`: intake, normalization, holding, canonical acceptance, outbox processing, projections, and ContinuityRun persistence.
- `services/continuity`: sessions, checkpoints, memory authority, scoped organization memory, and Continuity Bridge support.
- `services/normalizer` and `packages/normalizer`: normalization boundaries.
- `services/knowledge`: source-scoped knowledge, private sources, triage, evidence, and memory-consolidation boundaries.
- `services/loader`: connector extraction, signed connection admission, bound sync, and honest extraction observations.
- `services/govern` and `services/connector`: proposal/approval authority and provider-capability boundaries.
- `services/intelligence`: Think, Act, Govern, agents, cognitive runtime, and governed Twin action paths.
- `services/conformance/src/lib/chain-harness.ts`: the real cross-service execution-chain test harness.
- `sql-migrations`: 285 recovered SQL migrations across D1, Flow A, legacy, restoration, and migration-test layouts. Their presence is source recovery, not evidence that they were applied to any environment.

Spine Fabric continues to cover SQL, JSONB, documents, files, images, media, object storage, graph relationships, revision history, evidence, and projection indexes. SQL recovery alone is not represented as the whole Fabric.

### MCP and host federation

The advanced internal Continuity Bridge, context, host-observation, governance, OAuth, and discovery modules are merged without replacing the current public MCP entry point or registry. Capability configuration is restored under `config/capabilities`.

Three pre-1.1.0 test files are preserved under `services/mcp-connector/legacy-contract`; they are not run as evidence for the current public contract. The active Vitest suite covers `src/**/*.test.ts`, while Node's runner owns `test/*.test.ts`. The independent client parity suite still proves exactly 29 public tools and excludes internal aliases, domain skills, candidate RAG, and Continuity Bridge internals from that public surface.

### Compatibility adaptations

- Node 22 is used for suites that exercise `node:sqlite`.
- Recovered build commands perform local compilation/bundling only; recovery does not invoke deployment.
- Cloudflare queue fixtures include current batch metadata, and queue-send contracts accept the current response shape without discarding older test doubles.
- MCP compilation includes Workers types and DOM iterable declarations required by the recovered modules.
- Knowledge fixtures use portable Vitest type annotations.
- Monorepo build concurrency is bounded to avoid host resource exhaustion; build assertions are not weakened.

## Verification evidence

All results below are local source/test evidence, not production or live-provider evidence.

| Verification | Result |
| --- | --- |
| Complete monorepo build | Passed with workspace concurrency 2; root `dist/boot.js` and `dist/public/index.html` produced. |
| Full repository regression, Node `v22.24.0` | `npm test` passed end to end. |
| Platform API | 14 files, 108 tests passed. |
| Hermes | 11 files, 96 tests passed; production build passed. |
| Continuity | 7 files, 75 tests passed; production build passed. |
| Intelligence | 36 files, 246 tests passed; production build passed. |
| Govern | 12 files, 198 tests passed; typecheck passed. |
| Connector | 9 files, 141 tests passed; typecheck passed. |
| Knowledge | 9 files, 135 tests passed; production build passed. |
| Loader | 5 files, 46 tests passed; production build passed. |
| Pipeline | 52 files and 436 tests passed; 14 PostgreSQL-dependent files and 246 tests explicitly skipped; production build passed. |
| Normalizer service | 1 file, 4 tests passed. |
| Normalizer package | Production build passed. |
| Active MCP internal suite | 17 files, 202 tests passed. |
| Independent MCP auth/protocol/parity suite | 19 tests passed, including the exact 29-tool contract. |
| MCP production build and typecheck | Passed. |

The skipped Pipeline tests require real PostgreSQL test configuration. They must not be reported as passing PostgreSQL integration evidence.

## Security verification and residual dependency notes

- The 1,334-file change set was scanned for private keys, common provider tokens, live payment keys, AWS access keys, JWTs, and credential-bearing URLs. No actionable credential pattern remained. Three credential-URL findings were reviewed and confirmed as intentional rejection fixtures with dummy values.
- Bounded overrides move vulnerable `undici` releases to `>=7.30.1`, Coda's Zod 4 line to `>=4.6.6`, and affected `qs` 6.x releases to `>=6.16.1`.
- Loader telemetry is aligned to `@opentelemetry/api` `1.9.0`, satisfying the installed SDK peer range instead of leaving an unresolved peer warning.
- Final production dependency audit: zero critical and zero high findings. One low `elliptic` advisory and one moderate `glob` advisory remain in the Coda SDK dependency chain. No compatible in-major patch is currently declared for those two paths, so this batch does not claim the repository is vulnerability-free or force a breaking major upgrade merely to improve the audit count.

## Consolidation outcome and publication boundary

- Local consolidation commit: `b320bc7f747d8849e106b04efa9e53e83c8fc98b`, created at 2026-12-12T01:27:22+08:00 with a clean worktree.
- Authenticated GitHub read access independently observed target remote head `83bdd71045cd5136ba5711f166368efe2231240c` before the local commit.
- Shell-based fetch/push could not authenticate to the private repository over HTTPS, and no usable SSH key or GitHub CLI session is available. Therefore the local commit is verified and ready, but remote publication is not claimed in this ledger.

## Publication completed — 2026-12-12

- Full consolidated history is published on branch `consolidated-spine-platform` at commit `654c9ff678e3f9f06d419874c235a481e489957c`. No force-push or main-branch merge was performed.
- Independent GitHub readback confirms that branch head and key source hashes match the local commit exactly, including the architecture decision register and Kimi host connector.
- `b320bc7`, `8b24aec`, `8ac2ee8`, and `654c9ff` are all present in that published history. The remote `main` branch remains unchanged at `83bdd710` until separate review and merge approval.
- The Kimi host fixture is independently verified on `kimi-host-observation-ae016851` with source blob `43b0b6df1d0e90f9222e06032c537ff9dfdb8646` and commit `42831dfe4ec40ae140f55ceee4ad445b5254307a`.

## Evidence not established by this batch

- No merge into remote `main`, production deployment, or production reconciliation is established.
- No Replit pull, conflict resolution, or Replit publication occurred; the Replit connection is unavailable.
- No remote push is implied by a local commit or by authenticated read access to GitHub.
- No Cloudflare token replacement, production mutation, new deployment, or canonical promotion occurred in this batch.
- No model-provider availability is inferred from catalog declarations or test gateways.
- No billing fixture is authoritative payment evidence.
- No SQL migration is represented as applied to production merely because its source file was recovered.
- No standalone Service Management preview or publish link is created by this runtime consolidation batch.

## Next controlled steps

1. Review `consolidated-spine-platform` for a separately approved pull request into `main`; do not merge automatically.
2. Save and verify the unified application preview while keeping preview and production activation separate.
3. Resume the bottom-to-top build from the consolidated source: runtime/memory fabric, model and agent runtime, Agentic Home, connectors/integrations/MCP federation, then Workbench and solutions.
4. Reconcile genuine Replit changes only after Replit is reconnected and its current state can be inspected.


## Unified application and directory consolidation — 2026-12-12

The scattered worktrees, applications, recovered runtimes, QA evidence, and generated artifacts have now been classified and reconciled. The canonical source is one operations application at `apps/platform`, with compatibility surfaces and services in the same monorepo. After verification, the canonical directory itself is renamed to `/mnt/agents/output/app`; its Git history remains in `/mnt/agents/output/.work/spineworkspace.git`.

### Source disposition ledger

| Original directory | Disposition |
| --- | --- |
| `app` (standalone Service Management) | Confirmed duplicate of the canonical Service Management surface and adapters. Preserved as `archive/backups/service-management-standalone`; the active surface remains in Platform. |
| `spine-guide` | Merged as `services/spine-guide`, with a repository-relative root, service manifest, Buildx runner, and honest unsupported health state. Original preserved as `archive/sources/spine-guide-original`. |
| `first-agent` | Empty; preserved as `archive/backups/first-agent-empty`. |
| `customer-zero-qa` | QA evidence only; preserved as `archive/qa/customer-zero`. |
| `1a2627a3-2ae2-894a-8000-0f40faca6db3` | Activation Center recommendations merged into `docs/planning`. |
| Pitch Deck project and screenshots | Generated commercial assets; preserved under `archive/assets`. |
| `spine_gtm_work` | GTM source and generated QA artifacts; preserved as `archive/assets/gtm-work`. |
| `SpineWorkspace-Live` | Selectively reviewed. The older Agentic Home is a placeholder, Admin depends on missing packages, and the 400-screen registry is a design archive rather than a compatible runtime. Generic vendored skills and outdated brand/domain rules were not activated. Original preserved as `archive/sources/nextjs-workspace-overlay`. |
| `spineworkspace-live-1` | Canonical application and runtime source. Platform now embeds Workbench, Customer Zero, Service Management, and Work Dashboard. |
| `google-cloud-runtime` | Modular Terraform, ADR, and evidence consolidated under `infra/gcp/terraform` and `docs`. Original preserved as `archive/sources/google-cloud-runtime-original`; the older compressed root is preserved as `archive/backups/gcp-root-before-unification`. |
| `app-standalone-backup` | Older marketing backup; preserved as `archive/backups/marketing-standalone-backup`. |
| `websites` | Full dashboard data, component, styles, PWA assets, and public artifacts merged. Shared data now lives in `apps/platform/src/work-dashboard/data.ts`; original preserved as `archive/sources/marketing-work-dashboard-original`. |
| `.work` recovery directories | Already-incorporated mapping snippets, previous previews, original sources, and QA moved into `archive/backups`, `archive/sources`, or `archive/qa`. Bare Git metadata remains in `.work`. |

### Unified application structure

- `apps/platform` is the single operations application with 74 registered modules, including Workbench, Customer Zero, Service Management, and Work Dashboard.
- `apps/platform/src/workbench` owns the Workbench implementation and its same-origin API client. `packages/workbench-ui` is only a thin compatibility wrapper with re-exports.
- `apps/platform/src/work-dashboard/data.ts` is the single business/work dashboard data source. Platform and Marketing render separate projections of the same goals, KPIs, workstreams, deliverables, financial plan, launch gates, and source map.
- `services/spine-guide` remains a Python/container service rather than being forced into the JavaScript frontend build. Google ADK integration and provider sessions are unverified.
- Three recovered skills—capability proof, connector onboarding, and runtime migration—were adapted to the current architecture. The active registry has 13 skills, 12 agents, and 39 scoped bindings without granting self-approval or expanding tool authority.
- Obsolete worktrees and generated artifacts are preserved in the archive, not deleted or included in the runtime bundle.

### Verification evidence for this batch

- Complete workspace production build and full Node 22 `npm test` pass, including `tests/consolidation.test.mjs`.
- Platform: 108 tests across 14 files. Service Management: 10 tests. Python agent: 10 unit tests. Google Cloud: 31 source assertions plus 6 repository tests.
- Release manifests regenerate and pass drift checks. Skill index: 13 skills and 39 bindings pass deterministic validation.
- Production dependency audit retains zero critical/high findings.
- Desktop and mobile browser checks cover Work Dashboard, embedded Workbench, Customer Zero, Service Management, and Marketing Dashboard. Corrected same-origin Workbench requests return HTTP 200 with zero browser errors and no horizontal overflow.
- No Google ADK integration test, Terraform apply, production deployment, live-provider session, payment activation, or remote publication is claimed by this evidence.
