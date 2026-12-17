# SpineWorkspace Project Knowledge

## Document control

- **Repository:** `Spineorg/spineworkspace-live-1`
- **Knowledge commit:** `72e39a414889a3f49f148b25699103dd309d187e`
- **Contract family:** `2026-11-28.PLATFORM-RUNTIME.V1`
- **Product promise:** **Context you own. AI you rent. Approval in between.**
- **Evidence policy:** declaration is not observation; execution is not reconciliation; missing evidence is never rendered as success.

### Infrastructure decisions — 13 December 2026

[ADR-2026-12-13-01](canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) supersedes the runtime-allocation and release-authority clauses recorded earlier in this document:

- **Runtime:** Cloudflare is the primary target for the Platform and services; Google Cloud is a dormant, opt-in foundation.
- **Release authority:** GitHub `Spineorg/spineworkspace-live-1` and GitHub Actions only. Bitbucket Pipelines and CircleCI do not gate or publish releases.
- **Data:** Neon PostgreSQL is the fortress database and canonical business truth; Cloudflare D1, Durable Objects, KV, R2, and Queues own operational state. MySQL migrations are legacy and frozen.
- **Identity:** Clerk is the canonical identity provider and One Auth issuer; `neon-auth-session` is not a target boundary label.
- **Applications:** Marketing, Platform, and Docs are the three applications; Workbench is a portable surface deployable to Cloudflare, Netlify, Lovable, Replit, or local development.
- **First journey:** Founder Ops. Account Success and other role domains remain available but do not gate the first release.

Statements in this document that describe Google Cloud as primary or Bitbucket as the release authority are historical records superseded by that ADR.

### Customer app topology amendment — 15 December 2026

[ADR-2026-12-15-01](canonical/adr/ADR-2026-12-15-01-marketing-first-three-app-journey.md) supersedes the 13 December application-topology clauses without changing their runtime, identity, data, or release decisions. The customer product apps are Marketing, Platform, and Workspace. Marketing starts the journey and routes users to Workspace or organization administrators, integration experts, and founders to Platform. Docs remains a separate supporting site. The Workspace UI currently runs from the portable Workbench package. Production app URLs and the Workspace host remain unconfirmed.

The current Replit setup uses `.replit` with its Node 22 module and pnpm 9.15.9 boot command; this checkout has no `replit.nix`. Development preview serves Marketing on port 3000 and proxies same-origin paths to the separate Platform and Workspace servers on internal ports 3001 and 3002. The production run command remains Platform. Earlier port and Nix-file descriptions below reflect the older repository snapshot.

This document describes the repository as it exists at the knowledge commit. It is not a production health claim, a customer-count claim, or a statement that every deployment target is currently live.

### Decisions update — 2026-12-13

The [runtime, topology and authority decisions](decisions/2026-12-13-runtime-topology.md) supersede the statements below where they conflict: GitHub is the only release authority; the target application set is Marketing, Platform and Docs; Workbench is packaged as a portable surface rather than a fourth application; Neon Postgres is the fortress database and Cloudflare the operational layer; Clerk provides One Auth; Founder Ops is journey 01.

### Local working-tree update — integration-led Platform Services, 2026-12-11

The marketing application now leads with connecting the applications customers already use and turning their signals into source-linked, meaningful KPIs. Customers are not required to adopt another product destination: the same Platform context and KPI definitions can serve Human Workbench, customer-owned frontends through APIs, SDKs, and events, approved AI hosts through authenticated MCP, and headless workflows.

A dedicated `#/services` route presents four practitioner-led Platform Services: integration architecture, connector implementation, KPI intelligence, and Workbench and frontend enablement. Its engagement model is Frame → Connect → Prove → Extend. Homepage, Platform, Company, navigation, footer, metadata, and working-session CTAs connect to this offer. The public copy describes the founder's enterprise customer-success and integration-architecture background without adding customer results, certifications, partnerships, or performance claims.

This is a marketing and service-offer update, not a new runtime service or a live-provider execution claim. The marketing production build and browser route, service-selection, CTA, mobile-navigation, appearance, responsive-overflow, and console checks pass in the local working tree. The marketing lint command remains blocked by the repository's missing ESLint 9 flat configuration. These changes are local and uncommitted; no deployment or publication occurred.

## 1. Product architecture

Spine is an independently consumable intelligence Platform with three optional customer-facing applications and a supporting service layer.

| Surface | Responsibility | Independent release boundary |
|---|---|---|
| `apps/marketing` | Public product narrative, platform, integration-led services, workbench, solutions, and company pages | Static frontend |
| `apps/platform` | Onboarding, integrations, bindings, context, Twin, governance, execution, observability, and administration | Dynamic React + Hono/tRPC application |
| `apps/docs` | Versioned product, API, SDK and MCP documentation generated from canonical sources | Static frontend |
| `packages/workbench-ui` | Role-aware operational work, domain views, Application and Canvas modes; portable entry point | Host-neutral frontend package |
| `services/*` | Identity, marketplace, MCP pool, MCP connector, Spine Fabric, execution, and gateway contracts | Independent service packages |
| `packages/*` | Shared runtime, database, models, agents, integrations, observability, and secrets | Versioned runtime packages |

The Platform can be consumed without Human Workbench: headlessly, through the Platform Console, through Workspace, through supported AI hosts, or through a customer-built UI using the same contracts.

### Product boundaries

- **One Auth and Platform** own identity, membership, installation, authorization, activation, effective capability, execution, and verification.
- **Marketplace** owns public discovery and distribution metadata, not installation or execution authority.
- **Human Workbench** is a separate registered application. It is not embedded in the Platform shell.
- **Agentic Home** lives inside Platform. Twin is the single digital representative; it delegates to agents, tools, and software without making agents the product.
- **Operator Console** is a separate internal staff experience and is not a customer surface.

Platform sign-in uses a real Clerk session when `VITE_CLERK_PUBLISHABLE_KEY` is configured. The browser requests the `spine-runtime` JWT template and forwards it only as a tRPC bearer token. Backend One Auth still verifies issuer, audience, tenant/workspace membership, runtime profile, and profile membership. With no Clerk configuration, preview sign-in is disabled rather than simulated.

## 2. Connected customer lifecycle

### Entry journeys

1. **Platform first** — CTO, integration architect, administrator, or developer integrates systems and exposes governed context through APIs and MCP.
2. **Workspace first** — founder, business leader, sales manager, or customer success professional enters a unified working environment.
3. **AI host first** — a user discovers Spine Network MCP through ChatGPT, Claude, Cursor, or another supported host and wants persistent business context and governed actions.
4. **Organization invitation** — an employee inherits authorized organization context, integrations, capabilities, and role-specific views.

All four paths preserve the original entry intent through One Auth and resolve identity, organization, membership, roles, permissions, entitlements, and destination. There are no separate Platform, Workspace, Marketplace, or MCP accounts.

### Organization onboarding

Onboarding follows four explicit steps:

1. **Organization** — name, business model, industry, role, workspace, environment, and identity/issuer evidence.
2. **Business** — operating profile, focus, objectives, and KPI targets.
3. **Connect** — organization-level applications and runtime profile selection.
4. **Activate** — review and freeze an immutable provisioning plan.

Captured context includes:

- tenant and ownership boundary
- product, service, or hybrid business model
- industry and role
- operating profile and primary focus
- business objectives and KPI targets
- existing applications
- governance and runtime profile

Product organizations emphasize ARR, retention, adoption, and expansion. Service organizations emphasize utilization, project margins, delivery milestones, and satisfaction. Hybrid organizations combine both models. These choices affect operational projections, not merely labels.

The plan is hash-bound and does not create a tenant, workspace, OAuth grant, or runtime authority. Actual provisioning requires a verified runtime principal, the configured Platform provisioning endpoint, and independent readback.

## 3. Main guided journey

The primary Platform journey is:

1. Overview
2. Connector Marketplace
3. Integration Manager
4. Activation Manager
5. Profile & Runtime Bindings
6. Memory & Knowledge
7. Context Bundles & Projections
8. Twin Home & Chat
9. Approvals & Execution
10. Hermes Executions & Readback
11. Fortress Audit & Traces
12. Observability & Health
13. Members & One Access
14. Application Registry
15. Usage & Metering

Every core screen exposes its current step, previous/next actions, shared organization/workspace/environment scope, and the evidence required to continue. A searchable Module Index retains access to all 63 modules without turning navigation into a flat feature list.

Develop & Consume adds four customer modules: SDK Manager, Schema Registry, Entity360, and Documentation. SDK Manager distinguishes the published `iw-spine-network@1.1.0` MCP package from unpublished SDK contract previews. Schema Registry provides a typed tRPC read service with proposal-only changes. Entity360 combines records, relationships, source evidence, and a resizable inspector. Documentation is searchable, deep-linkable, and downloadable inside Platform. These surfaces use the same authorization and evidence contracts as the guided journey.

### Platform stage model

| Stage | Customer activity |
|---|---|
| Discover | Explore integrations and capabilities |
| Connect | Authorize existing applications |
| Configure | Set up mappings, schemas, policies, and pipelines |
| Build | Create connectors, capabilities, workflows, and generated code |
| Activate | Publish authorized capabilities into the tenant MCP Pool |
| Understand | Explore entities, relationships, and business context |
| Govern | Configure policies, approvals, and execution boundaries |
| Monitor | Inspect health, logs, usage, and execution receipts |
| Consume | Access capabilities through APIs, SDKs, MCP, or Workspace |

The Platform remains independently consumable at every stage.

## 4. Role-to-domain Workbench mapping

Role selection during onboarding determines the authorized domain projections. It does not create a separate role-view taxonomy: the existing domain registry and its views are reused.

| Role | Authorized domains |
|---|---|
| Founder / Executive | All 18 existing domain registries |
| CTO / Integration Architect | engineering, technical-account-success, operations, business-intelligence, ops |
| Platform Administrator | ops, knowledge-management, book-of-records, business-intelligence |
| Customer Success Manager | account-success, cs, support, sales |
| Developer | engineering, product, operations, business-intelligence |
| Team Member | ops, cs |

### Existing domain views

The registry includes founder, sales, cs, marketing, finance, operations, product, engineering, account-success, technical-account-success, business-intelligence, campaigns, knowledge-management, revops, support, brandstore, book-of-records, and ops.

Examples of preserved views:

- Account Success: **Account 360, Renewal Risk, Onboarding, Executive Briefing**
- Founder: **Company Pulse, Decision Register, Operating Plan**
- Sales: **Deal Room, Pipeline Inspection, Stakeholder Map**
- Customer Success: **Customer 360, Lifecycle, Success Plans**
- Marketing: **Campaign Command, Content Operations, Audience Intelligence**
- Finance: **Financial Overview, Spend Control, Close Workspace**
- Operations: **Operations Control, Capacity Planning, Process Library**
- Product: **Product Portfolio, Discovery Evidence, Roadmap**
- Engineering: **Engineering Overview, Service Catalog, Decision Records**
- Technical Account Success: **Technical Account 360, Integration Health, Architecture Reviews**
- Business Intelligence: **Metric Catalog, Analysis Library, Operating Briefs**
- Campaigns: **Campaign Calendar, Launch Readiness, Learning Library**
- Knowledge Management: **Knowledge Graph, Freshness Queue, Source Coverage**
- Revenue Operations: **Revenue Command, Data Quality, GTM Processes**
- Support: **Support Queue, Escalation Room, Resolution Knowledge**
- Brand Store: **Asset Library, Guidelines, Review Queue**
- Book of Records: **Decision Register, Commitments, Institutional Timeline**
- Ops: **Operations Queue, Daily Control, Request Catalog**

Application and Canvas modes render the same records and onboarding objectives. Canvas adds editable local working notes without writing canonical data.

## 5. Runtime profiles

| Profile | Environment | Evidence level | Additional predicates | Release channels | Preview principal |
|---|---|---:|---|---|---|
| Development | dev | 3 | None beyond kind requirements | experimental, preview, stable | Allowed only for explicit development previews |
| Customer Zero | prod | 4 | Tenant isolation | preview, stable | Forbidden |
| External Customer | prod | 5 | Tenant isolation and independent readback | stable | Forbidden |

Every profile is deny-by-default. A client-selected profile is not proof of membership or entitlement.

### Compile-time bindings

`apps/platform/contracts/marketplace-bindings/` contains deterministic profile projections generated from one source revision. Each document includes:

- source revision and profile document
- discovery count and kind breakdown
- current evidence level, predicates, and proofs
- runtime level and predicate requirements
- SHA-256 checksum
- explicit `installationGranted: false` and `executionGranted: false`

Current projections contain:

- Development: 1,083 discoverable listings
- Customer Zero: 1,082
- External Customer: 1,082
- Zero installable listings by current evidence across all profiles

### Runtime bindings

Runtime resolution evaluates a trusted principal, verified profile membership, tenant/workspace scope, listing evidence, tenant binding, and matching unexpired plan approval. It never accepts the selected profile tab as proof.

Execution follows:

**Proposal with planHash → Human Approval → Executing → Verifying Readback → Reconciled → Fortress Audit**

A changed, denied, expired, or mismatched plan cannot dispatch. Approval without readback does not produce reconciliation.

## 6. Integration and context contracts

### Connector lifecycle

Lifecycle stages are independent:

**Available → Installed → Bound → Enabled → Healthy → Authorized → Executable**

A catalog listing, installation, host discovery, route, health check, or OAuth handshake never implies execution permission.

Connector examples include Salesforce, HubSpot, Slack, Notion, Google Drive, and Zendesk. Provisioning supports user and organization binding subjects. Provider-specific OAuth remains separately consented where required.

### Normalization route

Provider mappings pass through:

**Analyze → Classify → Filter → Refine → Extract → Validate → Sanity → Normalize**

Mappings and transforms require Plan Freeze approval before becoming live. Preview output does not mark a route live.

### Memory planes

- **Organizational Memory:** tenant-scoped verified syncs and approved promotions
- **Personal Memory:** user-only isolation and never shared unless deliberately promoted
- **Agentic Memory:** bounded episodes and workflow traces, separated from policy authority

Four hard walls:

1. No cross-workspace memory
2. AI output never directly pollutes canonical truth
3. Private and shared memory remain separate unless deliberately shared
4. Nothing executes without explicit human approval

Context Bundles include actor scope, included entities, redacted fields, source revision, freshness SLA, and reader parity for humans, Twin, Workbench, and MCP.

## 7. Data and persistence

`packages/database` provides MySQL 8.4 schema and idempotent migrations/seeds for:

- tenants
- workspaces
- principals
- connection records
- runtime bindings
- evidence proofs
- onboarding plans
- execution receipts
- audit events
- model routes
- agent runs

The migration is non-destructive and includes foreign keys, uniqueness constraints, and scope indexes. Seeds cover all three profiles and their work/evaluation model routes.

Onboarding persistence uses an idempotent store contract: local memory by default, MySQL when `ONBOARDING_PERSISTENCE=mysql` and `DATABASE_URL` are configured. Repeated writes preserve the same planHash and frozen plan rather than duplicating or replacing it.

Migration and compiled-binding assets are packaged with the runtime, so they resolve correctly both in the monorepo and in the `/app` production root.

### Organization living memory and Replit projection

Organization memory uses an append-only model rather than static organization fixtures. `organization_profiles` stores the verified tenant/workspace, business model, industry, role, objectives, and applications. `organization_memory_events` stores organization and connector events with monotonic revisions, evidence, correlation IDs, plan hashes, payload, and occurrence time. The memory store has no update/delete path.

Workbench reads `GET /api/organization-memory/projection`. Connector additions go through `POST /api/organization-memory/connectors`, which creates `connector.proposed` with `dispatched: false` and `readback: not_observed`. The projection immediately updates organization objectives, role-authorized domains, Integration Health, Source Coverage, Daily Control, Account 360, recent events, and the memory revision. Production projection and writes require One Auth; the local preview is disabled when `REPLIT_DEPLOYMENT=1`.

The same schema and idempotent development seed exist for MySQL and Replit PostgreSQL. Replit setup uses `.replit`, `replit.nix`, `replit.md`, and `.agents/skills/spine-workspace/SKILL.md`. PostgreSQL migrations are generated through Drizzle and applied only through an approved migration command. Replit publishes one external Platform port and keeps Workbench and Marketing development-only. `replitManagedMigrations=false` prevents unapproved production schema changes.

### Host ingestion, OODA, and governed Loop Flow

Host-authorized connectors feed `POST /api/ingestion/sync`: host read → provenance-preserving normalization → deduplicated Fabric append → Workbench projection. The sync journal prevents duplicate ingestion and prevents an inbound change from automatically triggering another outbound write. The projection keeps the latest event per connection while preserving the complete event history.

Twin interactions share those same contracts: Store in Spine captures user-authored context for governed review; Ask your Twin assembles authorized context and a next-action recommendation; Assign your Twin freezes an objective; Approve Twin's Action invokes the existing governed execution lifecycle. There is no unrestricted Execute or Automate control.

Outbound actions use `prepare_action` → human approval → provider execution → independent `get_entity_detail` readback. The result reconciles only when every expected field matches. Approval replay is idempotent, readback mismatch leaves canonical memory unchanged, and a second tenant cannot resolve the binding or record. The standalone execution service proxies to this lifecycle rather than returning a fixed reconciliation result.

## 8. Models.dev and agent runtime

### models.dev

The provider catalog includes OpenAI, Anthropic, Google Gemini, xAI Grok, Azure AI, and HuggingFace. Provider records distinguish:

- admitted versus runnable
- credential configured versus key not configured
- declared versus observed

Routes define a primary model, fallback model, budget, token limit, and temperature per runtime profile. A missing provider key or endpoint returns `not_configured`; it is never silently bypassed.

Read-only evaluations are explicitly simulated, with no provider latency or cost asserted. Real inference occurs only through a configured OpenAI-compatible provider endpoint and is marked observed when returned.

### Agents

Registered agents:

- Twin coordinator
- Connector Audit Agent
- Renewal Agent
- Evidence Agent
- ChurnShield
- VaultGuard
- DataSentinel
- ArchitectIQ
- TemplateForge
- SuccessPilot
- DealDesk
- Marketplace Onboarding Agent

The registry binds 12 agents through 31 explicit skill mappings. Each definition declares its default and maximum autonomy, ratified MCP tool allowlist, Platform route scope, governed operations, and skills. Tool names come directly from `services/mcp-connector/contracts/public-tools.json`; no agent receives `approve_action`, internal Continuity Bridge tools, or an unregistered operation.

Agent runs include runtime profile, tenant, workspace, context revision, autonomy mode, requested tools, resolved skill bindings, summary, and trace. The runner rejects autonomy escalation, unknown or disallowed tools, and unauthorized operations. Read-only runs complete without dispatch. Proposals use a full SHA-256 plan hash binding profile, tenant/workspace, agent, skills, tool scope, operation, work, context revision, prompt, autonomy, and selected model route. They remain `awaiting_human_approval` with `execution: not_dispatched` and `readback: not_observed`.

Marketplace Onboarding Agent owns proposal-only `marketplace.connection.publish` and `connector.binding.activate` operations across the marketplace listing, publication, activation, workspace-access, and tenant-binding routes. It cannot approve its own publication or activation.

### Repository skills

`.agents/skills/index.json` is the deterministic discovery index for 10 repo-local skills and 31 agent bindings. It records each skill checksum and its bound agents. The library covers workspace architecture, ingestion, context, governance, release, customer success, DealDesk, artifact authoring, payment analysis, and billing operations. `tools/sync-skills.mjs` validates frontmatter, local references, complete agent bindings, unknown skills, and index drift; run it after changing a skill or registry binding. Its `--check` mode is read-only.

Payment analysis and billing operations are proposal and analysis capabilities, not payment-provider activation. The product-specific commercial recommendation and provider routes are in `docs/BILLING_ANALYSIS.md`.

## 9. Microservices and health evidence

| Service | Main responsibility | Contract |
|---|---|---|
| gateway | Public catalog observation and readiness | `spine-gateway.v1` |
| one-auth | Identity discovery and unauthenticated session boundary | `one-auth-oauth.v1` |
| marketplace | Compiled profile bindings | `spine-profile-bindings.v1` |
| mcp-pool | Tenant MCP Pool lifecycle | `tenant-mcp-pool.v1` |
| mcp-connector | Spine Network MCP connector and tool gateway | `spine-network-mcp.v1` |
| spine-fabric | Multimodal records, artifacts, relationships, revisions, and projections | `spine-fabric-multimodal-context.v1` |
| execution | Approval, execution, readback, and reconciliation | `governed-execution.v1` |
| payment-gateway | Provider-neutral billing and signed-webhook forwarding | `provider-neutral-billing.v1` |

Services expose `/health` and `/health/ready`. Platform exposes the same JSON health contract. Default state is `not_observed` until an observation is configured. HTML fallback responses are not accepted as readiness evidence.

The `mcp-connector` implements `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, initialization notifications, and cancellation at `/mcp`. Its public surface is pinned to the 29 semantic tools in `iw-spine-network@1.1.0`; capability aliases, domain skills, candidate RAG tools, and the internal Continuity Bridge are excluded. One Auth verifies JWKS, issuer, audience, tenant/workspace membership, runtime profile, and `mcp.read`/`mcp.propose`/`mcp.approve` scopes. Receipt resources are restricted to the exact verified subject. Independent SDK-client/runtime parity is covered by automated tests, but this does not certify a live production Gateway or provider readback.

Execution receipts distinguish provider execution receipt from independent provider readback. A missing or mismatched readback remains unresolved.

The payment gateway listens on port 4108 and owns no payment state. It proxies authenticated billing operations and raw signed provider webhooks to Platform. Razorpay is the default hosted-subscription provider; Stripe is optional. Platform stores provider event identity and payload hashes, tenant-scoped subscription/invoice projections, collection state, entitlement, readback hashes, reconciliation, and audit evidence separately. Checkout and browser returns never grant entitlement. Razorpay's route does not declare a customer portal. Final prices, allowances, tax, proration, and dunning policy remain unresolved. No live merchant configuration or payment collection is implied.

## 10. Deployment architecture

| Target | Runtime | Purpose |
|---|---|---|
| Docker dev | Local MySQL and development runtime | Local development and migration testing |
| Docker prod | Production compose with MySQL and all services | Self-contained production stack |
| Cloudflare | Workers, D1, KV, Queues, Durable Objects, Workflows | Managed edge runtime |
| AWS Fargate + RDS | ECS services, RDS MySQL, Secrets Manager | Managed container and secret infrastructure |
| DigitalOcean App Platform | App and worker services with managed MySQL | Hosted development and production |
| DigitalOcean Droplet | VPC, droplet, managed database, restricted firewall | Custom host deployment |
| Self-hosted Caddy | Host-based subdomain routing | Portable on-premises deployment |
| Composio | Managed OAuth and provider actions | Integration only; **not a compute runtime** |

DigitalOcean bootstrap uses an authenticated source archive rather than private repository cloning. `source_archive_url` and `admin_cidr` are explicit deployment inputs.

Cloudflare manifests are declarative until real D1/KV resource IDs are supplied. `tools/cloudflare-validate.mjs` prevents execution with placeholders.

### Deployment lifecycle

1. Scope
2. Preinstall
3. Build
4. Test
5. Evidence
6. Predeploy
7. Deploy
8. Verify
9. Postdeploy
10. Readback
11. Audit
12. Notify

`tools/deploy.mjs` generates a planHash and correlation ID for each profile. Default state is dry-run, deployment incomplete, and unreconciled. Actual execution requires explicit approval and independent readback.

Rollback is always a governed proposal, never an automatic action.

## 11. Secret management

`packages/secrets` retrieves required settings from Infisical with least-privilege mappings and aliases for:

- One Auth JWKS, issuer, and audience
- database connection
- GitHub
- DigitalOcean
- Composio
- Cloudflare
- model providers
- Razorpay key ID, key secret, webhook secret, and controlled billing plan mapping
- Stripe secret and webhook secret for the optional secondary route
- Redis and R2

`tools/bind-secrets.mjs` writes only local, gitignored environment files for Platform and production Docker. No token or secret value is embedded in deployment manifests or source control.

AWS database URLs are resolved through Secrets Manager, not ECS plaintext environment variables.

## 12. Release and build evidence

Generated artifacts include:

- `release/development.json`
- `release/customer_zero.json`
- `release/external.json`
- `release/index.json`
- `release/deploy-development.json`
- `release/deploy-customer_zero.json`
- `release/deploy-external.json`
- `release/sandbox.json`
- `release/cloud-sandbox.json`
- `release/sbom.json`

Release manifests contain package manifests, runtime contracts, compiled binding checksums, migration and seed checksums, model routes, agent registry, domain contract checksums, and deployment checksums.

`release/sbom.json` is the CycloneDX inventory for all apps, services, and packages.

## 13. Verification model

Current verification includes:

- all 21 workspace build targets: three frontends, eight microservices, and ten shared packages
- 277 automated tests across Platform APIs, billing, Customer Zero, Fabric services, Mapping Studio, connector discovery, Atlassian, Cursor, Kimi Code and Buildx Cloud setup, Google Cloud foundation, governed execution, contracts, deployment, sandbox, Replit, security boundaries, and shared packages
- zero known vulnerabilities in the final pnpm audit, one authoritative workspace lockfile, and regression coverage for every package/version pair in the supplied dependency report
- cross-tenant regression coverage for governed approvals, rejection, readback, receipts, ingestion, and marketplace activation, plus production CORS, request-limit, and preview-gate checks
- strict TOML parsing and HTML-response rejection for `.replit`, with one external port and governed migrations
- browser verification of all six Customer Zero views, six Fabric storage planes, manifest-only artifact disclosure, and handover CSV download
- browser verification of 10/10 fixture syncs, explicit 9/10 failure reporting with the failed operation ID, reduced motion, mobile overflow, and ordinary Workbench default routing
- review-specific tests for Docker, health, SPA fallback, secret binding, AWS, Cloudflare, and persistence
- production PostgreSQL certificate verification, production Fabric MySQL/PostgreSQL TLS verification, and fail-closed durable stores for billing, organization memory, governed execution, marketplace registry, and onboarding
- all four entry journeys and all six role-to-domain mappings
- sandbox and cloud-sandbox checks
- deployment-flow, skill-index, release-drift, and SBOM checks

Verification does not imply that production services, providers, or runtime profiles are live.

## 14. Repository map

```text
apps/
  marketing/             Public static site
  platform/              Dynamic Platform Console and APIs
  workbench/             Independent role-aware Workbench
.agents/
  skills/                Repo-local skills, checksums, and deterministic agent bindings
packages/
  runtime-profiles/      Profile and environment contracts
  database/              MySQL schema, migration, seed, and asset resolution
  models.dev/            Provider catalog, routes, and model gateway
  agents/                Agent registry and run coordination
  integrations/          Connector lifecycle and Composio provisioning
  observability/         Evidence, health, and execution traces
  secrets/               Least-privilege Infisical bindings
services/
  gateway/               Public catalog observation
  one-auth/              Identity discovery and session boundary
  marketplace/           Compiled binding service
  mcp-pool/              Tenant MCP Pool
  mcp-connector/         Spine Network MCP connector
  spine-fabric/          Multimodal infrastructure and artifact manifests
  execution/             Governed execution and readback
  payment-gateway/       Provider-neutral billing and signed-webhook proxy
  shared/                Shared service health/start contracts
contracts/
  platform.ts            Binding, observation, and onboarding types
  role-domains.ts        Existing domain views and role-to-domain mapping
infra/
  docker/                Development and production containers
  cloudflare/            Worker declarations and validation
  aws/                   Fargate, RDS, and Secrets Manager
  digitalocean/          App Platform, Droplet, and sandbox
  composio/              Managed OAuth provisioning
  selfhosted/            Caddy host routing
  deploy/                Runtime deployment profiles
  hooks/                 Build and deployment lifecycle hooks
tools/
  sync-skills.mjs        Skill discovery, binding validation, and index drift checks
  deploy.mjs             Deployment orchestrator
  release.mjs            Release manifest generation and drift checks
  sbom.mjs               CycloneDX SBOM generation
  rollback.mjs           Governed rollback proposals
  bind-secrets.mjs       Local-only secret binding
  cloud-sandbox.mjs      Hosted sandbox plan generation
  sandbox.mjs            Local sandbox plan generation
  composio-sync.mjs      Composio declaration validation
  cloudflare-validate.mjs Placeholder-resource validation
release/                 Release and deployment evidence
tests/                   Contract, deployment, sandbox, and review tests
```

## 15. Remaining production checklist

The repository is complete as an application and deployment contract, but it is not a live production environment by default. Before production activation:

1. Configure One Auth JWKS, issuer, and audience for real verified principals.
2. Configure the real Platform provisioning URL and its independent readback contract.
3. Provision and verify the production MySQL database and run non-destructive migrations and seeds.
4. Replace Cloudflare placeholder D1 and KV resource IDs and validate bindings.
5. Configure production model-provider credentials and endpoints; verify usage records and budgets.
6. Configure the actual source archive URL for Droplet deployment and restrict `admin_cidr` to the operator network.
7. Enable runtime observation for every service and verify independent provider readback before marking health or reconciliation.
8. Review and publish packages only through the authenticated publication workflow with `NPM_TOKEN` configured.
9. Run the full build, test, release-drift, SBOM, deployment-plan, and dependency-audit checks before each release.

The Replit Apps MCP server is currently disconnected, so a Replit import or publish requires reconnecting or re-authorizing that integration first.

## 16. Operating commands

```bash
# Install and build
npx --yes pnpm@9.15.9 install --ignore-scripts
npx --yes pnpm@9.15.9 build

# Full verification
npx --yes pnpm@9.15.9 test
node --test tests/contracts.test.mjs
node --test tests/deployment.test.mjs
node --test tests/sandbox.test.mjs
node --test tests/cloud-sandbox.test.mjs
node --test tests/fixes.test.mjs

# Release and deployment evidence
node tools/release.mjs
node tools/sbom.mjs
node tools/release.mjs --check
node tools/deploy.mjs --check

# Development database
docker compose -f infra/docker/docker-compose.dev.yml up -d database
export DEV_DATABASE_URL='mysql://spine:development-only-password@localhost:3306/spine_development'
pnpm --filter @spineworkspace/database build
pnpm --filter @spineworkspace/database migrate
pnpm --filter @spineworkspace/database seed

# Infisical binding
export INFISICAL_TOKEN='<service-token>'
export INFISICAL_PROJECT_ID='<project-id>'
export INFISICAL_ENVIRONMENT='prod'
RUN_SECRET_BIND=1 node tools/bind-secrets.mjs

# Cloud sandbox
node tools/cloud-sandbox.mjs
node tools/deploy.mjs --profile development --target digitalocean-dev
```

## 17. Non-negotiable rules

- No visible `L0–L6` or `Level N` labels in the customer UI.
- Never display contradictory live and fixture badges; every surface states one evidence truth.
- Keep lifecycle visibility separate from installation, health, authorization, and execution.
- Context and memory are living, auto-updating knowledge with provenance and freshness; AI cannot silently overwrite canonical truth.
- Every widget must expose verified live, partial, empty, not configured, contract required, or unavailable state.
- Data destinations are Spine Fabric, not Snowflake.
- Infrastructure surfaces distinguish declared, observed, and executed evidence and include observation time. Green requires observation.
- Fetch counts from their source rather than hard-coding them; keep curated and registered totals separate.
- Every metric names its time window and source; missing observation reads `not observed`.
- The Application Registry alone supplies clients; registration alone never grants access. Enforcement lives in Platform, not in its clients.


## 18. Customer Zero and multimodal Spine Fabric

Customer Zero is Spine InnovTech Private Limited as the tenant `iw-customer-zero` (workspace `workspace-customer-zero`) of the one production platform, not a separate application. The Founder / Executive role receives all 18 domain registries. Organization profiles and proposed connector events are isolated in the in-memory preview and explicit fixture activation path; shared MySQL and PostgreSQL migrations do not install these synthetic Customer Zero memory events.

The Universal Base Schema in `contracts/customer-zero-blueprint.ts` contains 19 families. `contracts/customer-zero-fixtures.ts` generates one relationship-validated synthetic organization rather than unrelated screen fixtures. The connector registry and `packages/integrations/src/customer-zero.ts` expose explicit fixture adapters. Their reads return synthetic provenance; their mutation path is proposal-only and never contacts a provider.

Spine Fabric is the complete multimodal infrastructure fabric, not a SQL database alias. `packages/spine-fabric` projects:

- SQL for typed tenant, identity, binding, profile, plan, receipt, and operational records.
- JSONB for versioned payloads, provenance, mappings, and evidence.
- Object-storage references for documents, files, images, media, and exports. Demo artifacts are manifest-only; binary content is not embedded in SQL or activation JSON.
- Canonical identity links and entity relationships.
- Append-only revision history and sync/agentic-run evidence.
- Role-authorized Workbench, KPI, search, and Account 360 projections.
- User, Work, and Organization memory layers plus structured, context, and memory evidence planes.
- Trust, adaptive-schema, drift, and canonical-promotion states. Missing live evidence remains `not_measured` or `not_observed`.

`apps/platform/api/routes/customer-zero.ts` provides the guarded activation API. `packages/workbench-ui` exposes the Founder Workspace and Agentic Home at `#/customer-zero`. Domain acceptance contains 108 fixture-verified checks and 18 unobserved live-provider proof checks. `demoReady` can be true while `productionReady` remains false.

`services/spine-fabric` now separates the local synthetic preview from authenticated persistent reads. Production and Replit requests require One Auth `fabric.read`, verified tenant/workspace claims, and a configured MySQL or PostgreSQL store; query parameters cannot override token scope. Migration `0007` and the Replit PostgreSQL journal add scoped records, artifact manifests, relationships, revisions, and projection indexes with composite tenant/workspace keys. The service exposes no canonical write or promotion route.

S3-compatible HEAD readback supports AWS S3 task roles and explicitly configured R2/DigitalOcean Spaces credentials. It checks declared byte length without conflating SHA-256 checksums with ETags. Object keys must match the authenticated tenant/workspace prefix. Configuration alone remains `manifest_only`; transport failures do not become observed evidence. Readback responses are observational and do not update persisted state. Docker, DigitalOcean, and AWS contain declared environment wiring, while the AWS Fabric task role is read-only and its bucket is private, encrypted, and versioned.

Live OAuth, tenant-owned provider execution, independent provider readback, live object upload/readback, payment collection, production deployment, migration execution, and independent external-tenant validation remain separate evidence gates.


## 19. Category-driven Mapping Studio

`packages/mapping-studio` is the shared configuration and preview engine for Schema Builder, Auto Mapper, Relationship Builder, KPI Catalog, KPI Mapper, Goal Mapper, and Loop Flow. It does not create a separate Workbench implementation or a second normalization backend.

The configuration hierarchy is explicit:

- L0: global traits, foundational data types, and mandatory Platform policies.
- L1: 18 integration category contracts with versioned business resource types.
- L2: provider-specific adapters and capability bindings owned by Marketplace metadata.
- L3: tenant schemas, custom fields, identity rules, and mapping overrides.
- L4: domain KPI definitions, goals, signals, and workflows shared by authorized consumers.

One connector can belong to multiple categories. CRM Account and Opportunity currently demonstrate reusable mappings across Salesforce, HubSpot, and Zoho bindings. Switching providers changes source metadata only; category-to-Fabric mappings and KPI semantics remain shared. Provider bindings remain illustrative until discovered capabilities and provider versions are validated.

The catalog contains 12 protected canonical entities and 39 KPI templates across 13 business domains. NRR evaluates through the Billing revenue-movement resource contract and returns 107% for the synthetic example. Sales Win Rate evaluates through the CRM Opportunity contract and returns 80% for 40 won and 10 lost opportunities. Missing dependencies and zero denominators return incomplete or unavailable rather than zero. Other templates remain explicitly mapping-required.

`compileMappingPlan` produces deterministic, tenant/workspace-scoped preview plan hashes with mandatory isolation, approval, idempotency, readback, and reconciliation policies. Omitting a trait from a provider or tenant template cannot remove those policies. Multiple CRM providers cannot merge records or aggregate KPI inputs without canonical identity resolution and an authoritative-source policy.

Connector Object Discovery uses `universalBaseSchema` to populate every existing canonical object and required field ID directly. `discoverConnectorObjectModels()` creates provider object models from declared bindings, including field IDs and binding targets, and uses connector blueprint declarations to expose additional objects as `metadata_required`. Binding validation rejects source fields absent from the discovered model. The registry never presents these declarations as live provider schemas: every connector object has `providerSchemaReadback: not_observed`.

The Console exposes eight first-class destinations: Metadata Discovery, Schema Builder, Relationship Builder, Auto Mapping Studio, KPI Catalog, KPI Mapper, Goal Mapper, and Loop Mapper. Category Contracts are available inside the shared studio. Metadata Discovery reports provider, object, field-ID, and canonical coverage with binding targets and filters. Draft schemas, mappings, relationships, and goals are browser-local and exportable; they are not persisted or published by the current UI. Deterministic suggestions are not AI invocations.

Platform tRPC exposes `mappingStudio.catalog` and `mappingStudio.preview`. Authenticated Hono endpoints are `GET /api/v1/mapping-studio/catalog` and `POST /api/v1/mapping-studio/preview`. Existing authorized `get_business_context`, `get_kpis`, `get_goals`, and `get_entity_detail` MCP reads expose the same registry without expanding or breaking the independently published 29-tool MCP contract. Browser verification covers provider switching, schema extensions, KPI calculations, all primary interactions, zero console errors, and 375/768/1024/1440 layouts without horizontal overflow.


## 20. Atlassian engineering setup

`docs/ATLASSIAN_ENGINEERING.md` defines the repository-side Atlassian operating model. Jira, Bitbucket, Bitbucket Pipelines, Confluence, Product Discovery, and Rovo are mapped into existing category/resource contracts without changing the 29-tool public MCP boundary. Rovo and Jira Coding Agent remain unbound until entitlement and invocation evidence exists.

`bitbucket-pipelines.yml` runs parallel build/test and security/evidence gates. The manual `buildx-cloud` pipeline authenticates through stdin, creates or selects the named cloud builder, and publishes `linux/amd64` and `linux/arm64` images with deployment variables only. Its manual `mirror-github` flow preserves remote ancestry with `--allow-unrelated-histories -s ours` and uses an authorization header rather than credential-bearing repository URLs. No previous pipeline failure is treated as resolved without independent observation, and no deployment or production activation is implied.


## 21. Cursor Cloud Agent setup

`docs/CURSOR_CLOUD_AGENTS.md` defines Cursor Cloud Agent execution as an isolated implementation surface, not an authoritative repository or release authority. `.cursor/environment.json` follows Cursor's current environment schema and keeps snapshot updates disabled. `.cursor/Dockerfile` builds the Node.js 22 workspace and installs Playwright Chromium. Optional `.cursor/docker-compose.yml` persistence profiles provide PostgreSQL, MySQL, and S3-compatible MinIO only with locally supplied development passwords.

Cursor Origin and Cursor Cloud Agents remain `metadata_required` with no provider binding, account entitlement, or active session assumed. Bitbucket stays authoritative; existing manual mirror reconciliation preserves remote ancestry and requires human approval.


## 22. Kimi Code in the Cursor environment

`.kimi-code/config.toml` declares `cursor-dev` as an explicit Docker remote environment. `kimi --environment cursor-dev` targets `spineworkspace-cursor-agent` at `/app` with `/usr/local/bin/kimi` as the executor. The agent Compose profile builds the workspace, installs `@moonshot-ai/kimi-code@2.10.0`, and leaves production persistence disabled. No environment is selected by default.

`docs/KIMI_CODE_CLOUD.md` documents container startup, executor verification, explicit session creation, and optional `kimi rc` remote control. `.cursor/cloud-build.sh` creates the named `cloud-spineinnovtech-spinebuild` builder only when missing and builds without registry push by default. Docker Build Cloud offloads image construction but does not supply a persistent runtime; persistent Kimi sessions use an approved SSH target instead of a local Docker daemon. Remote sessions still depend on the host/container and a persistent connection; no image build, remote session, or deployment is claimed by configuration alone.


## 23. Google Cloud foundation

`infra/gcp` declares the opt-in Google Cloud execution substrate: Artifact Registry, bounded runtime/deployer identities, secret references, optional Cloud Run services, and Bitbucket OIDC federation. `cloud_run_services` is empty by default, anonymous access is disabled, no service-account keys or secret versions are created, and no application service is invented.

Runtime boundaries remain Cloudflare edge/control, Google Cloud execution, Neon PostgreSQL as canonical business truth, and Clerk plus One Auth / One Access for identity and authorization. No deployment, DNS change, database migration, Worker portability claim, or production activation is implied. `tools/gcp-validate.mjs` enforces these source contracts without Google credentials.
