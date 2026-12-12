# 13-Agent User Domain and Platform Review

**Review date:** 2026-12-13  
**Source baseline:** `main` commit `b980609f949b67715da9f41adcb16153c38d01ad`  
**Review method:** 13 independent read-only review lanes with lead verification and consolidation  
**Coverage:** 21 domain packages, common Platform, integrations, memory/Fabric, agents, services, security, infrastructure, and operations

## 1. Evidence rules

This report distinguishes four states:

- **Implemented source:** code or declarative contracts exist in the reviewed tree.
- **Fixture-verified:** local tests or preview checks pass against synthetic data; this is not production evidence.
- **Live evidence missing:** a real provider, tenant, deployment, independent readback, or reconciliation has not been observed.
- **Source defect/gap:** an implementation, contract reference, validation, or wiring correction is required.

No domain metric, account, health score, forecast, connector state, or operational count in the Customer Zero blueprint is treated as live business evidence. Declarative Workbench views are not counted as rendered production screens.

## 2. Review coverage

| Reviewer | Assigned scope |
| --- | --- |
| R01 | Common Platform, user experience, onboarding, identity, headless contracts, and `platform-administration` |
| R02 | `founder`, `book-of-records` |
| R03 | `sales`, `revops` |
| R04 | `cs`, `account-success` |
| R05 | `marketing`, `campaigns` |
| R06 | `finance`, billing, subscriptions, collections, and commercial controls |
| R07 | `operations`, `ops` |
| R08 | `product`, `engineering` |
| R09 | `technical-account-success`, `support` |
| R10 | `business-intelligence`, `knowledge-management` |
| R11 | `brandstore`, `people`, `legal`, and public Marketing alignment |
| R12 | Connectors, Mapping Studio, MCP, host federation, Continuity, memory, and Fabric |
| R13 | Agents, models.dev, Service Management, governance, security, observability, infrastructure, deployment, and release operations |

The role-authorized Customer Zero registry contains 18 domains. The complete `@spineworkspace/workbenches` package adds `people`, `legal`, and `platform-administration`, producing 21 reviewed domain packages.

## 3. Declarative domain inventory

The 21 packages contain **236 view definitions, 42 entity definitions, 78 KPI definitions, 51 signals, 70 capabilities, 34 role bindings, 22 Twin profiles, and 26 workflow definitions**. These are contract counts, not evidence of live activation.

| Domain | Views | Entities | KPIs | Capabilities | Twin profiles | Workflows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `founder` | 11 | 2 | 4 | 3 | 1 | 0 |
| `sales` | 12 | 6 | 6 | 10 | 2 | 3 |
| `account-success` | 30 | 3 | 6 | 7 | 1 | 3 |
| `cs` | 18 | 1 | 3 | 2 | 1 | 1 |
| `technical-account-success` | 11 | 1 | 3 | 3 | 1 | 1 |
| `finance` | 13 | 2 | 4 | 4 | 1 | 2 |
| `revops` | 14 | 2 | 4 | 4 | 1 | 2 |
| `ops` | 17 | 3 | 4 | 4 | 1 | 3 |
| `operations` | 17 | 2 | 3 | 2 | 1 | 1 |
| `engineering` | 15 | 3 | 5 | 4 | 1 | 2 |
| `product` | 7 | 2 | 3 | 3 | 1 | 1 |
| `marketing` | 13 | 2 | 5 | 5 | 1 | 2 |
| `business-intelligence` | 7 | 1 | 3 | 2 | 1 | 0 |
| `campaigns` | 10 | 1 | 3 | 2 | 1 | 0 |
| `knowledge-management` | 7 | 1 | 3 | 2 | 1 | 0 |
| `support` | 8 | 1 | 5 | 5 | 1 | 2 |
| `brandstore` | 9 | 1 | 2 | 2 | 1 | 0 |
| `book-of-records` | 11 | 2 | 3 | 2 | 1 | 0 |
| `people` | 2 | 2 | 3 | 1 | 1 | 1 |
| `legal` | 2 | 2 | 3 | 1 | 1 | 1 |
| `platform-administration` | 2 | 2 | 3 | 2 | 1 | 1 |

## 4. Executive assessment

**Overall verdict: broad implemented source and fixture coverage; not production-ready.** All 21 domain packages compile. Eighteen domains have generic role-authorized Workbench projections and Customer Zero fixture acceptance. People, Legal, and Platform Administration are additional declarative packages rather than active Customer Zero domains.

The reviews do **not** recommend a framework rewrite or another application consolidation. The required work is activation discipline and targeted correction:

1. **Stop-ship security and evidence defects:** authorize Service Management probes, disable placeholder connector success, and preserve local credential hygiene.
2. **One canonical domain registry:** the 21-domain Workbench package, 18-domain role registry, 13-key schema registry, projection registry, and runtime agent/capability registries do not share a complete mapping. Establish one source and generate projections.
3. **Contract-to-runtime gaps:** many declarative views, entities, KPIs, Twin profiles, roles and workflows lack runtime bindings. These are not production screens or executable capabilities.
4. **Real Fabric and production dependencies:** object upload/binary readback, dependency-level readiness, live identity/persistence, and a real deployed target remain incomplete.
5. **Independent production proof:** live OAuth, provider execution, independent readback, reconciliation, model-provider usage, cross-host execution, and external-tenant isolation remain unobserved.
6. **Conditional commercial activation:** paid Billing has specific MySQL TLS, checkout idempotency, abuse-control and entitlement gates.

The correct release strategy is a **small Customer Zero production slice**, not simultaneous activation of all 21 domains.

## 5. Domain and reviewer findings

### R01 — Common Platform and Platform Administration

**Implemented:** one 76-module operations shell, four-step onboarding with frozen plans, six role mappings across 18 active domains, Customer Zero tenancy, environment profiles, headless contracts, Schema Registry, Entity360, Documentation, and Service Management. One Auth JWT verification fails closed when not configured; Customer Zero remains preview-gated.

**Source findings:**

- **P0 security:** `serviceManagement.probe` is a `publicQuery` mutation (`apps/platform/api/platform-router.ts:96-99`) that causes outbound HTTP requests through `probeServices` without verifying the caller. Add centralized One Auth middleware and an operator permission check before enabling the route outside development.
- **P1 authorization consistency:** `apps/platform/api/middleware.ts:29-30` exposes only `publicQuery`; authorization is procedure-specific rather than middleware-enforced. Introduce authenticated and operator procedures while retaining intentional public read-only catalog endpoints.
- **P1 activation:** `platform-administration` is exported from the Workbench package but has no `domainViews` entry or `roleDomains` mapping (`contracts/role-domains.ts:31-133`). It is declarative and unreachable, not an active administration Workbench.
- **P1 readiness:** `/health/ready` derives health from `SERVICE_OBSERVED_AT` (`apps/platform/api/boot.ts:88-95`), while `/api/health/ready` checks configuration presence rather than real database connectivity (`apps/platform/api/services/environment-configuration.ts:52-92`). Unify the compatibility endpoints and add dependency probes before production traffic admission.
- **P2 activation:** Schema Registry is sample-backed; governed schema persistence is still required for production schema evolution.

### R02 — Founder and Book of Records

**Implemented:** Founder has executive pulse, decision and operating-plan views, cross-functional workflows, and read-only executive reviews. Book of Records has decision, commitment and institutional-timeline projections with knowledge workflows. Both are fixture-verified through the 18-domain Customer Zero acceptance path.

**Source findings:**

- **P1 canonical taxonomy:** the schema registry uses `Executive` while runtime contracts use `founder` (`packages/spine-schema/src/business-domain-coverage.ts:26-39`; `packages/spine-schema/src/kpi.ts:14-27`). Add an explicit canonical mapping rather than maintaining parallel domain vocabularies.
- **P1 schema parity:** `book-of-records` has no matching reference in `packages/spine-schema/src`, despite its Workbench and Customer Zero contracts. Add its canonical/satellite schema and KPI ownership before activating it as a governed system of record.
- **P2 dead/schema duplication:** detailed Founder Ops tables in `packages/spine-schema/src/domain-schemas/internal-domain.ts` are not connected to the Customer Zero Founder blueprint. Reconcile or explicitly retire the unused model.
- **P2 test depth:** Book of Records is covered by global Customer Zero assertions but lacks focused contract and provenance tests.

### R03 — Sales and Revenue Operations

**Implemented:** Sales has 12 declarative views, six entity contracts, six KPIs, ten capabilities, two Twin profiles, and three workflows; RevOps has 14 views and forecast, territory, quota, renewal, collection, and campaign linkages. CRM, communication and finance workflows are proposal-only or read-only with governed external mutations.

**Source findings:**

- **P1 contract completeness:** `packages/workbenches/src/revops/entities.ts:3-28` defines only `territory` and `quota`, while its views reference pipeline, forecast, commission, cohort, metric and other entities. Map those references to canonical entities or add the missing definitions; do not interpret this as absence of the separate production database adapters.
- **P1 runtime binding:** `packages/accelerators/src/runner.ts:50-60` returns a random score for unimplemented packs. It is labeled `simulated`, but these packs must remain excluded from production evidence until explicit deterministic bindings exist.
- **P1 KPI coverage:** `packages/mapping-studio/src/runtime.ts:100-128` implements evaluators only for `win-rate` and `nrr`; other registered KPI templates correctly return `unavailable`. Implement and test each formula before claiming automatic KPI activation.
- **P2 ownership clarity:** Sales territory and forecast views reference RevOps component exports (`packages/workbenches/src/sales/views.ts:80-102`). Confirm intentional reuse or assign a single owner to avoid divergent domain projections.
- **P2 scaffold hygiene:** `apps/platform/db/schema.ts` remains an unused starter scaffold. The authoritative persistence lives under `packages/database`; mark or remove the scaffold so it cannot be mistaken for the production schema.

### R04 — Customer Success and Account Success

**Implemented:** both domains have active generic Workbench projections and Customer Zero fixture coverage. Customer Success Manager receives `account-success`, `cs`, `support`, and `sales`; Founder receives all 18 active domains. Account Success also has a rich canonical account-success schema and cross-provider Account 360 fixtures.

**Source findings:**

- **P1 domain ownership:** `cs` is aliased to `account-success` in `packages/workbench-config/src/work-packages.ts`, while both maintain separate manifests and overlapping views. Ratify the boundary—lifecycle/customer outcomes versus commercial account ownership—and assign one projection owner per shared view.
- **P1 declarative UI activation:** the `cs` and `account-success` packages reference `@/components/domain-views/...` paths that are not present in the current application. Their generic Workbench views work, but the additional declarative views are not rendered screens. Map them to the real renderer or implement the components; do not create placeholder screens.
- **P1 schema mapping:** Account Success has twelve rich schema tables but only three simplified Workbench entity contracts. Add an explicit canonical-to-Workbench mapping instead of allowing two independent entity models.
- **P2 KPI/test coverage:** Workbench KPI source strings are not connected to certified evaluators, and the packages lack isolated contract tests.

### R05 — Marketing and Campaigns

**Implemented:** campaign command, content operations, audience intelligence, campaign calendar, launch readiness, and learning-library views exist. Customer Zero includes campaign execution, marketing sync, and brand publication review. Founder receives both domains through `allDomains`; external campaign sends are marked governed-only.

**Source findings:**

- **P1 workflow parity:** `packages/workbenches/src/campaigns/context.ts:14` has an empty workflow array although Customer Zero declares `campaign-execution` for Campaigns. Add the governed workflow or explicitly mark the Workbench contract as non-executable.
- **P1 KPI referential integrity:** Campaign conversion and spend KPIs reference `conversions`, `impressions`, and `spend` fields that are absent from the local Campaign entity (`packages/workbenches/src/campaigns/kpis.ts`; `entities.ts`). Align formula dependencies with canonical fields.
- **P1 send-path proof:** `marketing.email.send` requires approval at the capability level, but no explicit Workbench workflow demonstrates that send path. Add an approval-gated workflow and live acceptance before enabling external sends.
- **P2 role specialization:** Founder can access both domains, but there is no specialized Marketing/Campaign role in `roleDomains`. Add one only when that user journey is activated.
- **P2 entity coverage:** lead, audience, experiment, template, attribution, and other view references need canonical mappings rather than domain-local placeholder entities.

### R06 — Finance, Billing, and Commercial Controls

**Implemented:** provider-neutral billing contracts, Razorpay and Stripe adapters, signed raw-body webhooks, immutable event evidence, replay/stale-event controls, tenant-scoped entitlement projections, independent readback, reconciliation, MySQL/PostgreSQL stores, migrations, and Billing tests. Finance Workbench contracts remain declarative and are not yet a live billing dashboard.

**Source findings:**

- **P0 paid-launch security:** the MySQL Billing pool is created without production TLS options (`packages/database/src/billing.ts:296-310`). Require CA-verified TLS before production payment acceptance; PostgreSQL already uses `rejectUnauthorized: true`.
- **P1 paid-launch idempotency:** Razorpay stores a checkout key in provider notes (`apps/platform/api/services/billing-provider.ts:201`) but has no durable atomic checkout-operation table. Unattended retries must not be called duplicate-proof. Add atomic operation persistence and safe retry semantics.
- **P1 abuse control:** add per-workspace checkout/concurrency limits before exposing hosted subscription creation.
- **P1 conditional entitlement:** the agent runner does not check Billing entitlement (`packages/agents/src/runner.ts:21-79`). If paid entitlement gates agent usage, enforce it at one common execution boundary rather than relying on individual agents.
- **P2 documentation drift:** `docs/BILLING_ANALYSIS.md:107` retains a stale PostgreSQL TLS warning even though current source verifies certificates.

### R07 — Operations and Ops

**Implemented:** Operations has strong schema and Workbench coverage for projects, milestones, resources and delivery. Ops has 17 declarative views, request fulfilment, daily control and request-catalog projections, with governed external updates. Business Operations and IT/Ops queues are related but not identical.

**Source findings:**

- **P1 canonical registration:** `ops` is absent from the legacy `WorkbenchId`, generated role Workbench registry, and 13-key domain-coverage registry. Add explicit mappings through the canonical domain registry rather than separate one-off registrations.
- **P1 capability binding:** no registered agent binds the declarative `ops.*` capabilities. They are contracts, not executable operations; bind semantic capabilities and authorized routes before activation.
- **P2 schema ownership:** Ops-related internal operations and security/compliance structures are nested inside the Operations schema. Confirm the intended business-ops versus IT-ops boundary and ownership.
- **P2 runtime components:** several declarative view imports need confirmation against the real renderer; generic active views are not affected.

### R09 — Technical Account Success and Support

**Implemented:** TAS has integration health, architecture review, technical escalation and engineering evidence workflows. Support has queue, escalation and resolution-knowledge projections plus tested support context derivation. Escalation capabilities and external mutations require approval.

**Source findings:**

- **P1 canonical coverage:** `TechnicalAccountSuccess` is absent from `packages/spine-schema/src/business-domain-coverage.ts`; TAS and Support are absent from the legacy `WORKBENCH_DEFINITIONS`. Register their canonical mappings before claiming full schema-driven activation.
- **P1 role/skill binding:** declarative `tam`, `support-agent`, and `support-lead` roles and several Twin skill IDs are not bound to the six canonical Platform roles or the active agent skill registry. Map or remove these declarations during activation.
- **P1 declarative UI activation:** the nineteen TAS/Support component references are not current application screens. Reuse the real projection renderer or implement the views; do not use stubs as acceptance evidence.
- **P2 specialization:** dedicated TAS/Support agents are optional; the existing Connector Audit and Data Quality agents already cover the workflow boundaries.

### R10 — Business Intelligence and Knowledge Management

**Implemented:** BI has metric catalog, analysis library, operating briefs, executive review and KPI deviation operations. Knowledge Management has knowledge graph, freshness queue, source coverage, document lifecycle and knowledge-sync operations. Both have active role-authorized generic Workbench views.

**Source findings:**

- **P1 canonical KPI lineage:** `BusinessIntelligence` and `KnowledgeManagement` are absent from `KPIDomain` and the 13-key `DomainKey` registry, with no matching KPI family/catalog entries. Register definitions, owners, formulas and evidence lineage before calling their KPIs certified.
- **P1 entity mismatch:** BI locally defines `report` while Customer Zero uses KPI/metric/signal/insight/evidence; Knowledge Management defines `article` while the blueprint uses document/note/relationship/evidence. Document canonical mappings or align the contracts.
- **P1 workflow parity:** both declarative workflow arrays are empty despite Customer Zero operations. Mark them non-executable or add the corresponding governed workflows.
- **P2 test and role depth:** add isolated contract tests and map specialized BI/Knowledge roles only when those journeys are activated.

### R11 — Brand Store, People, Legal, and Public Marketing

**Implemented:** Brand Store has Customer Zero fixture coverage and Founder access through `allDomains`. People and Legal are additional declarative packages, not active Customer Zero domains. Public Marketing is a separate site and correctly does not render internal Workbench data.

**Source findings:**

- **P1 workflow parity:** Customer Zero declares `brand-publication-review`, while `packages/workbenches/src/brandstore/context.ts` has no workflows. Align the executable contract before brand publication activation.
- **P1 People identity:** `people` conflicts with the separate `humanresources` projection and hostname. Choose one canonical domain ID, projection and public hostname before activation.
- **P1 People governance:** `people.onboarding` references `people.requisition.create` and uses `governancePolicy: "allowed"` (`packages/workbenches/src/people/index.ts:113-121`). The capability creates a requisition rather than an onboarding checklist; correct the semantic reference and require appropriate approval.
- **P1 Legal alignment:** the projection registry and Workbench package expose different view/entity models. Establish one Legal contract and role mapping before activation.
- **P1 component activation:** Brand Store, People, and Legal declarative component references are not evidence of runtime screens. Their current status is source-only except for Brand Store's generic Founder Workbench views.
- **P2 brand/KPI consistency:** Brand Store entity and KPI fields, workflow declarations, and projection styling need a single owner and validation suite. Public Marketing alignment is a content-review task, not a runtime defect.

### R08 — Product and Engineering

**Implemented:** Product has roadmap, release, feedback and adoption workflows with Linear, GitHub and PostHog fixtures. Engineering has delivery, release, incident, escalation and service-evidence workflows with GitHub, Linear, CircleCI and Cloudflare fixtures. Both have active generic Workbench views and relevant canonical schema tables.

**Source findings:**

- **P1 contract completeness:** Product views reference `product`, `release`, and `user` without matching local entity contracts; Engineering views reference sprint, PR, deployment, system, metric, test, documentation, debt, vulnerability and data-flow entities that are not locally defined. Map these to the Base Spine Schema or add validated definitions before activating the declarative views.
- **P1 registry fragmentation:** the legacy `WORKBENCH_DEFINITIONS` contains only eight workbenches, while the active package exports 21. Synchronize through one canonical registry rather than adding another independent list.
- **P1 Twin binding:** `product-twin` and `engineering-twin` are declarative profiles without direct entries in the runtime agent registry. Bind them to existing authorized agents/Twin profiles or mark them unavailable; new agents are not automatically required.
- **P1 projection ownership:** `engineering.spineworkspace.com` aliases to `productengineering`, while a separate 15-view Engineering Workbench remains declared. Choose the canonical projection and prevent divergence.
- **P2 KPI validation:** pseudo-SQL KPI source strings are not checked against a certified evaluator or catalog. Add structural formula and dependency validation instead of relying on string presence.

### R12 — Integrations, MCP, Continuity, Memory, and Fabric

**Implemented:** host adapters and Kimi observation, semantic capability contracts, Mapping Studio, connector packages, organization memory and governed-execution persistence, 29-tool public MCP parity, Continuity services, Infisical resolution, and independent fixture/readback tests. Authorization denial remains terminal, and AI observations do not write canonical truth directly.

**Source findings:**

- **P0 multimodal Fabric:** `packages/spine-fabric/src/storage.ts` implements configuration validation, `headObject`, and manifest readback, but no real `putObject`/`getObject` or streaming binary path. `services/connector/src/index.ts:177-193` also routes file/upload requests through `env.STORE`, with no corresponding Store service source in this repository. Implement and independently verify the storage path before production file/document/media claims.
- **P0 connector honesty:** `packages/connectors/src/placeholders.ts:34-51` returns `true` from `testConnection()` and an empty successful sync for remaining placeholder adapters. Change these to explicit `unsupported`/`not_implemented` states so Monday, Trello, ClickUp, ServiceNow, ActiveCampaign and BambooHR cannot appear healthy.
- **P1 CI parity:** `packages/connectors/src/__tests__/mcp-pool.parity.test.ts:25` reads `services/mcp-connector/tool-manifest.json`, while the canonical artifact is `services/mcp-connector/contracts/public-tools.json`. Correct the path and include this package in the authoritative test gate.
- **P1 federation activation:** cross-host continuity types and handoff inspection exist, but no independent live cross-host execution/readback proof was found. Keep federation in contract/preview status until the runtime handoff and evidence path are demonstrated.
- **P2 optional providers:** Supermemory and remaining placeholder connectors must stay optional and explicitly unavailable until implemented and authorized.

### R13 — Agents, Models, Service Management, Infrastructure, and Operations

**Implemented:** twelve scoped runtime agents, model-provider catalog and OpenAI-compatible transport, Service Management declarations/probes, secrets and observability packages, MySQL/PostgreSQL migrations, multiple deployment targets, release/SBOM tooling, and dry-run deployment manifests. These are substantial source and fixture capabilities, not live deployment evidence.

**Source findings:**

- **P0 local credential hygiene:** the ignored, untracked local `infra/docker/.env.production` contains non-placeholder credential-shaped values, including credential-bearing database URLs and provider tokens. It is **not tracked in `main`**. Keep it excluded, do not publish or copy it into artifacts, move values through the approved secret flow, and rotate any value that is genuinely live. Its multi-endpoint JWKS value must also be replaced by one canonical endpoint before identity activation.
- **P0 authorization:** the unauthenticated Service Management probe identified in R01 is a production stop-ship item.
- **P1 AWS determinism:** `infra/aws/main.tf:123-140` combines `for_each = toset(...)` with positional `index(...)` for port assignment. Replace positional indexing with an explicit service-to-port map.
- **P1 production Compose wiring:** `x-service-defaults` is declared but never merged into services (`infra/docker/docker-compose.prod.yml:2-7`). Apply the anchor or set restart policy, environment loading, and database dependencies explicitly per service.
- **P1 rollback evidence:** `infra/hooks/rollback.sh` creates only a proposal message. Implement a target-specific governed rollback runbook and verify restoration/readback; do not describe the hook as an executed rollback.
- **P1 readiness and probe policy:** add real dependency checks and define which health endpoints are intentionally unauthenticated versus privately probed. Do not place credentials in probe URLs.
- **P2 release evidence:** add `pnpm-lock.yaml` to SBOM checksums (`tools/sbom.mjs`) and validate model-provider response shapes before extracting content (`packages/models.dev/src/gateway.ts`).
- **Conditional target gaps:** AWS omits the main Platform task and Compose omits `spine-guide`; close these only when those targets/services are selected. Empty GCP service defaults are an intentional safety gate, not a defect.

## 6. Mandatory production backlog

### P0 — Stop-ship before any real tenant or provider activation

| Gate | Required closure |
| --- | --- |
| Credential safety | Preserve the ignored local environment file exclusion; do not publish credential-shaped values. Move genuine secrets through the approved vault flow and rotate any live exposed value. No history purge is indicated for the reviewed `main`, because the file is untracked. |
| API authorization | Add One Auth middleware and operator authorization to Service Management probes and other privileged procedures. Preserve intentional public read-only endpoints. |
| Connector honesty | Replace placeholder `testConnection() === true` and empty successful sync behavior with explicit unsupported states. |
| Real Fabric storage | Implement an authorized object write/read path and the Store binding target; prove binary readback, content length, tenant scope and failure behavior independently. |
| Dependency readiness | Unify `/health/ready` and `/api/health/ready`; add real database connectivity and required dependency probes with timeouts and sanitized failures. |
| Production foundation | Choose one target and configure One Auth, authoritative membership, durable persistence, migrations, secrets, a single JWKS endpoint, real resource IDs and deployed health/readiness. |
| Governed live proof | Complete one real connector read and one explicitly approved write through provider execution → independent readback → reconciliation → audit. Provider acknowledgement alone is insufficient. |
| Scope control | Keep Customer Zero fixtures, preview principals, sample MCP data and development fallbacks disabled in production. Do not activate all domains by default. |
| Paid Billing, if enabled | Require production MySQL TLS before payment acceptance. |

### P1 — Required before the associated domain or runtime claim

| Gate | Required closure |
| --- | --- |
| Canonical domain registry | Ratify one domain ID and ownership map covering all 21 packages, including `Executive`/`founder`, `people`/`humanresources`, `cs`/`account-success`, and `engineering`/`productengineering`. Generate role, schema, projection, hostname and capability mappings from it. |
| Domain contract validation | Add structural tests for unique IDs, role default views, view/entity references, KPI dependencies, workflow capability references, Twin/skill bindings and runtime component resolution. The Workbench package currently has no isolated test suite. |
| Runtime projection ownership | Map declarative views to the real renderer or implement their components. Do not count unresolved `componentRef`/`importPath` declarations as screens and do not use stubs as acceptance evidence. |
| Canonical schema and KPI lineage | Close missing domain registrations and entity mappings; bind KPI formulas to certified evaluators and real canonical coverage. Implement formulas beyond `win-rate` and `nrr` before automatic KPI claims. |
| Workflow and agent bindings | Align empty workflow arrays with Customer Zero operations, map declarative roles/Twin skills to authorized runtime agents, and preserve approval gates for sends, escalations, publications and external writes. |
| Live MCP/federation/model evidence | Verify an authenticated public MCP call, one real cross-host handoff with evidence, and one real model response with usage, budget and scoped run readback. |
| Deployment correctness | Fix AWS port mapping, Compose defaults, local JWKS configuration, target-specific Platform/service omissions, and rollback/restore procedures before selecting those targets. |
| CI and persistence acceptance | Correct the connector parity artifact path, include the affected package in CI, and run PostgreSQL-dependent tests against a real test database. Add lockfile evidence to the SBOM. |
| Paid commercial controls | Add atomic checkout-operation persistence, retry/concurrency protection, live signed-event/readback acceptance, dunning policy and a common entitlement enforcement boundary. |
| Operational acceptance | Record live logs/metrics/traces and alerts, tenant-isolation acceptance, backup restoration and rollback drills. |

### Per-domain activation checklist

A domain may move from preview to production only when it has:

1. A canonical domain ID and schema/entity ownership.
2. An authorized role and runtime Workbench projection.
3. Valid view, entity, KPI, workflow and capability references.
4. Certified KPI formulas with actual canonical coverage.
5. Bound Twin/agent skills with no autonomy expansion.
6. Real connector authorization and source evidence.
7. Governed execution/readback for every consequential write.
8. Isolated contract tests plus live production acceptance.

## 7. Optional expansion roadmap

These items should follow—not precede—the mandatory gates:

- Additional connector and industry packs, including completion of the remaining placeholder providers.
- More domain-specific screens after the real projection renderer and canonical registry are established.
- Additional model providers, evaluation suites and optimization strategies.
- Dedicated domain agents only where existing agents cannot own the capability; more agents are not inherently progress.
- Additional deployment targets after the first target has independent production evidence.
- Usage-based rating, enterprise invoice-first collection and richer billing portals after core paid-launch controls.
- Google ADK, Coda Pack, Supermemory, accelerator packs and other optional ecosystem integrations.
- Public Marketing expansion and additional solution content, kept separate from internal Workbench evidence.

## 8. Release recommendation

### Phase 0 — Immediate stop-ship correction

Close credential hygiene, Service Management authorization, placeholder connector success, and the paid-Billing MySQL TLS issue if Billing is in scope. Do not deploy or activate providers during this phase.

### Phase 1 — Platform production foundation

Select one deployment target. Configure One Auth and membership, durable persistence and migrations, secrets, a single JWKS endpoint, dependency-level readiness, real resource bindings, logging and alert rules. Verify a target-specific rollback and database restore.

### Phase 2 — Canonical domain and contract hardening

Implement the canonical domain registry and generate downstream mappings. Add the domain validation suite, correct broken references, unify projection ownership, and explicitly mark non-executable declarative packages.

### Phase 3 — Minimum viable Customer Zero production slice

Activate only the domains supported by the first real evidence path. The slice must prove:

- one real user and tenant/workspace membership;
- one real connector ingestion;
- one approved provider write with independent readback and reconciliation;
- one real document/file upload and binary readback;
- one authenticated MCP call;
- one real model response with usage and scoped run evidence;
- healthy dependency readiness and a successful rollback/restore drill.

### Phase 4 — Evidence-led domain expansion

Expand one domain at a time using the per-domain checklist. Do not infer readiness from the 108/126 fixture checks or from the number of declared views. Complete all 18 live-provider proofs before claiming full Customer Zero production coverage; activate People, Legal and Platform Administration only after their specific registry and governance corrections.

### Phase 5 — External tenants and paid activation

Proceed only after external tenant isolation, production onboarding/readback, operational acceptance and the conditional Billing controls are closed. Replit, additional clouds, additional connectors and additional agents remain optional expansion paths.

**Final disposition:** retain the current framework and unified application. Prioritize correctness, canonical domain governance, real infrastructure and independent production evidence over further feature or domain growth.

## 9. Review limitations

- This was a read-only source, contract, test and evidence review; no production deployment, provider OAuth, payment collection, Terraform apply or canonical reconciliation was performed.
- Reviewer findings were consolidated only after lead verification. Overbroad claims—such as treating declarative views as missing generic Workbench UI, treating ignored local environment files as tracked source, or treating starter scaffolds as the authoritative database—were corrected in this report.
- The `@spineworkspace/workbenches` build passed during lead verification. Full monorepo build and Node 22 regression evidence remains as recorded in `docs/IMPLEMENTATION_ACCEPTANCE.md`.
