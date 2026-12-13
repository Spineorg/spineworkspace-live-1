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
| Repository | `iworg/spineworkspace-live` | `Spineorg/spineworkspace-live-1` |
| Applications | 13 domain Workbenches, each a repo, plus Marketplace repo | **Three applications:** Marketing, Platform, Docs. Workbench is a portable surface, not a fourth app |
| Domains | 13 separate repos, 21 domain packages | **One registry and one manifest per domain** in this repository |
| First journey | Account Success / Technical Account Success | **Founder Ops** |
| Hosting | Workers vs Netlify left open per domain | **Cloudflare first for services**; one primary frontend host; the same static build runs on Netlify, Lovable, Replit or a dev host |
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

### Open

1. **Forward relational store.** Fabric already runs on MySQL or Postgres adapters. Does the existing MySQL plane migrate to Neon Postgres, or is it frozen as a legacy adapter while Postgres becomes the only forward schema? This blocks schema-dependent work.
2. Primary frontend host for the Workbench build: Netlify or Cloudflare Pages.
3. Docs application generator and versioning scope.
4. Public pricing, plan and payment canon.
5. Workbench packaging form: library plus standalone entry.
6. Resolved 2026-12-13: `apps/workbench` moves to `packages/workbench-ui` as the portable package with the standalone entry.

---

## 3. Repository and application boundaries

| Surface | Owns | Does not own |
|---|---|---|
| `apps/marketing` | Public narrative, pricing, services, entry points | Customer data, execution |
| `apps/platform` | Platform Console, onboarding, integrations, context, Twin, governance, execution, administration | Domain presentation |
| `apps/docs` | Versioned API, SDK and MCP guides | Runtime authority |
| Workbench surface (portable package + static build) | Shell, routes, domain presentation, screen composition, local UI state, Canvas templates | Credentials, canonical data, tenant provisioning, independent AI runtime |
| `packages/workbench-config` | Domain registry and manifests: roles, routes, projections, capabilities, entity types, KPI templates | Business truth |
| `packages/workbenches` | Domain view definitions | Privileged authority |
| `packages/sdk` | Versioned types, API clients, session adapter, query keys, error conventions | Privileged authority |
| Platform Gateway | Verified session, tenant/role/account authorization, routing, policy, rate limits | Domain presentation |
| Spine Fabric (`packages/spine-fabric`, `services/spine-fabric`, `packages/database/src/fabric.ts`) | Structured, context and memory records; relationships; revisions; artifact manifests; S3-compatible object storage with readback; projection index | Provider authority, tenant provisioning, domain presentation |
| Platform services | Identity, registry, integration lifecycle, MCP Pool, projections, intelligence, Twin, Hermes, audit | Mandatory Workbench adoption |

**Rules**

- One repository. One release pipeline. One version line.
- Workbench is built from this repository and deployed wherever the customer needs it: Cloudflare Pages, Netlify, Lovable, Replit or a local dev host.
- The registry in `packages/workbench-config/src/domain-workbenches.ts` currently declares the domains (founderops, account-success, technical-account-success, sales, marketing, content, service, support, productengineering, businessops, finance-revops, ops, humanresources, legal, personal, docs, brandstore, orgmemory). Declared domains are configuration, not proof of operational coverage.
- Existing applications retain provider authority. No new per-domain runtime.

---

## 4. Runtime topology and transport

```
Browser → Workbench static build (any host)
        → Platform Gateway (verified session, tenant, role, policy)
        → projection / context / capability services
        → Spine Fabric and provider adapters

External AI host → Spine Network MCP → same services and policy contracts
```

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
2. **Clerk** authenticates through the One Auth experience.
3. The Gateway validates issuer, audience, expiry and resolves canonical `TenantId`, `UserId`, `Role`, workspace membership and account scope. Client-supplied tenant or role is never authority.
4. Organization setup captures business model, industry, departments, roles, goals and existing tools. Reuse an existing organization; resume idempotently; no duplicate tenant.
5. Discover authorized integrations; resolve compatible, verified capabilities.
6. Explicit consent; the organization admin activates tenant-scoped bindings; user delegation stays user-scoped where required.
7. Platform provisions the logical tenant MCP Pool and effective capabilities, ingests and normalizes into Spine Fabric, calculates KPIs and signals.
8. Workbench bootstrap resolves profile, permissions, entitlements, navigation, capabilities, connector health and projection freshness.
9. Scope switching is server-verified; scoped caches are cleared on change. Denied scope returns 403 with no fallback to a broader scope.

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
2. **AI Workbench** — one role-aware Twin/Agentic Home. No second Twin.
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
| Twin / AI Workbench | Shared Twin, context, capability plans | Ask, prepare, assign, inspect proposal |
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
| **W0 Decisions and inventory** | P0 | Freeze the six open decisions. Inventory the domain registry, actual screens, host mappings and current contracts. No new repos. |
| **W1 Contracts and SDK** | P0 | Pin the current contracts, session adapter, projection client, capability/action and error types. Contract tests against handlers and OpenAPI. Reconcile the governance path. |
| **W2 Clerk and bootstrap** | P0 | Clerk issuer configuration, external tenant sign-in, authorized scopes and profile, onboarding resume, denial tests. |
| **W3 Founder Ops vertical** | P0 | One real projection with evidenced KPIs, one governed action end to end: propose, approve, execute, read back, reconcile, reopen in another authorized interface. Headless path works without Workbench login. |
| **W4 Shell and second domain** | P1 | Shared shell, role-aware navigation, three experiences, scope switching. Docs application. One additional domain added by manifest only, as proof of the one-entry cost. |
| **W5 Release and operations** | P0 minimum | GitHub Actions pipeline, environment config, host mapping, observability, rollback, external verification receipts. |

**Deferred until after the first external customer:** Marketplace publication, Canvas Mode, the remaining domain rollout, multi-host certification beyond the primary host.

**Critical path:** decisions and contracts → Clerk/bootstrap → Founder Ops slice → shell and manifest proof → release.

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

Steady-state operating surfaces: **3 application hosts, 1 Workbench build, 1 GitHub pipeline, 1 Clerk project, 1 Neon database, 1 Cloudflare account.** That is the target. Anything that adds a repo, pipeline or per-domain deployment needs a separate justification.

---

## 15. Open decisions

1. **Forward relational store.** Fabric is adapter-neutral today (MySQL and Postgres). Decide whether the MySQL plane migrates to Neon Postgres or is frozen as a legacy adapter while Postgres becomes the only forward schema. This blocks schema-dependent work.
2. **Primary frontend host.** Netlify or Cloudflare Pages for the Workbench build. One is certified; the other is documented as "same artifact".
3. **Docs application.** Generator and scope: static build from Markdown, or a versioned docs framework. Which API/SDK versions it documents.
4. **Pricing and payments.** Public price canon, plan structure, Razorpay/Stripe split, and which pages must change.
5. **Workbench packaging.** Resolved 2026-12-13: `packages/workbench-ui` is the package and dev entry; no separate `apps/workbench` remains.
6. **Clerk configuration.** Current allowed-origin list and issuer/audience values for development and production.

---

## 16. Non-goals

- No 13 domain repositories.
- No separate Marketplace repository.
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
