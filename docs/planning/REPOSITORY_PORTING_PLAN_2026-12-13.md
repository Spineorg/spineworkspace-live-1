# Repository Porting Plan to Approximately 80% Source Capability

**Date:** 2026-12-13  
**Canonical destination:** `/mnt/agents/output/app`  
**Primary recovered source:** `archive/sources/original-spineworkspace-live/spineworkspace-live-main`  
**Secondary source:** `archive/sources/nextjs-workspace-overlay`  
**Related runtime plan:** `docs/planning/DOCKER_RUNTIME_ACTIVATION_PLAN_2026-12-13.md`

## 1. Assessment

The 80% target is reasonable for **source capability**, not production readiness. The recovered trees contain useful runtime code, but porting cannot supply live identity, tenant OAuth, deployed infrastructure, object-storage evidence, provider execution, independent readback, reconciliation, backups or rollback proof.

The correct approach is **selective adaptation into the current React + Vite + Hono + tRPC + Drizzle architecture**, followed by the Docker wiring plan. A bulk repository copy or Next.js replacement would recreate fragmentation.

## 2. Verified inventory

| Source area | Comparison with canonical app | Porting decision |
| --- | --- | --- |
| `packages/workbenches` | 149 files identical; only two changed files and no source-only files | Do not recopy; review only the two deltas |
| `packages/workbench-config` | 92 files identical; three changed files | Do not recopy; use as dependency for ported gateway modules |
| `packages/spine-schema` | 73 files identical; two changed files | Do not recopy; close schema gaps through canonical domain work |
| `packages/connectors` | 144 files identical; one canonical-only and one changed file | Keep canonical; fix placeholder behavior separately |
| Recovered `services/gateway` | **135 implementation files and 171 test files absent from canonical** | Highest-value porting source, in staged bundles |
| Recovered `services/mcp-connector` | 12 implementation and three test files absent | Port only after public-contract and runtime-boundary diff |
| Recovered `services/capability` | Four small package files | Inspect during capability-execution wave; do not create another service automatically |
| Next.js overlay | Admin/Agentic Home/docs plus a unique typed estate console and runtime snapshot contracts; no reusable `domain-views` tree found | Do not port the app shell; adapt the estate registry, monitor runtime, gateway client and generic surface renderer |
| Object storage/Store | `packages/cloudflare-adapters/src/object-store.ts` already has real R2 `put`/`get` and tests in both trees; `packages/spine-fabric/src/storage.ts` remains HEAD-only and the Docker-facing Store service is absent | Reuse the ObjectStore contract and adapter tests as references; implement the S3/Docker Fabric integration and Store service |
| Backup/rollback | No recovered implementation found in either tree | New Docker runbook and evidence required |
| KPI evaluation | Recovered Pipeline KPI signal evaluator already exists in canonical; Mapping Studio still evaluates only `win-rate` and `nrr` | Reuse Pipeline evaluator where compatible; implement remaining Mapping Studio formulas |
| Other archives | Mapping recovery, standalone Service Management, marketing and GCP sources are already consolidated or superseded; two evidence-validation scripts remain unique | Port only `check-commit-proof.mjs`, `check-evidence.mjs` and their required evidence-contract dependency after verification |

## 3. Porting waves

### P01 — Verified authority and membership foundation

**Source modules**

- `request-authority.ts`
- `identity-principal.ts`
- `tenant-membership-profile.ts`
- `active-tenant.ts`
- `trust-headers.ts`
- `application-auth-config.ts`
- `lib/safe-error.ts` and associated tests

**Destination**

- `apps/platform/api/services/authority/`
- `apps/platform/api/middleware.ts`
- `apps/platform/api/services/one-auth.ts`

**Adaptation required**

Replace Neon Auth/D1 membership and Cloudflare environment bindings with the current One Auth JWT principal plus Drizzle MySQL/PostgreSQL membership stores. Preserve fail-closed behavior: no default tenant, no caller-supplied authority headers, no membership fallback, and explicit 401/403/503 distinctions.

**Closes**

- centralized `authedProcedure` and operator procedures;
- verified active membership and tenant selection;
- Service Management probe authorization;
- consistent authorization for subsequent ported routes.

**Acceptance**

Unauthenticated, revoked, cross-tenant, multi-tenant and membership-store-failure tests pass without outbound side effects.

### P02 — Authenticated projections and domain access

**Source modules**

- `projections.ts`
- `projection-audience.ts`
- `projection-view-policy.ts`
- `projection-facade-wiring.ts`
- `projection-canvas.ts`
- `domain-access-enforcement.ts`
- `domain-grants.ts`
- `domain-roles.ts`
- `domain-evidence-boundary.ts`
- `universal-entry.ts`
- `projection-audience.test.ts`, `projections.test.ts`, domain/access tests

**Destination**

- `apps/platform/api/services/projections/`
- `apps/platform/api/routes/projections.ts`
- `packages/workbench-config/src/domain-access.ts`
- existing Workbench projection surfaces

**Adaptation required**

Keep ProjectionEngine as the composer. Replace Hyperdrive/D1 readers with current Drizzle repositories and existing organization-memory/Fabric evidence contracts. Generate domain aliases from the planned canonical domain registry rather than retaining another handwritten mapping.

**Closes**

- authenticated role/domain/field policy enforcement;
- canonical `Executive`/`founder`, `People`/`humanresources`, and `Engineering`/`productengineering` alias behavior;
- domain evidence narrowing and projection read authorization;
- richer Workbench projections without replacing the current UI.

### P03 — Activation, onboarding and capability execution

**Source modules**

- `activation-hydration.ts`, `activation-run.ts`, `activation-sources.ts`
- `onboarding-activation.ts`, `onboarding-schema.ts`
- `runtime-manifest.ts`, `capability-status.ts`
- `managed-connection-intents.ts`, `connection-registry.ts`
- `workbench-capabilities.ts`, `workbench-governed-dispatch.ts`
- `internal/capability-execution.ts`
- `workspace-approval-review.ts`, `workspace-approval-workflow.ts`
- `approval-work-resumption.ts`, `hitl-orchestrator.ts`

**Destination**

- `apps/platform/api/services/activation/`
- `apps/platform/api/services/governed-execution.ts`
- `apps/platform/api/services/onboarding.ts`
- existing execution and approval routes

**Adaptation required**

Reuse existing planHash, approval, receipt and reconciliation stores. Do not introduce a second approval authority or a second onboarding schema. Port the useful orchestration and evidence transitions behind the current governed-execution contract.

**Closes**

- activation hydration and capability manifest resolution;
- approval/work resumption;
- governed capability dispatch and execution status;
- onboarding-to-activation continuity.

### P04 — Runtime status and Service Management depth

**Source modules**

- `agent-runtime-status.ts`
- `operations-services.ts`
- `continuity-status.ts`
- `runtime-wiring.ts`
- `platform-discovery.ts`
- `lib/service-call.ts`, `lib/resilience.ts`
- associated runtime/status tests

**Secondary Next.js estate bundle**

- `apps/admin/src/lib/surfaces/registry.ts`, `helpers.ts`, and `types.ts`
- `apps/admin/src/lib/estate/monitor-runtime.ts`, `gateway.ts`, and `spine-db.ts`
- `apps/admin/src/lib/estate/admin.ts` and `identity.ts`
- `apps/admin/src/components/surface-view.tsx` and `monitor/estate/estate-hub.tsx`
- `apps/agentic-home/src/app/api/v1/platform/runtime/route.ts` and its tests

**Destination**

- `apps/platform/api/services/service-management.ts`
- `apps/platform/api/services/agent-runtime.ts`
- `apps/platform/api/services/estate-monitor.ts`
- `apps/platform/api/routes/platform-runtime.ts`
- `apps/platform/src/flow/EstateMonitorPage.tsx`
- `packages/contracts/src/estate.ts`
- Service Management UI and probe evidence contracts

**Adaptation required**

Replace Worker service bindings with explicit HTTP clients to Docker service names in L1 and HTTPS endpoints in L2/L3. Replace Next.js `server-only` and route handlers with Hono services/routes, replace the overlay operator pool with canonical Drizzle repositories, and map migration provenance to current paths. Preserve runtime response schemas and fail-closed unavailable states. Require the P01 operator boundary before enabling probes or estate data.

**Closes**

- real runtime health/readiness relay;
- dependency-aware Service Management;
- a typed operator estate snapshot and reusable observed-state surface renderer;
- better unavailable/degraded/mismatch evidence without synthetic health.

### P05 — Agent, Twin and continuity orchestration

**Source modules**

- `agent-registry.ts`
- `twin-handoff.ts`, `twin-machine-context.ts`, `twin-proposal.ts`
- `continuity-run-proxy.ts`, `continuity.ts`
- `workbench-hermes-closure.ts`
- `host-execution.ts`, `host-execution-claim.ts`
- `mcp-authority.ts`

**Destination**

- `packages/agents/`
- `apps/platform/api/services/model-delegation.ts`
- `services/continuity/`
- existing governed host/capability boundaries

**Adaptation required**

Map declarations into the existing 12-agent registry and scoped `agent_runs`; do not create duplicate agents for every recovered label. Keep the 29-tool public contract unchanged and all consequential actions governed. Cross-host claims require independent live evidence.

**Closes**

- scoped runtime status and handoff orchestration;
- proposal resumption and closure;
- host execution claim/evidence wiring.

### P06 — Selective secondary modules

Port only after P01–P05 pass:

- `apps/admin/src/lib/spine-screen-catalog/owning-surface.ts` for surface ownership, after the canonical domain registry exists;
- unique documentation and developer-console material;
- recovered API-key and browser-auth helpers that fit the current One Auth path, after removing any plaintext-credential or in-memory production fallback;
- `check-commit-proof.mjs`, `check-evidence.mjs`, and their required evidence-contract dependency, integrated into CI after path/secret-safety verification;
- `fabric-store.tsx` only if its graph, design-system and scope dependencies are replaced by current Workbench contracts; it is not a direct drop-in.

Do **not** port alternative authentication stacks, duplicate personal/product runtimes, old deployment bindings, or complete Next.js applications. Cloudflare-specific modules may provide logic and tests, but their bindings must be replaced deliberately.

## 4. Explicit leave-behind list

- Entire Next.js app shells and archived 400-screen catalog.
- Duplicate Workbench, connector, schema and mapping packages already identical to canonical.
- `.env*`, credentials, OAuth grants, tenant data, connection strings and secret-bearing configuration.
- `node_modules`, `dist`, generated artifacts, old previews and QA screenshots as runtime source.
- D1, Hyperdrive, Worker service bindings and Cloudflare-specific globals in the Node/Docker runtime.
- Alternative Descope/Lovable/Vercel/Neon authentication stacks unless separately ratified; the current path is Clerk browser session → One Auth verification.
- Any recovered module that changes the public 29-tool MCP contract or bypasses approval.
- Placeholder connectors, random-score accelerators, simulated health and sample provider evidence.
- Marketing backups and product-specific personal runtimes that violate the product/platform repository boundary.

## 5. Expected uplift model

This is a planning model, not a measured score.

| Area | Current estimate | After P01–P05 | Reason |
| --- | ---: | ---: | --- |
| Application and domain contracts | 80% | 85% | Only deltas and contract corrections remain |
| Gateway, authority and projection runtime | 25% | 75% | Largest recovered implementation and test uplift |
| Activation/execution/Service Management | 40% | 75% | Recovered orchestration and status paths adapted |
| Overall source capability | ~60% | **~80%** | Selective porting plus validation |
| Production readiness | ~30% | ~30% initially | No live evidence is created by copying code |

The remaining approximately 20% is primarily:

1. Docker/S3 Fabric write/read integration and the Store service;
2. Docker Compose, secrets, readiness, backup and rollback wiring;
3. canonical domain registry and remaining contract mappings;
4. real identity/provider/model/MCP acceptance;
5. independent readback, reconciliation and per-domain activation.

## 6. PR sequence aligned with Docker work

1. **PORT-01:** authority/membership foundation and probe authorization; also closes Docker PR-01 security work.
2. **PORT-02:** authenticated projections and domain-access enforcement.
3. **PORT-03:** activation, onboarding and governed capability execution.
4. **PORT-04:** runtime status and Service Management evidence.
5. **PORT-05:** agent/Twin/continuity orchestration without registry or MCP expansion.
6. **DOCKER-01–04:** Compose baseline, persistence/readiness, Fabric storage and object readback.
7. **DOMAIN-01:** canonical domain registry and all 21 contract validations.
8. **LIVE-01:** one real connector write/readback, one object readback, one MCP call and one model run.
9. **PORT-06:** only unique secondary modules still justified after the live slice.

Each porting PR includes recovered tests adapted to the current runtime, canonical build/regression, secret scans, evidence-state review and an explicit list of behavior not yet activated.

## 7. Completion rule for the 80% source milestone

The milestone is reached only when:

- P01–P05 are merged and their adapted tests pass;
- no duplicate app shell, approval authority, domain authority or agent registry was introduced;
- all recovered Cloudflare bindings have intentional Docker/Node replacements;
- Service Management probes and privileged routes require verified authority;
- public MCP remains exactly 29 tools;
- placeholder connectors and simulated results cannot enter production evidence;
- the Docker baseline and canonical domain registry have no unresolved P0 defects;
- remaining work is live wiring and evidence rather than missing recovered implementation.

## 8. Immediate continuation point

Start **PORT-01** with `request-authority.ts`, its membership dependencies and tests. Do not mass-copy the recovered gateway. Once the authority foundation is green, port projections and activation against that single boundary.
