# Spine Human Workbench — Platform Consumption & Domain Frontend Plan

**Status:** Revised draft for architecture review
**Date:** 13 December 2026
**Supersedes:** 4 December 2026 draft
**Decision source:** Founder decisions, 13 December 2026
**Repository:** `Spineorg/spineworkspace-live-1`, `main` at `05d2215`

This revision keeps the layer boundaries and the governed-action design of the 4 December draft and removes the operating model that required a repository, pipeline and deployment per domain. It is written for a minimal team that does not want to spend its time configuring infrastructure.

---

## 0. What changed from the 4 December draft

| Topic | 4 December draft | 13 December decision |
|---|---|---|
| Release authority | Bitbucket Pipelines only; CircleCI retired | **GitHub only.** Bitbucket and CircleCI are retired, not migrated |
| Repository | One source repo plus an ad-hoc marketplace | **Four repositories:** `spineworkspace-live-1` (Platform monorepo), `spineworkspace-live` (source and recovery reference), `spine-marketplace` (catalogue and distribution), and the portable Workbench repository |
| Applications | 13 domain Workbenches, each a repo, plus Marketplace repo | **Three applications:** Marketing, Platform, Docs. Workbench is a portable surface, not a fourth app |
| Workbench source | Taken from whichever wrapper or host exists | **Only** from `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`. The current `packages/workbench-ui` is a 2-line re-export of `apps/platform/src/workbench`, not the implementation |
| Domains | 13 separate repos, 21 domain packages | **One registry and one manifest per domain** in this repository |
| First journey | Account Success / Technical Account Success | **Founder Ops** |
| Hosting | Workers vs Netlify left open per domain | **Cloudflare first for services**; one primary frontend host; the same static build runs on Netlify, Lovable, Replit or a dev host |
| Binding | Treated as API calls | **Full binding stack:** Platform API/SDK, Spine Network MCP, MCP registry and tenant MCP Pool, connector sync, webhook/pub-sub, batch and workflow. Binding is not only API calls |
| Identity | Clerk named, origin status open | **Clerk configured to Neon:** Clerk issues the session and organization claims; Neon stores canonical truth; the Gateway verifies and maps them |
| Docs source | Build a new docs app | **Recover `apps/docs`** from `spineworkspace-live`, then version it against the released contract |
| Source recovery | Assumed parity | **Recover before building:** 32 source services, 38 source packages, `apps/docs`, `infra/secrets` and `infra/config` are absent from the consolidated repository |
| Data | Unspecified | **Spine Fabric stays multi-plane:** relational records (MySQL and Postgres adapters), object storage (R2/S3/Spaces), evidence planes A_structured, B_context and C_memory. **Neon Postgres is the forward fortress store**; **Cloudflare is the operational plane** (D1, KV, Durable Objects, queues) |
| Authentication | Clerk named, origin status open | **Clerk is the One Auth issuer** behind the existing One Auth contract |
| Marketplace | Separate repository, W3 binding phase | **Deferred.** Package metadata lives in-repo until external publication is a real need |
| Canvas Mode | W6 deliverable | **Deferred** until the first vertical proves value |
| Domain rollout | W7: recover and release 12 more domains | **Manifest-driven**, added only when a customer needs them |

---

## 1. Objective

The Human Workbench is the optional Business Control Center for each business domain. It projects what matters to the user, unifies authorized context and decisions across existing business applications, and lets people direct work that AI hosts and agents carry out under Platform governance.

It is not a replacement CRM, ERP, project system, email client or mandatory shell. All business intelligence and execution remain independently available through the Platform API, SDK and Spine Network MCP.

**Operating constraint:** adding a domain must cost one configuration entry, not one repository and pipeline.

---

## 2. Decisions

### Decided

1. **GitHub is the only release authority.** `Spineorg/spineworkspace-live-1` is canonical. No Bitbucket pipeline, mirror or cutover lane.
2. **Three applications:** `apps/marketing`, `apps/platform`, `apps/docs`. Workbench is a portable build target, not a repository application.
3. **Cloudflare first** for the Platform and services: Workers, D1, KV, Durable Objects, queues.
4. **Neon Postgres is the forward fortress store.** It holds Platform and Fabric relational records. **Cloudflare is the operational plane** — session/continuity state, caches, queues, transient execution state. **Spine Fabric is not a database:** it is the multi-plane memory and evidence layer described in section 5, persisting structured records, context, memory, relationships, revisions and object artifacts across relational and object storage.
5. **Clerk is authentication**, consumed through the existing One Auth contract. No per-domain auth, origins or session code.
6. **Founder Ops is the first journey.** Account Success remains a domain, not the lead.
7. **Domains are manifests**, defined in `packages/workbench-config/src/domain-workbenches.ts` and rendered by one Workbench shell.
8. **No per-domain** data store, connector runtime, MCP server, agent or governance path.
9. **The frontend never fabricates success.** Provider writes show pending, running, succeeded, failed or reconciliation-required states from the Platform.
10. **Four repositories, one Platform.** `spineworkspace-live-1` is the Platform monorepo and sole Platform release authority; `spineworkspace-live` is the read-only source and recovery reference; `spine-marketplace` is catalogue and distribution only; the fourth is the portable Workbench repository.

### Open

Open decisions are tracked in section 15.

---

## 3. Repository and application boundaries

| Surface | Owns | Does not own |
|---|---|---|
| `apps/marketing` | Public narrative, pricing, services, entry points | Customer data, execution |
| `apps/platform` | Platform Console, onboarding, integrations, context, Twin, governance, execution, administration | Domain presentation |
| `apps/docs` (recovered from `spineworkspace-live/apps/docs`) | Versioned API, SDK and MCP guides | Runtime authority |
| Workbench surface (portable package + static build), recovered from `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` | Shell, routes, domain presentation, screen composition, local UI state, Canvas templates | Credentials, canonical data, tenant provisioning, independent AI runtime |
| `packages/workbench-config` | Domain registry and manifests: roles, routes, projections, capabilities, entity types, KPI templates | Business truth |
| `packages/workbenches` | Domain view definitions | Privileged authority |
| `packages/sdk` | Versioned types, API clients, session adapter, query keys, error conventions | Privileged authority |
| Platform Gateway | Verified session, tenant/role/account authorization, routing, policy, rate limits | Domain presentation |
| Spine Fabric (`packages/spine-fabric`, `services/spine-fabric`, `packages/database/src/fabric.ts`) | Structured, context and memory records; relationships; revisions; artifact manifests; S3-compatible object storage with readback; projection index | Provider authority, tenant provisioning, domain presentation |
| Platform services | Identity, registry, integration lifecycle, MCP Pool, projections, intelligence, Twin and its domain and specialized agents, Hermes, audit | Mandatory Workbench adoption |
| Binding stack (`services/mcp-gateway`, `mcp-connector`, `mcp-pool`, `connector`, `connector-sync`, `webhook-ingress`, `pipeline`, `workflow`, `loader`) | API and MCP routing, MCP registry and tenant pool resolution, scheduled sync, webhook/pub-sub intake, batch and workflow orchestration | Provider credentials, domain presentation |

**Rules**

- **Four repositories, one Platform.** Each repository has one purpose, one pipeline and one release boundary:

| Repository | Role | Authority |
|---|---|---|
| `Spineorg/spineworkspace-live-1` | Platform monorepo: `apps/marketing`, `apps/platform`, `apps/docs`, packages, services, contracts, deployment | The only Platform release authority |
| `Spineorg/spineworkspace-live` | Source and recovery reference: historical platform, domain frontends, MCP estate, infra assets | Read-only reference after the recovery inventory; no new releases |
| `Spineorg/spine-marketplace` | Public catalogue, distribution packages and listings | Catalogue authority only; a listing is not an installed connection |
| Portable Workbench repository (source: `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`; repo name and owner to confirm) | Workbench shell, domain manifests and host wrappers | Consumes the Platform contract; no tenant, identity or execution authority |

- Workbench is built from its repository and deployed wherever the customer needs it: Cloudflare Pages, Netlify, Lovable, Replit or a local dev host.
- The Workbench implementation is recovered from the local standalone app at `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`. `packages/workbench-ui` must carry that implementation or a reviewed successor; its current file is a 2-line re-export of `apps/platform/src/workbench` and is a compatibility shim, not the recovered Workbench.
- A repository boundary is not an authority boundary. Only `spineworkspace-live-1` publishes Platform releases; Marketplace publishes listings; Workbench publishes a frontend artifact.
- The registry in `packages/workbench-config/src/domain-workbenches.ts` currently declares the domains (founderops, account-success, technical-account-success, sales, marketing, content, service, support, productengineering, businessops, finance-revops, ops, humanresources, legal, personal, docs, brandstore, orgmemory). Declared domains are configuration, not proof of operational coverage.
- Existing applications retain provider authority. No new per-domain runtime.
- The Docs application is recovered from `spineworkspace-live/apps/docs`, then versioned against the released Platform contract. It is not rebuilt from scratch.
- Binding is served by the full stack — Platform API/SDK, Spine Network MCP, MCP registry and tenant pool, connector sync, webhook/pub-sub, batch and workflow — never by a single API path.
- Consolidation may rename a service; it may not silently drop a capability. Section 18 records the source-to-target recovery inventory.

---

## 4. Runtime topology, transport and binding surfaces

Binding is not a single API call path. Five surfaces converge on the same Gateway, capability resolution and governance chain:

| Binding surface | Used by | Path |
|---|---|---|
| **Platform API / SDK** | Customer apps, Workbench, partner frontends | HTTPS → Gateway → services |
| **Spine Network MCP** | AI hosts (ChatGPT, Claude, Cursor, Kimi), approved server-side tools | Streamable HTTP MCP → MCP Connector → Gateway |
| **MCP registry and tenant MCP Pool** | Discovery, eligibility, tenant-scoped tool resolution | L1 global registry → L2 tenant catalog → L3 profile projection → tenant Pool |
| **Scheduled and incremental sync** | Connector sync workers | Connector → Loader → Pipeline → Fabric |
| **Push, batch and workflow** | Webhook ingress, bulk import, queued jobs | Webhook ingress / batch job / workflow → Pipeline → Fabric |

```
Browser → Workbench static build (any host)
        → Platform Gateway (verified session, tenant, role, policy)
        → projection / context / capability services
        → Spine Fabric and provider adapters

AI host → Spine Network MCP → MCP Connector → same services and policy contracts
Connector sync / webhook ingress / batch / workflow → Pipeline → Fabric
```

- **All five surfaces share one authority chain.** MCP is not a side channel: it resolves the same tenant, role, capability and policy as the API. An authorization failure is terminal and never falls through to another transport.
- **MCP registry layers stay separate.** The global registry declares what exists; the tenant catalog declares what this organization has connected; the profile projection declares what a workload may load. The tenant MCP Pool is the runtime resolution boundary.
- **Pub/sub and batch are first-class binding paths.** Webhook ingress and Cloudflare Queues carry event-driven sync; workflow and task services carry long-running and batch jobs. They write through the same pipeline and Fabric contracts.
- **API/SDK is the default frontend transport.** MCP is the interoperable protocol for AI hosts and approved server-side tool invocation; UI widgets do not make raw MCP calls.
- **Portable build contract:** the Workbench artifact is configured only with `PLATFORM_API_BASE_URL`, `CLERK_PUBLISHABLE_KEY` and an allowed-origin list. No host-specific code paths.
- **One primary frontend host** is certified (Netlify or Cloudflare Pages). Other hosts run the same artifact; they are not separate release targets.
- Connector credentials never reach the browser. The frontend calls Platform lifecycle APIs, never a provider directly.
- If host delegation is unavailable, show a connection requirement or a supported handoff. Never fake success.

---

## 5. Data topology: Spine Fabric is multi-plane

Spine Fabric is the complete multimodal infrastructure fabric, not a SQL database alias. It spans eight substrates and two storage families, and keeps lineage across all of them.

| Fabric substrate | What it holds | Persistence |
|---|---|---|
| **SQL** | Typed tenant, identity, binding, profile, plan, receipt and operational records | Relational tables |
| **JSONB** | Versioned payloads, provenance, mappings and evidence | JSON/JSONB columns |
| **Object storage** | Documents, files, images, media and exports | S3-compatible store (R2, S3 or Spaces) with manifest and HEAD readback |
| **Identity and relationships** | Canonical entity links and account relationships | `fabric_relationships` |
| **Revision log** | Append-only history, sync and agentic-run evidence | `fabric_revisions` |
| **Projections** | Role-authorized Workbench, KPI, search and Account 360 views | Projection index |
| **Evidence planes** | A_structured, B_context, C_memory; User, Work and Organization memory layers | Record classification |
| **Trust states** | Adaptive schema, drift, canonical promotion; missing evidence stays `not_measured` or `not_observed` | Record and promotion state |

**Persistence adapters support both MySQL and Postgres** (`packages/database/src/fabric.ts` selects `mysql2` or `postgres`). Postgres is the forward store under this plan; MySQL remains a supported legacy adapter until the migration is complete. Neither adapter defines Fabric — the substrates above do.

| Store | Role | Owns |
|---|---|---|
| **Neon Postgres** | Forward fortress relational store | Fabric records and artifacts metadata; tenants, workspaces, membership, bindings, work items, plans, approvals, receipts, audit, billing state |
| **S3-compatible object storage** | Object plane | Fabric artifacts, with checksum, byte length and readback evidence |
| **Cloudflare D1** | Operational | Continuity sessions, checkpoint indexes, projections that must sit at the edge |
| **Cloudflare KV / Durable Objects / Queues** | Operational | Caches, coordination, execution queues, rate state |
| Provider systems | Source authority | CRM, support, billing, communication records |

**Rules**

- The browser never talks to Neon, Supabase, D1, object storage or a provider secret directly.
- Fabric records are addressed by tenant, workspace and canonical ID; every record carries source provider, connection, external record ID, evidence class, observed time and version.
- An artifact is verified by readback against its manifest, not by assuming the write succeeded.
- The MySQL migrations in `packages/database/migrations/*.sql` are a supported adapter today. They are not the definition of Fabric and not the forward schema. The Postgres path in `packages/database/migrations/replit/0002_fabric_spine_plane.sql` is the direction; the cutover decision remains open.
- Projections carry scope identity, projection ID/version, `asOf`, source freshness, entities, relationships, KPIs, signals, evidence references, allowed actions, pagination and typed partial/error state.
- Never equate `null`, `0`, `unavailable` and `unauthorized`.
- KPI definitions carry formula, numerator/denominator, window, unit, source, freshness, target, thresholds and coverage. The frontend does not calculate competing authoritative KPIs.

---

## 6. Identity and onboarding

1. User arrives via a domain hostname, the marketing site, or an existing host plugin.
2. **Clerk** authenticates through the One Auth experience, configured against Neon. Clerk issues the session and organization claims; the Gateway verifies issuer, audience and expiry, then maps them to canonical tenant, workspace, user and role. Neon is the fortress store those identifiers resolve against; any Neon row policy uses the verified claims, never a client-supplied tenant. The browser receives no Neon connection string.
3. The Gateway validates issuer, audience, expiry and resolves canonical `TenantId`, `UserId`, `Role`, workspace membership and account scope. Client-supplied tenant or role is never authority.
4. **Host discovery comes first.** Identify the host environment — ChatGPT, Claude, Cursor, Kimi, or the customer's own app — and enumerate the tools, MCP servers, plugins and OAuth connections already connected to it. Discovery is read-only and copies no credentials.
5. Present the discovered capabilities, their owning environment and their gaps. The host retains connection ownership; Spine records references, scopes, health and evidence.
6. Organization setup captures business model, industry, departments, roles, goals and existing tools, pre-filled from discovery where possible. Reuse an existing organization; resume idempotently; no duplicate tenant.
7. Explicit consent; the organization admin activates tenant-scoped bindings; user delegation stays user-scoped where required.
8. Schema AI aligns the discovered tools to the organization Base Spine Schema. Platform provisions the logical tenant MCP Pool and effective capabilities, ingests and normalizes into Spine Fabric, calculates KPIs and signals.
9. Workbench bootstrap resolves profile, permissions, entitlements, navigation, capabilities, connector health and projection freshness.
10. Scope switching is server-verified; scoped caches are cleared on change. Denied scope returns 403 with no fallback to a broader scope.

---

## 7. Domain model: manifest, not repository

Each domain is one manifest entry describing:

- domain ID and display name;
- supported role and business-model profiles;
- routes and screen IDs;
- projection IDs;
- required and optional capabilities (for example `crm.accounts.read`, not a named provider);
- entity types;
- KPI definitions or templates;
- account scoping rules;
- Canvas templates (when Canvas ships);
- compatible SDK/API version range.

The Platform resolves the actual tenant-authorized connector, tool and entitlement. Capability identifiers stay stable. New eligible packages become discoverable without a frontend redeploy unless new rendering semantics are genuinely required.

**Adding a domain is a pull request that adds a manifest entry**, plus an optional screen component only when the domain needs UI that the shared shell cannot express. It adds no repository, pipeline, DNS record, Clerk origin or deployment.

**First domain:** Founder Ops. The next domains are added only against a real customer need.

---

## 8. Unified shell and navigation

Three first-class experiences inside the authorized shell:

1. **Human Workbench** — domain screens, work queues, approvals.
2. **AI Workbench** — one role-aware Twin/Agentic Home. Twin coordinates the domain and specialized agents; it is not a second runtime and no agent gets its own shell. No second Twin.
3. **Platform** — the shared customer console, embedded or routed with the session preserved. No second Platform.

Role-aware navigation with server-side permission checks independent of visibility.

- **Top bar:** global search, organization/workspace selector, account selector, notifications, profile, experience switch.
- **Sidebar:** Home; My Work (Inbox, Tasks, My Queue, Approvals, Notifications, Recent Work, Favorites); Communications; Personal (Notes, Knowledge, Brainstorming); Activity; domain work views; Platform management where authorized.
- **Home:** Priority Work, Recent Activity, Quick Actions, Key Context, Goals Progress, Spine Insights.
- Header and footer expose `asOf`, freshness, source and projection status without exposing secrets.

---

## 9. Screen-to-Platform binding

| Surface | Platform responsibility | Interaction |
|---|---|---|
| Sign-in / setup | One Auth, membership, registry | Authenticate, resume, choose organization |
| Home / My Work | Projection, work, continuity, priority signals | Read, filter, open entity |
| Inbox / Communications | Authorized message and event projections | Read, draft, governed action |
| Tasks / Queue | Work items, capabilities, action runs | Read, propose, track execution |
| Approvals | Governance and policy | Read permitted proposals; approve or reject only with authority |
| Goals / KPIs / Signals | Metrics, evidence, lineage | Drill into definition, source, impact |
| Accounts / entities | Entity360 and relationships | Account-scoped query, source links |
| Notes / Knowledge | Knowledge, continuity, canvas persistence | Governed content CRUD; draft vs truth |
| Twin / AI Workbench | Twin, domain and specialized agents, context, capability plans | Ask, prepare, assign, inspect proposal |
| Integration Manager | Registry, connections, MCP Pool | Discover, consent, activate, revoke |
| Administration | Entitlements, users, roles, policies, audit | Authorized configuration via Gateway |
| Application / Canvas | Shared projections and action contracts | Switch modes without changing authority |

Known candidate contract paths from the earlier report — capabilities/status, workbench/mcp-pool, projections/spineworkspace, govern/approvals, operations/services — must be verified against current handlers, OpenAPI and `platform-contract.json` before implementation. Reconcile the SDK governance path (`/api/v1/governance/*` vs `/api/v1/govern/approvals*`) and member approval visibility. Do not infer implementation from a 401.

For every screen, record: route → component → contract → handler → test → deployment → external verification.

---

## 10. Projections and frontend contract

- Gateway returns versioned, policy-filtered projections. No raw database access.
- Shared SDK provides request cancellation, scoped query cache, deduplication, pagination, bounded retry, correlation IDs and typed errors.
- Cache keys include verified tenant, workspace, account, user, role and projection version. Protected cache is never shared across scope.
- No token or credential persistence in `localStorage`; use the approved Clerk session mechanism and the secure server boundary. CSRF protection for cookie mutations; explicit CORS and origin allowlists.
- UI states: loading, not connected, permission denied, not entitled, unsupported contract, empty, stale, partial, degraded, retry, operational.
- No fabricated metrics. Live data is shown as synced only with real evidence.

---

## 11. Human decision and AI execution

```
signal/evidence → inspect context → Twin or permitted user prepares proposal
→ Platform resolves capability and provider → freezes plan (payload, hash, target, policy, expiry)
→ authorized human approves/rejects/requests change
→ Hermes verifies the immutable plan and current authority
→ executes via authorized connector
→ provider readback → reconcile/promote verified truth
→ audit and continuity → refresh projections
```

- The frontend renders proposal intent, target provider/account, changed fields, evidence, impact, approval authority and exact plan revision.
- No optimistic success for provider writes. Approval is not completion.
- Use idempotency keys and status lookup; never retry an ambiguous write blindly.
- Disable stale approvals after material plan changes, scope changes or revocation.
- The server enforces approval and policy even if the UI is bypassed.
- Native Workbench content edits follow their own authorized policy; not every personalization is forced through provider-write governance.

---

## 12. Scope and phases

| Phase | Priority | Deliverables and exit criteria |
|---|---|---|
| **W0 Decisions and recovery inventory** | P0 | Freeze the open decisions in section 15. Build the source-to-target recovery matrix (section 18): 32 services, 38 packages, `apps/docs`, `infra/secrets`, `infra/config`. Inventory the domain registry, actual screens, host mappings and current contracts. No new repositories beyond the four-repository estate. |
| **W1 Contracts and SDK** | P0 | Pin the current contracts, session adapter, projection client, capability/action and error types. Contract tests against handlers and OpenAPI. Reconcile the governance path. Recover `spine-network`, `spine-entities`, `mcp-bridge`, `rbac`, `tenancy` and `webhooks` from source where the target has no replacement. |
| **W2 Clerk against Neon** | P0 | Clerk issuer configured against Neon, claim mapping to canonical tenant/workspace/role, external tenant sign-in, authorized scopes and profile, onboarding resume, denial tests. |
| **W3 Founder Ops vertical** | P0 | One real projection with evidenced KPIs, one governed action end to end: propose, approve, execute, read back, reconcile, reopen in another authorized interface. Headless path works without Workbench login. |
| **W4 Shell, docs and second domain** | P1 | Shared shell, role-aware navigation, three experiences, scope switching. Recover `apps/docs` and version it. One additional domain added by manifest only, as proof of the one-entry cost. |
| **W5 Release and operations** | P0 minimum | GitHub Actions pipelines per repository (Platform, Marketplace, Workbench), environment config, host mapping, observability, rollback, external verification receipts. |

**Deferred until after the first external customer:** Marketplace publication, Canvas Mode, the remaining domain rollout, multi-host certification beyond the primary host.

**Critical path:** recovery inventory and decisions → contracts and binding stack → Clerk/Neon bootstrap → Founder Ops slice → shell and manifest proof → release.

---

## 13. Verification gates

- **Contracts:** current SDK against OpenAPI and handlers; unknown routes surfaced clearly; backwards compatibility.
- **Auth:** external tenant onboarding; scope switching; cross-tenant and cross-account denial; member approval *read* versus *decision* permission; revocation; no secrets in bundles or logs; XSS/CSRF tests.
- **Projections:** real source data; KPI evidence; stale, empty, partial and error cases; cache isolation; App/Canvas parity once Canvas exists.
- **Actions:** frozen hash; approval authority; idempotency; revocation; provider success and failure; readback and reconcile; audit; no duplicate write.
- **Interoperability:** same tenant context and allowed capability through an external MCP host, a customer UI and Workbench; no Workbench login required for headless use.
- **Release:** pinned SDK versions; explicit artifact and commit; declared host and routes; approved promotion; rollback. Do not deploy routes config that accidentally removes domains.
- **UX:** keyboard navigation, screen reader labels, responsive layouts, measured projection latency and bundle budgets. Set numerical SLOs after the first baseline.
- **Observability:** correlation ID across frontend, Gateway and provider; redacted logs; connector freshness; action status; release provenance.

---

## 14. Configuration budget

This is the section that keeps the plan honest.

| Event | Configuration added |
|---|---|
| New domain | **One manifest entry** in `packages/workbench-config`; optionally one screen component. No repo, pipeline, DNS, Clerk origin or deployment |
| New application | Only Marketing, Platform or Docs. Adding a fourth requires an explicit decision |
| Workbench host | One build artifact and three values: API base URL, Clerk publishable key, allowed origins |
| New connector | Platform registry and tenant binding; no frontend change |
| New capability | Manifest capability ID; Platform resolves the tenant route |
| New environment | One release profile; services on Cloudflare, frontend on the primary host |

Steady-state operating surfaces: **3 application hosts, 1 Workbench build, 3 pipelines (Platform, Marketplace, Workbench), 1 Clerk project, 1 Neon database, 1 Cloudflare account.** The source repository is read-only and runs no pipeline. Anything that adds a repo, pipeline or per-domain deployment needs a separate justification.

---

## 15. Open decisions

1. **Forward relational store.** Fabric is adapter-neutral today (MySQL and Postgres). Decide whether the MySQL plane migrates to Neon Postgres or is frozen as a legacy adapter while Postgres becomes the only forward schema. This blocks schema-dependent work.
2. **Primary frontend host.** Netlify or Cloudflare Pages for the Workbench build. One is certified; the other is documented as "same artifact".
3. **Docs recovery.** Replace the 13-file Vite scaffold in `apps/docs` with the source `apps/docs` application from `spineworkspace-live` (Next.js, design-system, SDK). Decide versioning and which API/SDK/MCP generations it documents.
4. **Pricing and payments.** Public price canon, plan structure, Razorpay/Stripe split, and which pages must change.
5. **Workbench implementation and packaging.** Source of record: `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` (18 files: App, CustomerZeroWorkspace, TwinActions, auth, data, memory, Clerk). Package it as `packages/workbench-ui` with a standalone entry. The current 2-line re-export of `apps/platform/src/workbench` is a compatibility shim, not the implementation. Reconcile the platform-embedded variant (1,361 lines, including a 975-line `CustomerZeroWorkspace`) against the local source and keep one implementation.
6. **Clerk–Neon claim mapping.** Issuer, audience, organization claim, workspace/role mapping and allowed origins for development and production.
7. **Binding stack recovery.** Which source services are recovered, consolidated or retired: `mcp-gateway`, `ai-provider-mcp`, `deployment-mcp`, `dev-mcp`, `integration-management-mcp`, `provider-management-mcp`, `connector-sync`, `webhook-ingress`, `workflow`, `signals`, `projection`, `twin-orchestrator`, `one-access`, `capability`, `billing`, `task-management`, `telemetry`.
8. **Fourth repository identity.** Create or move a Spineorg repository for the Workbench, sourced only from the local standalone app above. `SpineInnovTech/human-workbench` is not the source. Confirm name, ownership, default branch and release pipeline.

---

## 16. Non-goals

- No 13 domain repositories.
- No separate Marketplace runtime authority; the Marketplace repository publishes listings, not execution.
- No Bitbucket or CircleCI lane.
- No per-domain authentication, data store, connector runtime, MCP server, agent or governance path.
- No second Twin or second Platform.
- No Canvas Mode in the first release.
- No fabricated metrics or optimistic write success.
- No deployment, customer-data mutation or marketplace submission authorized by this plan.

---

## 17. Deliverables

- This revised plan.
- Domain manifest schema and the Founder Ops manifest.
- Screen-to-contract matrix for Founder Ops.
- Contract tests and the Clerk/bootstrap proof.
- Founder Ops external acceptance receipt: permitted read, denied cross-tenant read, signed approval, one provider effect, matching readback, refreshed Work revision.
- Release and rollback record for the first deployment.
- Source-to-target recovery matrix, signed off before build work starts.

---

## 18. Source-repository recovery inventory

The consolidated repository is smaller than the source platform. That may be deliberate consolidation, but it must be proven capability by capability, not assumed. The comparison below was taken on 13 December 2026 between `/Users/nirmal/Github/spineworkspace-live` (branch `ci/bitbucket-gates`, commit `c59fc94`) and `Spineorg/spineworkspace-live-1` (`main`, commit `05d2215`).

| Inventory | Source | Consolidated | Delta |
|---|---|---|---|
| Services | 46 | 21 | 32 source services absent; 7 consolidated-only services |
| Packages | 62 | 35 | 38 source packages absent; 11 consolidated-only packages |
| Applications | 6 (`admin`, `agentic-home`, `docs`, `marketing`, `platform`, `web`) | 3 (`docs`, `marketing`, `platform`) | `web`, `admin`, `agentic-home` absent. Current `apps/docs` is a 13-file Vite scaffold, not the source Next.js Docs application |
| Workbench | Local standalone app `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` (18 files) | `packages/workbench-ui` is a 2-line re-export of `apps/platform/src/workbench` | The package does not contain the Workbench implementation; the local app is the source of record |
| SQL migrations | 129 | 132 | No loss; consolidated has additional migrations |
| MCP registry | 94 entries in `config/capabilities/mcp-global.json` | registry file present | Runtime services behind the registry are absent |

### Source services absent from the consolidated repository

| Group | Services |
|---|---|
| MCP estate | `mcp-gateway`, `ai-provider-mcp`, `deployment-mcp`, `dev-mcp`, `integration-management-mcp`, `provider-management-mcp` |
| Sync, intake and jobs | `connector-sync`, `webhook-ingress`, `workflow`, `folder-watcher`, `session-logs` |
| Intelligence and work | `signals`, `projection`, `twin-orchestrator`, `twin-local`, `agent-registry`, `capability`, `core-engine`, `context`, `context-fetch`, `task-management`, `schema-ai`, `iw-agent-runtime`, `huggingface-inference` |
| Identity and administration | `one-access`, `admin` |
| Data and operations | `spine`, `store`, `telemetry` |
| Commerce and surface | `billing`, `marketplace-installation`, `workbench` |

### Source packages absent from the consolidated repository

`adapters`, `analytics`, `api`, `auth`, `auth-connectors-mfe`, `auth-onboarding-mfe`, `bootstrap`, `context`, `core`, `db`, `descope-mcp`, `design-system`, `discovery-fabric`, `domain-shells`, `gateway-sdk`, `handoff-adapters`, `hermes-spine-memory`, `host-platform-connector`, `integration-tests`, `intelligence`, `kernel`, `knowledge-bank-ui`, `loader`, `mcp-bridge`, `memory`, `one-access-ui`, `operator-auth`, `orchestrator`, `platform-mfe`, `rbac`, `skills`, `spine-entities`, `spine-network`, `spine-schema-generator`, `spineworkspace-mcp-tool-connector`, `tenancy`, `ui`, `webhooks`.

### Source-only infrastructure and application assets

- `apps/docs` — Next.js application (design-system, SDK, types and UI dependencies). The current `apps/docs` in the consolidated repo is a 13-file Vite scaffold and does not carry this implementation.
- `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` — the standalone Workbench implementation (18 files: App, CustomerZeroWorkspace, TwinActions, auth, data, memory, Clerk). This is the only Workbench source of record.
- `infra/secrets/registry.yaml` — secret reference registry.
- `infra/config/` — `adk`, `connectors`, `mcp`, `models.yaml`, `spine-network` runtime configuration.
- `apps/web` — the source Workbench host, reference only; its shell is not the Workbench implementation to recover.
- `apps/admin` and `apps/agentic-home` — operator and agentic surfaces; confirm whether their functions now live inside `apps/platform` before retiring them.

### Recovery rules

1. **Recovery is by capability, not filename.** For every source asset, record `source path → target path → status` as `recovered`, `consolidated` or `retired`.
2. **Nothing is retired by omission.** A capability is retired only with a decision-register entry and a reason; silence is not a decision.
3. **P0 before build:** `apps/docs`; `mcp-gateway` plus the registry/pool runtime; `connector-sync`, `webhook-ingress`, `workflow`; `one-access`, `rbac`, `tenancy`; `infra/secrets`, `infra/config`; packages `spine-network`, `spine-entities`, `mcp-bridge`, `webhooks`.
4. **P1 after the first vertical:** `signals`, `projection`, `twin-orchestrator`, `task-management`, `telemetry`, `admin`, `store`, `session-logs`.
5. **A renamed service is a consolidation, not a recovery.** Record the mapping — for example `services/spine → services/spine-fabric`, `services/one-access → services/one-auth` plus authorization, `services/marketplace-installation → services/marketplace` — and confirm the target actually implements the source capability.
6. **W0 does not exit until the matrix is complete** and every P0 row has an owner, a target and a verification path.
