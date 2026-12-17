# Final architecture — Spine Platform and Workspace

**Status:** Consolidated reference. Not a new decision record.
**Date:** 13 December 2026
**Authority order:** founder decisions → [decision register](../../config/architecture/decision-register.json) → [ADR-2026-12-13-01](../canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) and [ADR-2026-12-13-02](../canonical/adr/ADR-2026-12-13-02-continuity-bridge-runtime-flow.md) → [master plan](../planning/MASTER_PLAN.md) → this reference.
**Machine-readable estate:** [`config/infrastructure/estate.json`](../../config/infrastructure/estate.json).

This document merges the architecture, the repository estate and the binding model into one view. Where it conflicts with the register or an accepted ADR, the register and ADR win.

---

## 1. Product shape

Spine is a headless intelligence Platform. It connects the tools a business already uses, keeps one governed business context, and lets people and AI act on it with approval and verified write-back.

- **Spine Platform** is the product. It is consumed through the Platform API/SDK, Spine Network MCP, or the optional Workbench.
- **Spine Workspace / Workbench** is the optional human surface. It is portable and host-neutral. It is not a mandatory shell and does not own identity, data or execution.
- **Spine Fabric** is the governed memory and evidence layer underneath. It is multimodal, not a SQL alias.
- **Twin and agents.** Twin is the single coordinator, accompanied by domain agents and specialized agents. Each agent is bounded by the registry's autonomy cap and the same governed execution chain.
- **MCP** is the host-facing edge. It exposes the runtime; it is not the runtime.

---

## 2. Repository estate

Four repositories, one Platform. Three exist today; the fourth is the portable Workbench.

| Repository | Role | Authority | State |
|---|---|---|---|
| `Spineorg/spineworkspace-live-1` | Platform monorepo: `apps/marketing`, `apps/platform`, `apps/docs`, packages, services, contracts, deployment | The only Platform source and release authority | Active, private |
| `Spineorg/spineworkspace-live` | Source and recovery reference: historical platform, MCP estate, domain frontends, infra assets | Public reference; no new releases | Active, public |
| `Spineorg/spine-marketplace` | Public catalogue, listings and distribution packages | Catalogue authority only; a listing is not an installed connection | Active, public |
| Workbench repository (name and owner to confirm) | Workbench shell, manifests and host wrappers | Frontend artifact only; no tenant, identity or execution authority | **Pending** |

The machine-readable estate currently records the first three. The fourth is a founder direction of 13 December 2026 and needs a repository, default branch and pipeline before it appears in the estate.

A repository boundary is not an authority boundary. Only `spineworkspace-live-1` publishes Platform releases.

---

## 3. Applications and surfaces

Exactly three deployable applications:

| Application | Build | Targets | Role |
|---|---|---|---|
| `apps/marketing` | Static | Cloudflare Pages, Netlify, Replit, Lovable | Public narrative, pricing, services, entry points |
| `apps/platform` | Worker and static | Cloudflare, Docker, Replit | Console, onboarding, integrations, context, Twin, governance, execution, administration |
| `apps/docs` | Static | Cloudflare Pages, Netlify | Versioned API, SDK and MCP guides |

**Workbench** is a portable surface, not a fourth application. Its source of record is the standalone app at `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` (18 files). `packages/workbench-ui` is the package and dev entry; its current content is a two-line re-export of `apps/platform/src/workbench`, which is a compatibility shim, not the implementation. The local app and the platform-embedded variant (1,361 lines) must be reconciled to one implementation.

Service Management and Agentic Home are Platform surfaces unless a later decision makes them independent deployables.

---

## 4. Layer model

```text
Domain frontend / Workbench (any host)
        │  API/SDK, typed projections, scoped cache
        ▼
Platform Gateway  ── verified session, tenant, role, account, policy
        │
        ├── projection / context / capability services
        ├── MCP Connector  ← Spine Network MCP (AI hosts)
        ├── connector / loader / pipeline / workflow  ← sync, webhooks, batch
        ▼
Spine Fabric (records, context, memory, relationships, revisions, artifacts)
        ▼
Provider adapters and owning source systems
```

| Layer | Owns | Does not own |
|---|---|---|
| Domain frontend / manifest | Shell, routes, presentation, composition, local UI state | Credentials, canonical data, tenant provisioning, AI runtime |
| Shared SDK | Versioned types, API clients, session adapter, query keys, errors | Privileged authority or business truth |
| Platform Gateway | Verified session, tenant/role/account authorization, routing, policy, rate limits | Domain presentation |
| Platform services | Identity, registry, integration lifecycle, MCP Pool, projections, intelligence, Twin and its domain and specialized agents, Hermes, audit | Mandatory Workbench adoption |
| Spine Fabric | Structured, context and memory records; relationships; revisions; artifacts; projections | Provider authority |
| Provider systems | Operational records they own | Shared business context or governance |

**Rules**

- One Platform, one Twin, one identity, one governance path.
- No per-domain auth, data store, connector runtime, MCP server, agent or governance path.
- The browser renders only authorized projections. It never sees raw tables, credentials or provider secrets.
- Product apps reach the Platform only through SDK, contracts, HTTPS APIs and MCP.

### 4a. The first move is host discovery

The platform starts with the host and the tools already connected to it. Before any new connector is built or any organization form is completed:

1. Identify the host environment — ChatGPT, Claude, Cursor, Kimi, or the customer's own application.
2. Enumerate the host's connected tools: MCP servers, plugins, OAuth connections and host APIs. Discovery is read-only and copies no credentials.
3. Record the owning environment, scopes, health and evidence for each capability. The host retains connection ownership.
4. Resolve capability intents through the host-first order: host-controlled, then managed provider, then native adapter. Authorization denial is terminal; never fall through to another route.

**Reconciling with schema-first:** discovery happens first in time; the Base Spine Schema is the receiving model. No canonical write is accepted until the schema and the Schema AI alignment exist. Discovery is not connector onboarding, and it never grants data authority.

Host discovery is also the product entry point for onboarding: organization setup is pre-filled from what the host already has, instead of asking the customer to describe tools Spine can see.

---

## 5. Identity

```text
Clerk (issuer) → session/organization claims → Gateway verification
→ One Auth resolution → One Access (tenant, workspace, role, capability)
→ scoped projection or governed action
```

- **Clerk** is the canonical customer-facing identity provider and the One Auth issuer, configured against Neon.
- The runtime contract remains `ONE_AUTH_ISSUER`, `ONE_AUTH_AUDIENCE`, `ONE_AUTH_JWKS_URL`, with `CLERK_ISSUER` and `CLERK_JWKS_URL` as source aliases.
- The Gateway verifies issuer, audience and expiry, then maps claims to canonical tenant, workspace, user and role. Client-supplied tenant or role is never authority.
- Neon row policies use verified claims where they exist. The browser receives no Neon connection string.
- One Access remains authoritative for membership, role and capability authorization. `neon-auth-session` is not a target boundary label.

---

## 6. Data and memory

Spine Fabric spans eight substrates. Relational storage is one of them.

| Substrate | Holds | Persistence |
|---|---|---|
| SQL | Tenant, identity, binding, profile, plan, receipt, operational records | Relational tables |
| JSONB | Versioned payloads, provenance, mappings, evidence | JSON/JSONB columns |
| Object storage | Documents, files, images, media, exports | S3-compatible (R2, S3, Spaces) with manifest and HEAD readback |
| Identity and relationships | Canonical entity links, account relationships | `fabric_relationships` |
| Revision log | Append-only history, sync and agentic-run evidence | `fabric_revisions` |
| Projections | Workbench, KPI, search, Account 360 | Projection index |
| Evidence planes | A_structured, B_context, C_memory; User, Work, Organization memory | Record classification |
| Trust states | Adaptive schema, drift, canonical promotion; `not_measured`, `not_observed` | Record and promotion state |

**Stores**

- **Neon PostgreSQL** — fortress database and canonical business truth: Fabric relational records, tenants, membership, bindings, work, plans, receipts, audit, billing.
- **Cloudflare D1 / KV / Durable Objects / Queues / R2** — operational state: continuity sessions, caches, coordination, queues, objects.
- **MySQL** — legacy adapter and frozen historical schema. New schema work targets Postgres.
- **Provider systems** — remain authoritative for the records they own.

Fabric adapters support MySQL and Postgres. The adapter is not the definition; the substrates above are.

---

## 7. Binding surfaces

Binding is not a single API call path. Five surfaces converge on the same Gateway, capability resolution and governance chain.

| Surface | Used by | Path |
|---|---|---|
| Platform API / SDK | Customer apps, Workbench, partner frontends | HTTPS → Gateway → services |
| Spine Network MCP | AI hosts: ChatGPT, Claude, Cursor, Kimi | Streamable HTTP MCP → MCP Connector → Gateway |
| MCP registry and tenant MCP Pool | Discovery, eligibility, tenant-scoped resolution | L1 global registry → L2 tenant catalog → L3 profile projection → tenant Pool |
| Scheduled and incremental sync | Connector sync workers | Connector → Loader → Pipeline → Fabric |
| Push, batch and workflow | Webhook ingress, bulk import, queued jobs | Webhook / batch / workflow → Pipeline → Fabric |

MCP is not a side channel. An authorization failure is terminal and never falls through to another transport. The public MCP contract is 29 tools in seven families; private continuity operations stay out of public discovery.

---

## 8. Three operating loops

1. **Inbound** — identity and tenant scope → **host discovery of already-connected tools** → consent and binding by reference → Schema AI alignment → sync, webhooks and change capture → eight-stage normalization → canonical writer → Fabric revision → KPI coverage → authorized projections.
2. **Outbound** — intent → capability resolution → owning host and binding → frozen plan and hash → human approval → dispatch → independent readback → reconciliation → Bridge capture → refreshed Fabric and views. The proposal may come from Twin, a domain agent or a specialized agent; the approval path is identical.
3. **Institutional memory** — observations, decisions and executions → intake → classification → evidence and confidence validation → governed promotion → personal/work/organization/AI boundaries → continuity graph and decay → richer context assembly.

**Evidence states stay separate:** declared, observed, executed, read back, reconciled. A provider acknowledgement is not reconciliation. A sample screen is not live data.

---

## 9. Governed execution

```text
signal / evidence → inspect context → Twin or permitted user prepares a proposal
→ capability resolved to the owning host or binding → plan frozen with payload, hash, target, policy and expiry
→ authorized human approves, rejects or requests a change
→ Hermes verifies the immutable plan and current authority
→ owning connector executes
→ independent provider readback → reconcile / promote verified truth
→ audit and continuity → projections refresh
```

No optimistic success. Approval is not completion. Idempotency keys and status lookup are mandatory. Stale approvals are disabled after material plan changes, scope changes or revocation.

### 9a. Twin and the agent estate

Twin is not a single monolithic assistant. It is the coordinator of a governed agent estate, and the registry already separates the families.

- **Twin — coordinator.** One role-aware counterpart per user. It assembles context, explains, prepares proposals and assigns work. It proposes; it does not act unapproved.
- **Domain agents.** Five registered agents carrying domain judgment: `renewal-context` (Renewal), `churnshield`, `successpilot`, `dealdesk`, `templateforge`.
- **Specialized and platform agents.** Six registered bounded jobs: `connector-audit`, `evidence-review`, `vaultguard`, `datasentinel`, `architectiq`, `marketplace-onboarding`. `services/intelligence` also hosts task-specific implementations behind its factory — triage, lead qualification, CSM and Twin orchestration — which do not enter the public registry.
- **Registry.** `packages/agents/src/registry.ts` holds 12 agents in three families (`coordinator`, `domain`, `platform`) and records `autonomy` and `maxAutonomy` (`read`, `propose`, `governed-act`), allowed tools, routes, governed operations, skills and model preference. The registry must match the ratified 29-tool public MCP contract.
- **Runtime.** `services/intelligence` hosts specialized agents and the routing factory; `packages/model-gateway` and models.dev select the model route; `services/hermes` executes approved plans.

**Rules**

- Twin coordinates. A domain agent owns domain judgment. A specialized agent owns one bounded transformation.
- No agent exceeds its `maxAutonomy`. A `read` agent cannot propose; a `propose` agent cannot execute.
- Agent output is a proposal with evidence, never a canonical record. No agent writes truth.
- Consequential action always follows plan → human approval → Hermes → readback → reconciliation, even when the proposal came from an agent.
- Agents are enabled per tenant and see only the tools their family, tenant and scopes allow.
- A domain agent is not a second Twin. It creates no second identity, memory or Platform.
- Agent runs are recorded with their inputs, route, plan and outcome so the estate is auditable.

---

## 10. Domain model

- Domains are manifests, defined in `packages/workbench-config/src/domain-workbenches.ts` and rendered by one Workbench shell.
- The registry currently declares: founderops, account-success, technical-account-success, sales, marketing, content, service, support, productengineering, businessops, finance-revops, ops, humanresources, legal, personal, docs, brandstore, orgmemory.
- Declared is not operational. Only Founder Ops is the first journey; other domains are added against a real customer need.
- Adding a domain is one manifest entry plus, only if necessary, one screen component. No repository, pipeline, DNS record or Clerk origin.
- Manifests express capability needs (`crm.accounts.read`), not a provider. The Platform resolves the tenant-authorized connector, tool and entitlement.

---

## 11. Current state against target

Verified on `main` at `3bb9fa4`:

- **Applications:** `docs`, `marketing`, `platform`.
- **Services:** 21 — conformance, connector, continuity, execution, gateway, govern, hermes, intelligence, knowledge, loader, marketplace, mcp-connector, mcp-pool, normalizer, one-auth, payment-gateway, pipeline, shared, spine-fabric, spine-guide, tenants.
- **Packages:** 35, including capability, contracts, database, mapping-studio, model-gateway, models.dev, projection-engine, secrets, spine-schema, workbench-config, workbench-ui.
- **Decisions:** 20 register entries; four carry implementation status and pending evidence.

**Recovery gap.** The source repository `spineworkspace-live` carries 46 services and 62 packages. The consolidated repository is missing 32 services and 38 packages, including the MCP gateway and provider MCP servers, `connector-sync`, `webhook-ingress`, `workflow`, `signals`, `projection`, `twin-orchestrator`, `one-access`, `capability`, `billing`, `task-management`, `telemetry`, and packages `spine-network`, `spine-entities`, `mcp-bridge`, `rbac`, `tenancy`, `webhooks`, `design-system`, `ui`. `apps/docs` is currently a 13-file Vite scaffold, not the source Next.js application. `packages/workbench-ui` is a shim, not the local Workbench implementation. The detailed inventory is in [master plan §3](../planning/MASTER_PLAN.md) and [HUMAN_WORKBENCH_PLAN §18](../planning/HUMAN_WORKBENCH_PLAN.md).

Recovery is by capability, behind contracts and tests, with the source revision recorded. Consolidation may rename a service; it may not silently drop one.

---

## 12. Not the architecture

- Not 13 domain repositories.
- Not a repository, pipeline or deployment per domain.
- Not a separate Marketplace runtime.
- Not per-domain authentication, data stores, connectors, MCP servers, agents or governance.
- Not a second Twin or a second Platform.
- Not Bitbucket or CircleCI as release authority.
- Not MySQL as the forward schema.
- Not a mandatory Workbench login for headless use.
- Not declared state presented as observed evidence.
