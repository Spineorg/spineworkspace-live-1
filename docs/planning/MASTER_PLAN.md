# Master plan — Spine Platform and Workspace

**Status:** Binding combined plan. Approved 2026-12-13.
**Repository:** `Spineorg/spineworkspace-live-1`, `main` at `d69ba91`.
**Authority:** [decision register](../../config/architecture/decision-register.json), [ADR-2026-12-13-01](../canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md), [ADR-2026-12-13-02](../canonical/adr/ADR-2026-12-13-02-continuity-bridge-runtime-flow.md), [ADR-2026-12-15-01](../canonical/adr/ADR-2026-12-15-01-marketing-first-three-app-journey.md), [build sequence](BUILD_SEQUENCE.md).

This is the combined view. It merges the approved runtime and topology decisions, the bottom-to-top build order, the Continuity Bridge operating model, the recovery inventory, and the evidence still owed. Where it conflicts with an older document, the decision register wins.

## 1. Locked decisions

| Area | Decision |
|---|---|
| Release authority | GitHub `Spineorg/spineworkspace-live-1` and GitHub Actions only. Bitbucket and CircleCI are retired. |
| Runtime | Cloudflare first for Platform and services: Workers, D1, KV, R2, Queues, Durable Objects. Google Cloud is dormant and opt-in. |
| Applications | Three customer product apps: Marketing, Platform, and Workspace. Docs remains a separate supporting site; Workspace currently runs from the portable Workbench UI package. |
| Surfaces | Service Management and Agentic Home are Platform surfaces unless a later decision makes them independent deployables. |
| Data | Neon PostgreSQL is the fortress database and canonical business truth. Cloudflare owns operational state. MySQL migrations are frozen historical references. |
| Identity | Clerk is the One Auth issuer behind the existing `ONE_AUTH_*` contract. |
| First journey | Founder Ops, from Customer Zero. Account Success and other roles do not gate the first release. |
| Operating model | The Continuity Bridge is the internal Connect & Sync runtime. Spine Network MCP and IW Continuity MCP are host-facing edges. |
| Build order | Contracts → control plane → memory → intelligence → experiences. A phase starts only when the previous proof passes. |

## 2. Current repository state

Verified on `main`:

- **Applications:** Marketing and Platform are under `apps/`; Workspace runs separately from `packages/workbench-ui`. The supporting Docs site remains at `apps/docs`.
- **Services (21):** conformance, connector, continuity, execution, gateway, govern, hermes, intelligence, knowledge, loader, marketplace, mcp-connector, mcp-pool, normalizer, one-auth, payment-gateway, pipeline, shared, spine-fabric, spine-guide, tenants.
- **Packages (35):** including capability, contracts, database, mapping-studio, model-gateway, models.dev, projection-engine, secrets, spine-schema, workbench-config.
- **Decisions:** 20 register entries; four new decisions carry implementation status and pending evidence.
- **Evidence discipline:** release manifests, SBOM, deployment dry-run validation, skill bindings, migration freeze test, architecture-decision test.

Present but not yet proven as one runtime: pipeline, continuity assembler, normalizer, loader, gateway, capability resolver, spine-schema, projection engine, MCP connector.

## 3. Recovery inventory

The reference assets named by the architecture review exist in `/Users/nirmal/Github/spineworkspace-live`, not in the consolidated repository. That source tree contains **46 services, 62 packages**, and applications `admin`, `agentic-home`, `docs`, `marketing`, `platform`, `web`.

Assets to recover or reconcile together, not rebuild separately:

| Asset | Source | Status here |
|---|---|---|
| Schema AI | `services/schema-ai` | Recovered (service) |
| Webhook ingress | `services/webhook-ingress` | Recovered (service) |
| Connector sync | `services/connector-sync` | Recovered (service) |
| Projection service | `services/projection` | Recovered (service) |
| Workflow | `services/workflow` | Recovered (service) |
| Signals | `services/signals` | Recovered (service) |
| Billing service | `services/billing` | Recovered (service) |
| One Access | `services/one-access` | Recovered (service) |
| Agent registry | `services/agent-registry` | Recovered (service) |
| Agent runtime | `services/iw-agent-runtime` | Recovered (service) |
| Twin orchestrator | `services/twin-orchestrator` | Recovered (service) |
| Docs app | `apps/docs` | Main's Vite Docs kept (founder decision, 17 Dec); the recovered Next.js Docs stays in history at `3721c85`, not merged |
| Agentic Home | `apps/agentic-home` | Not recovered as an app; the surface remains inside Platform |

Recovery rule: import behind the Bridge contract with tests, record the source revision, and do not create a second implementation beside an existing one.

### 3.1 Recovery execution record — 13 December 2026

Recovered on `feat/source-recovery-20261213` from `/Users/nirmal/Github/spineworkspace-live` (the source revision is the checked-out tree at recovery time; commit the exact source SHA with the merge).

**Services recovered (26):** `ai-provider-mcp`, `agent-registry`, `billing`, `capability`, `connector-sync`, `context-fetch`, `deployment-mcp`, `dev-mcp`, `folder-watcher`, `huggingface-inference`, `integration-management-mcp`, `iw-agent-runtime`, `marketplace-installation`, `mcp-gateway`, `one-access`, `projection`, `provider-management-mcp`, `schema-ai`, `session-logs`, `signals`, `store`, `task-management`, `telemetry`, `twin-orchestrator`, `webhook-ingress`, `workflow`.

**Packages recovered (29):** `adapters`, `analytics`, `api`, `auth`, `bootstrap`, `context`, `core`, `db`, `discovery-fabric`, `gateway-sdk`, `handoff-adapters`, `hermes-spine-memory`, `host-platform-connector`, `integration-tests`, `intelligence`, `kernel`, `loader`, `mcp-bridge`, `memory`, `operator-auth`, `orchestrator`, `rbac`, `skills`, `spine-entities`, `spine-network`, `spine-schema-generator`, `spineworkspace-mcp-tool-connector`, `tenancy`, `webhooks`.

**Apps:** `apps/docs` recovered from the source Next.js application; its old `@spineworkspace/ui` and `@spineworkspace/design-system` imports were replaced with local primitives and inlined tokens, and React was aligned to 19.

**Renamed in place, not missing:** `services/gateway` (`@spineworkspace/gateway-service`), `services/mcp-connector` (`@spineworkspace/mcp-connector-service`), `services/mcp-pool` (`@spineworkspace/mcp-pool-service`).

**Deliberately not recovered:**

| Source asset | Reason |
|---|---|
| `packages/ui`, `packages/design-system`, `auth-connectors-mfe`, `auth-onboarding-mfe`, `knowledge-bank-ui`, `one-access-ui`, `platform-mfe` | Old UI; the Workbench comes from `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` and its `packages/workbench-ui` |
| `packages/descope-mcp` | Descope is retired; identity is Clerk |
| `services/workbench` (`workbench-edge`) | Old Workbench BFF/shell |
| `services/core-engine` | Refusal-only health surface; governance and execution already own the behavior |
| `services/context` | One-file stub; `packages/context` and `services/continuity` own context |
| `services/spine` | Monolith routes already split across `services/spine-fabric`, `knowledge`, `memory`, `connector` |
| `services/admin` | Legacy Neon-direct admin worker; `apps/platform` and `services/tenants` own administration |
| `services/twin-local` | Local Mac development Twin, not a deployed platform service |

`config/infrastructure/estate.json` now declares all 47 services and 3 applications; `node tools/infra-estate.mjs` passes.

### 3.2 Consolidation amendment — 17 December 2026

`feat/source-recovery-20261213` is merged into the consolidation branch with two exceptions, recorded here rather than rewriting 3.1:

- **Docs:** the founder kept main's Vite Docs (`apps/docs`), which the architecture atlas builds on. The recovered Next.js/Mintlify Docs, including its `_archive` and `internal-docs` trees, is not in the merged tree; it remains in git history at `3721c85`.
- **Overlapping services:** `dev-mcp`, `integration-management-mcp` and `webhook-ingress` were also imported on `claude/keen-dirac-amyutk` from `spineworkspace-live@85430ae` and then fixed there. The fixed copies are kept; the recovery copies matched the unfixed import.

The estate now declares 48 services (the 47 above plus `service-management-api` from the keen-dirac line). Recovered is not proven: every recovered service still owes the Bridge-contract tests named in the recovery rule. The recovery branch did not record the exact source SHA; it remains unknown.

## 4. Target operating model

**Three loops.**

1. **Inbound:** identity and tenant scope → **host discovery of already-connected tools** → consent and binding by reference → Schema AI alignment → sync/webhooks/change capture → eight-stage normalization → canonical writer → Fabric revision → KPI coverage → authorized projections.
2. **Outbound:** intent → capability resolution → owning host and binding → frozen plan and hash → human approval → dispatch → independent readback → reconciliation → Bridge capture → refreshed Fabric and views.
3. **Institutional memory:** observations/decisions/executions → intake → classification → evidence and confidence validation → governed promotion → personal/work/organization/AI boundaries → continuity graph and decay → richer context assembly.

**Agent estate:** Twin is the coordinator, not the whole intelligence layer. Domain agents (Renewal, ChurnShield, SuccessPilot, DealDesk, TemplateForge) carry domain judgment. Specialized and platform agents (Schema AI extraction and mapping, Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ, Marketplace Onboarding, triage) perform bounded work. The registry caps each at `read`, `propose` or `governed-act`; no agent writes canonical truth or executes without the approval chain.

**Evidence states stay separate:** declared, observed, executed, read back, reconciled. A provider acknowledgement is not reconciliation. A sample screen is not live data.

**Intelligence composition.** Twin is the person's coordinator, not the only agent. Twelve agents are registered in three families: one coordinator (Twin), five domain agents (Renewal, ChurnShield, SuccessPilot, DealDesk, TemplateForge), and six specialized agents (Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ, Marketplace Onboarding). One registry defines family, autonomy, allowed tools, routes, operations and skills. Autonomy is `read` → `propose` → `governed-act`; no agent approves its own proposal.

**MCP edges:** Spine Network MCP (29 public tools, 5 private continuity operations) and IW Continuity MCP. They expose the runtime; they are not the runtime.

## 5. Build sequence and status

| Phase | Build | Status on `main` | Proof required before moving up |
|---|---|---|---|
| 0 | Contracts, Base Spine Schema, envelopes, evidence states, registries | Contracts and schema exist | Two apps cannot describe the same record differently |
| 1 | One Auth, tenant/workspace/principal, deny-wins policy, service and runner registries | One-auth and Clerk wiring exist | Tenant A cannot reach Tenant B by ID, token, host or projection |
| 2 | Service Management surface | Platform Services module and `services/service-management-api` exist (consolidation step 1); not proven | Independent preview with real inventory, probes and API readback |
| 3 | Host connectors, managed providers, capability resolver, connection projections | Connector, marketplace, MCP Pool declaration | Host capability reused without duplicate integration or credential copy |
| 4 | Continuity Bridge and Schema AI | Pipeline, loader, normalizer, continuity and Schema AI exist | Host data becomes a validated canonical revision without manual mapping |
| 5 | Memory fabric: Postgres, D1, R2, DO, KV, Queues, Workflows, Vectorize | D1 continuity and R2 contracts; MySQL frozen; Postgres baseline pending | Record, artifact and memory item persist with exact revision and evidence |
| 6 | Entity360, KPI dependencies, deterministic evaluation, role projections | Spine-schema evaluators, projection engine, Entity360 contracts | New coverage activates applicable KPIs automatically |
| 7 | models.dev, domain and specialized agent registries, agent runtime | models.dev, agent registry and agent runtime exist; not proven as one runtime | Twin delegates to a domain or specialized agent and the scoped run returns a real response within its autonomy cap |
| 8 | Agentic Home surface | Inside Platform; no separate app by decision | Consumes shared registries without duplicating them |
| 9 | Spine Network MCP, continuity edge, cross-host routing, approval and reconciliation | 29 tools and continuity exchange exist | Host A uses Host B's capability without credential transfer, then readback |
| 10 | Adaptive Workbench, role/domain solutions | `packages/workbench-ui`; Founder Ops first | Same entity and KPI correct for two roles |
| 11 | Onboarding, billing, entitlements, migrations, observability, RLS, recovery | Billing routes, release gates, freeze policy | Customer Zero completes the full loop before external production |

## 6. Workstreams in execution order

| Order | Workstream | Outcome |
|---|---|---|
| 0 | Decision center and governance | **Done.** Register, ADRs, build sequence, agent entry point. |
| 1 | PostgreSQL baseline | Core schema in Postgres, migration runner wired, MySQL freeze enforced |
| 2 | Source recovery | Named Bridge assets imported behind tests with source revision recorded |
| 3 | Bridge contract | Pipeline, loader, normalizer, continuity, gateway, capability and projections proven as one path |
| 4 | Inbound loop proof | One host record becomes a canonical revision with provenance |
| 5 | Outbound loop proof | One approved sandbox action with independent readback and refreshed projection |
| 6 | Memory loop proof | Governed promotion enters scoped memory and is assembled later |
| 7 | Cloudflare runtime | Workers bindings, health and deployment observation per service |
| 8 | Identity negative tests | Cross-tenant denial at discovery, resume and dispatch |
| 9 | Service Management and Agentic Home surfaces | Consume platform services; no duplicate backends |
| 10 | Workbench parity | Same truth for two roles; host-neutral deployment observed |
| 11 | Commercial | Pricing canon, billing collection evidence, external tenant |
| 12 | Explorer regeneration | Atlas inventory rebuilt from `main`; acceptance tests preserved |

## 7. Acceptance

**End-to-end customer path:**

```text
Create organization → Base Spine Schema → connect a host → reuse a provider capability
→ AI extracts and aligns → canonical record and revision persist → KPIs activate
→ agent returns a real model response → cross-host action approved → owning host executes
→ independent readback reconciles → Workbench projects by role → continuity preserves evidence
```

**Bridge cycle:** host A uses host B's capability → Bridge normalizes → Fabric gains context → KPIs update → continuity returns a projection → approved action executes through B → readback reconciles → projections refresh → eligible memory promoted → revocation closes the route.

**Atlas acceptance tests to adopt:** external identity, tool availability, first record, same-host continuity, cross-host continuity, exact approval, real write-back, interrupted delivery, surface parity, tenant isolation. Each maps to phases 1, 3, 4, 9, 10 and 11.

## 8. Evidence still owed

- Postgres baseline review and Neon migration validation at an exact commit.
- Bridge assets verified as one runtime; each loop observed.
- Cloudflare Workers bindings and deployment observation per service.
- Docs and Workbench host deployments observed.
- Bitbucket repository archived or retired.
- Pricing canon and billing collection evidence.
- Explorer regenerated from `main` with Docs included and the closed PR #2 inventory removed.

These are tracked in the decision register as `pendingEvidence`; removing an item requires evidence, not assertion.

## 9. Governance

- A new accepted decision requires an ADR and a register entry.
- A changed decision marks the old one `superseded` with a pointer.
- Every session reads `AGENTS.md`, the register, the ADRs and this plan first.
- The plan is updated when a workstream closes or a decision changes. It is not rewritten to match a new claim.

## 10. Recovery increment — 2026-12-14

This increment preserves the approved three-application topology and existing runtime decisions. It does not change an accepted decision or mark a pending gate complete.

- Platform Admin is recovered as a read-only Platform surface using the original payload model adapted to `flow/ui.tsx` and existing APIs. No Next.js application or second backend is introduced.
- The Decision Center gains `config/architecture/requirement-register.json` with 16 linked founder requirements, computed repository evidence validation, and API/UI binding tests.
- The stale `multimodal-spine-fabric` evidence path now points to `services/spine-fabric/src/index.ts`.
- Environment and architecture register reads now resolve correctly in the bundled production server as well as source tests.
- A reviewable lockfile-maintenance workflow is prepared locally; publication requires an authorized Actions/workflow write path.

Recovery evidence and remaining gates:

- [Canonical source inventory](../recovery/SOURCE_INVENTORY.md)
- [Capability recovery matrix](../recovery/CAPABILITY_RECOVERY_MATRIX.md)
- [Superseded implementation register](../recovery/SUPERSEDED_IMPLEMENTATIONS.md)
- [Missing implementation and production-readiness report](../recovery/PRODUCTION_READINESS.md)

Full build, root regression, production API checks, and desktop/mobile browser checks pass in this increment. Production activation and every item in section 8 remain subject to their own evidence.

## 11. Consolidation — 17 December 2026

Every branch that held commits `main` lacked was lined up by the time of its first such commit (UTC) and merged into `claude/youthful-hawking-34t67e` with real merge commits, so each branch's history is preserved. Full git history was fetched first; a shallow clone had misreported one branch as unmerged.

| Step | Branch | Outcome |
|---|---|---|
| 1 | `claude/keen-dirac-amyutk` | Merged. Carries `codex/platform-auth-runtime-1212`, `claude/busy-turing-0o9rkv`, `release/github-final` (#9) and `cursor/rename-human-workbench-2e02` (#10). |
| 2 | `ci/actions-smoke-review-20261212` | Already on `main`; nothing to merge. |
| 3 | `release/github-final` | Arrived inside step 1. Its Netlify configs, Bitbucket sandbox runbook and Netlify section were removed by founder decision (17 Dec); its Cloudflare dev target was already on `main`. |
| 4 | `cursor/rename-human-workbench-2e02` | Arrived inside step 1. |
| 5 | `cursor/pr-auto-merge-a219` | Not merged, by founder decision: merges keep human review. |
| 6 | `feat/alignment-20261213` | Merged; `main`'s later wording kept where both changed. |
| 7 | `docs/twin-agents-20261213` | Merged. |
| 8 | `feat/source-recovery-20261213` | Merged, except the recovered Docs (founder decision; see 3.2). |
| 9 | `claude/quirky-cannon-h59uru` | Merged. |
| 10 | `claude/modest-mayer-3pii4r` | Merged; its proposed register entry is now in the register. |
| 11 | `recovery/complete-spine-20261214` | Merged; accepted decisions from other branches gained requirement links, and REQ-017 records the Kimi-recovered decisions. |
| 12 | `claude/atlas-docs-import` | Merged into `main`'s Docs. |
| — | `feat/spine-platform-ice-blue` | Already on `main` as a squash. |

Integration fixes, where branches were each valid alone but not together: 14 recovered wrangler configs now give their top level a `-dev` name so a bare deploy cannot reach production; two recovered deploy scripts use `wrangler deploy --env`; 51 recovered units are placed in `config/channels.json`; two proposed decisions list their pending evidence; the Service Management manifest and tests describe the recovered Workers.

Validation at the consolidation head: see the pull request for the per-suite record. The one failing check, `tests/security.test.mjs`, fails on `main` too (`artifacts/mockup-sandbox` pins `vite` 7.3.0).

Still owed, not closed by this consolidation:

- The recovered services owe Bridge-contract tests; recovered is not proven. The recovery source SHA is unknown.
- `services/dev-mcp` treats Bitbucket as canonical and GitHub as a mirror, which contradicts `github-release-authority`.
- The Docker smoke harness (`tests/docker-runtime-smoke.mjs`) is still gated on the retired Bitbucket runner.
- Two ADRs share the number ADR-2026-12-13-03 (portable Workbench source; Twin and agents).
- Two test-only upward channel edges are recorded: `connector-sync` and `signals` integration tests import `gateway` and `mcp-gateway`.
- The merged branches can be archived by the owner once this consolidation reaches `main`.
