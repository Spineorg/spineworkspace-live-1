# Spine Workspace — Final Architecture, Decisions, Infrastructure and Status

**Date:** 13 December 2026
**Authority:** `github:Spineorg/spineworkspace-live-1`
**Companions:** `MASTER_PLAN.md`, `BUILD_SEQUENCE.md`, `HUMAN_WORKBENCH_PLAN.md`, decision register at `config/architecture/decision-register.json`

This report consolidates the design round, the runtime decisions and the source recovery. It separates what is **declared**, what is **built and verified locally**, and what is still **pending**. A local build is not a deployment; a declaration is not an observation.

---

## 1. Where we are

### 1.1 Verified in this recovery

| Area | Result |
|---|---|
| Source inventory compared | 46 services, 62 packages, 6 apps in `spineworkspace-live` |
| Consolidated inventory now | 47 services, 64 packages, 3 apps (`marketing`, `platform`, `docs`) plus the portable Workbench |
| Services recovered | 26 |
| Packages recovered | 29 |
| Apps recovered | `apps/docs` (source Next.js app) |
| Workbench | Standalone implementation from `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`, packaged as `packages/workbench-ui` |
| Estate declaration | `config/infrastructure/estate.json` covers all 47 services and 3 applications; `node tools/infra-estate.mjs` passes |
| Release gate | `node tools/release.mjs --check` passes |
| Deploy gate | `node tools/deploy.mjs --check` passes |
| Skills gate | `node tools/sync-skills.mjs --check` passes |
| Docs app build | `next build` passes with local UI primitives, inlined tokens and React 19 |
| Workbench build | `vite build` passes |
| Root build | `pnpm build` passes, including `build-root.mjs` |
| Root test | `pnpm test` passes (140 tests) |
| Dependency audit | `pnpm audit --audit-level moderate` passes (one low, unfixable `elliptic` via `@codahq/packs-sdk`) |

### 1.2 Not yet proven

- Any Cloudflare deployment, binding or health probe.
- Any Neon migration against a live database identity at an exact commit.
- Any Clerk sign-in, external tenant onboarding, or cross-tenant denial test.
- Any provider readback, reconciliation, or governed execution receipt.
- Marketplace publication and tenant activation.

---

## 2. Final architecture

### 2.1 Repository topology

| Repository | Role |
|---|---|
| `github:Spineorg/spineworkspace-live-1` | Private source and the only release authority |
| `github:Spineorg/spineworkspace-live` | Public reference mirror |
| `github:Spineorg/spine-marketplace` | Versioned package catalogue and distribution |

Together with the standalone Workbench source this is four codebases. The Workbench is packaged as `packages/workbench-ui`: one source, deployable to Cloudflare Pages, Netlify, Replit, Lovable, or a local dev server without a fork. If it is split into its own repository later, the artifact and contracts stay unchanged.

### 2.2 Application topology

Three applications, one portable surface:

1. **Marketing** — public site.
2. **Platform** — the operations console and the embedded Workbench/Admin experiences.
3. **Docs** — the documentation application.
4. **Workbench** — a portable artifact, not a fourth product application. It renders role-aware domain screens against the same Platform Gateway contracts.

### 2.3 Runtime topology

```
Browser / Workbench / external host
        │  HTTPS · verified Clerk session
        ▼
Platform Gateway            (Cloudflare Worker)
        │  tenant, role, scope, entitlement
        ▼
Projection · Context · Capability · Governance · Execution services
        │
        ├── Cloudflare operational plane: D1 · DO · KV · R2 · Queues
        └── Neon PostgreSQL fortress: durable truth, evidence, receipts, memory
```

- **Cloudflare is the primary target runtime** for Platform and backend services: Workers, D1, KV, R2, Queues, Durable Objects, and Pages for static surfaces.
- **Neon PostgreSQL is the fortress database**: canonical durable records, evidence, receipts and organization memory.
- **Cloudflare owns operational state**: continuity, caches, coordination, queues and object storage.
- **MySQL migrations are legacy and frozen.**
- **Clerk is the identity provider** (One Auth). Descope is retired.
- **GitHub is the only release authority.** Bitbucket Pipelines and CircleCI are not.

### 2.4 Host discovery is the first move

The platform starts with **host discovery and the tools the host already has connected**:

1. Discover the user's authorized hosts and connections.
2. Resolve capabilities in strict order: **host-controlled integration → managed provider → native adapter**.
3. Reuse the host's capability; never copy or take ownership of its credentials.
4. Only where the host cannot delegate does the platform fall back to a managed provider or native adapter — and says so honestly.

Connector contracts describe provider capabilities and connection requirements. The frontend calls Platform lifecycle APIs; it never calls a provider with an exposed secret.

### 2.5 Spine Fabric is multimodal

Spine Fabric is not "MySQL with extra tables". It carries documents, files, images, media, JSONB, SQL, object storage, graph relationships, revision history, evidence, and projection indexes. D1/DO/KV/R2 hold operational state; Neon holds fortress truth; R2 holds blobs; the lineage and revision model spans them.

### 2.6 Binding is the full stack, not only API calls

Platform binding covers REST/API calls **and** the full MCP stack: MCP gateway, MCP pools, MCP registry, provider MCP servers, tool discovery and scoped invocation — plus publish/subscribe synchronization and batch ingestion. A capability is bound through whichever transport the host actually supports.

### 2.7 Twin and the agent estate

The Twin is accompanied by **domain agents and specialized agents**. The Twin resolves context and intent; domain agents own domain judgment; specialized agents own narrow execution. All of them share the same One Access policy, capability resolver, frozen-plan approval, Hermes dispatch, readback, reconciliation and audit chain. No agent gets its own identity system, connector runtime or governance path.

### 2.8 The three loops

1. **Inbound:** identity and tenant scope → discovery → Schema AI alignment → sync/webhooks/change capture → eight-stage normalization → canonical writer → Fabric revision → KPI coverage → authorized projections.
2. **Outbound:** intent → capability resolution → owning host and binding → frozen plan and hash → human approval → dispatch → independent readback → reconciliation → Bridge capture → refreshed Fabric and views.
3. **Institutional memory:** observations/decisions/executions → intake → classification → evidence and confidence validation → governed promotion → personal/work/organization/AI boundaries → continuity graph and decay → richer context assembly.

**Evidence states remain separate:** declared, observed, executed, read back, reconciled. A provider acknowledgement is not reconciliation. A sample screen is not live data.

---

## 3. Final decisions

From the decision register (accepted unless noted):

| Decision | State | Meaning |
|---|---|---|
| `unified-operations-app` | accepted | Platform is the single operations application; Workbench and Customer Zero are embedded implementations |
| `portable-workbench-source` | accepted | The portable Workbench carries the standalone application source; Platform keeps its console-embedded route (ADR-2026-12-13-03) |
| `base-spine-schema-first` | accepted | One organization Base Spine Schema before connector-specific shape |
| `ai-extraction-and-mapping` | accepted | AI extraction maps provider shape into the Base Spine Schema with evidence |
| `host-first-capability-reuse` | accepted | Host integration → managed provider → native adapter; capability reuse is not credential reuse |
| `cross-host-capability-federation` | accepted | Host A can use Host B's capability through Spine Network without credential transfer |
| `four-hard-walls` | accepted | Tenant, domain, evidence and authority boundaries |
| `governed-execution-chain` | accepted | planHash → human approval → execution → independent readback → reconciliation → audit |
| `multimodal-spine-fabric` | accepted | Fabric spans documents, media, SQL, objects, graph, revisions and evidence |
| `memory-layer-separation` | accepted | Personal, work, organization and AI memory stay distinct |
| `service-management-control-plane` | accepted | Service Management reports declarations and observations honestly |
| `model-delegation-and-agent-runtime` | accepted | Read-only delegation only with configured endpoint + credential; scoped `agent_runs` evidence |
| `kimi-host-connector` | accepted | Kimi is a host environment and host connector |
| `product-and-platform-repository-boundary` | accepted | Product and platform boundaries stay explicit |
| `evidence-before-production-claims` | accepted | Source verification never becomes production evidence |
| `cloudflare-first-runtime` | accepted, in progress | Workers/D1/KV/R2/Queues/DO first; GCP dormant |
| `github-release-authority` | accepted, verified | GitHub only; no Bitbucket or CircleCI authority |
| `three-application-topology` | accepted, verified | Marketing, Platform, Docs; Workbench portable |
| `data-plane-split` | accepted, declared | Neon fortress vs Cloudflare operational state; MySQL frozen |
| `continuity-bridge-runtime` | accepted, in progress | Continuity Bridge is the Connect & Sync runtime between MCP edges |
| `hybrid-runtime-allocation` | superseded | Replaced by `cloudflare-first-runtime` |

---

## 4. Final infrastructure

### 4.1 Deployment matrix

| Surface | Primary | Also portable to | Notes |
|---|---|---|---|
| `apps/platform` | Cloudflare Worker + static | Docker, Replit | Gateway + console |
| `apps/marketing` | Cloudflare Pages | Netlify, Replit, Lovable | static |
| `apps/docs` | Cloudflare Pages | Netlify | static |
| `packages/workbench-ui` | Cloudflare Pages | Netlify, Replit, Lovable, local | one artifact, many hosts; `VITE_PLATFORM_API_URL` + `VITE_CLERK_PUBLISHABLE_KEY` |
| Services | Cloudflare Workers | — | 36 with Worker configs |
| Node-only services | adapter required | Docker/container | `mcp-connector`, `execution`, `marketplace`, `payment-gateway`, `mcp-pool`, `one-auth`, `spine-fabric` |

### 4.2 Data and identity

- **Neon PostgreSQL** — fortress truth, evidence, receipts, organization memory.
- **D1** — edge operational records and read models.
- **Durable Objects** — coordination, sessions, folder watchers, ingest.
- **KV** — low-latency configuration and cache.
- **R2** — blobs, artifacts, raw session content, object-store evidence.
- **Queues** — async ingestion, webhooks, pipelines.
- **Workflows** — durable multi-step execution.
- **Clerk** — identity and session issuance; the Gateway verifies issuer, audience and expiry and resolves tenant/role server-side. Clerk users and organizations map to Neon tenant and membership records; there is no parallel identity store.

### 4.3 Minimum configuration surface

The architecture concentrates configuration into five places:

1. **Clerk** — project keys and allowed origins.
2. **Neon** — database connection string / Hyperdrive binding.
3. **Cloudflare** — account, Worker bindings and route/DNS.
4. **`WORKBENCH_ORIGINS`** — exact host allowlist for each Workbench deployment.
5. **Marketplace** — catalogue repository and publication credentials.

Everything else is code or data. Frontends do not each get their own identity, database, connector runtime or governance configuration — they all point at the same Gateway.

### 4.4 Secrets

No provider secret enters the browser, a client bundle, a log, or a frontend repository. Secrets resolve server-side through the secrets binding; Workbench deployments receive only public configuration.

---

## 5. Recovery record

### 5.1 Recovered into `spineworkspace-live-1`

**26 services:** `ai-provider-mcp`, `agent-registry`, `billing`, `capability`, `connector-sync`, `context-fetch`, `deployment-mcp`, `dev-mcp`, `folder-watcher`, `huggingface-inference`, `integration-management-mcp`, `iw-agent-runtime`, `marketplace-installation`, `mcp-gateway`, `one-access`, `projection`, `provider-management-mcp`, `schema-ai`, `session-logs`, `signals`, `store`, `task-management`, `telemetry`, `twin-orchestrator`, `webhook-ingress`, `workflow`.

**29 packages:** `adapters`, `analytics`, `api`, `auth`, `bootstrap`, `context`, `core`, `db`, `discovery-fabric`, `gateway-sdk`, `handoff-adapters`, `hermes-spine-memory`, `host-platform-connector`, `integration-tests`, `intelligence`, `kernel`, `loader`, `mcp-bridge`, `memory`, `operator-auth`, `orchestrator`, `rbac`, `skills`, `spine-entities`, `spine-network`, `spine-schema-generator`, `spineworkspace-mcp-tool-connector`, `tenancy`, `webhooks`.

**App:** `apps/docs` — source Next.js app, rebuilt with local UI primitives, inlined brand tokens, PostCSS/Tailwind wiring, and React 19.

**Not recovered as apps:** `apps/admin`, `apps/agentic-home` and `apps/web` from the source tree. They are old UI surfaces; administration lives in Platform, Agentic Home lives inside Platform, and the portable Workbench carries the user-facing workbench experience.

**Workbench:** `packages/workbench-ui` — the portable standalone app; its package manifest and Netlify config are preserved.

### 5.2 Not recovered, by decision

| Asset | Reason |
|---|---|
| `packages/ui`, `packages/design-system`, `auth-connectors-mfe`, `auth-onboarding-mfe`, `knowledge-bank-ui`, `one-access-ui`, `platform-mfe` | Old UI; Workbench comes from the standalone source |
| `packages/descope-mcp` | Descope retired; Clerk is identity |
| `services/workbench` | Old Workbench BFF/shell |
| `services/core-engine` | Refusal-only health surface; governance/execution own the behavior |
| `services/context` | One-file stub; `packages/context` and `services/continuity` own context |
| `services/spine` | Monolith routes now split across `spine-fabric`, `knowledge`, `memory`, `connector` |
| `services/admin` | Legacy Neon-direct worker; `apps/platform` and `services/tenants` own administration |
| `services/twin-local` | Local Mac development Twin, not a deployed platform service |

**Renamed in place, not missing:** `services/gateway`, `services/mcp-connector`, `services/mcp-pool` (directory present; package names carry the `-service` suffix).

---

## 6. What is actually proven

- The consolidated repository now carries the full source capability set minus the exclusions above: **47 services, 64 packages**.
- The estate declaration validates; all applications, portable surfaces and services are listed with an explicit portability state.
- Release, deploy and skills gates pass.
- Docs and Workbench build.
- Root build and the full test gate pass.
- The decision register is consistent with the runtime, repository and application decisions.

Not proven: deployments, bindings, health probes, live database migration, Clerk onboarding, provider readback, reconciliation, marketplace publication, and any end-to-end governed action.

---

## 7. What is pending

| Order | Work | Depends on | Exit criterion |
|---|---|---|---|
| 1 | Finish `pnpm build` / `pnpm test` on the recovered set; merge the recovery PR | — | CI green at an exact commit |
| 2 | PostgreSQL baseline; mark MySQL frozen in tooling | decision `data-plane-split` | Postgres schema + migration runner with exact commit and database identity |
| 3 | Bridge contract: pipeline → loader → normalizer → continuity → Fabric | recovery merged | One host record becomes a canonical revision with provenance |
| 4 | Clerk / One Auth external onboarding and denial tests | Clerk projects configured | Tenant A cannot reach Tenant B by ID, token, host or projection |
| 5 | Workers adapters for the 7 Node services (or explicit container runtime) | `cloudflare-first-runtime` | Health probes and trace IDs observed per service |
| 6 | Marketplace binding: registry discovery, consent, activation, tenant MCP Pool | `spine-marketplace` catalogue | Eligible package resolves and binds without repo runtime fetch |
| 7 | Reference vertical: **Founder Ops first journey** | 2–6 | Real projection + governed action end-to-end with readback and reconciliation |
| 8 | Workbench deployment; pricing/payment marketplace updates; Docs publication | 1–7 | Deployed Workbench reads a live projection; marketplace pricing surfaces current |
| 9 | Domain rollout (remaining domains), SLO measurement, observability receipts | 7 | Two roles see the same entity/KPI correctly; measurable latency |

---

## 8. Does this fit "I don't want to configure day and night"?

Yes, if the deployment stays inside this architecture:

- **One runtime** (Cloudflare) carries Platform and services; adapters replace extra runtimes instead of multiplying them.
- **One fortress database** (Neon) and **one operational plane** (Cloudflare) — no per-app database.
- **One identity** (Clerk) verified at the Gateway — no per-app auth.
- **One artifact** for Workbench, deployable anywhere by changing two environment values.
- **Host discovery first** means each customer connects the tools they already use; the platform does not need bespoke integration work per customer.

The configuration that cannot be removed is small and central: Clerk keys, Neon connection, Cloudflare account/bindings, Workbench origins, marketplace publication. Anything that would add a second runtime, a second database, a second identity system, or a second governance path is the thing to refuse.

---

## 9. Evidence boundary

This document records a local recovery and local verification. It does not claim a deployment, a provider observation, a migrated database, or a completed customer journey. Those remain separate states until observed and read back in release evidence.
