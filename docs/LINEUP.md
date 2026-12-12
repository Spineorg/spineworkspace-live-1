# Line-up — today's work, bottom to top

This is a draft line-up of the work done on Dec 11 (IST) and in the consolidation session that followed. It follows the channel stack in [`docs/CHANNELS.md`](CHANNELS.md), from contracts at the bottom to surfaces at the top. For each channel it shows:

- **Today:** what was built.
- **Not merged:** what exists in `SpineInnovTech/spineworkspace-live` (`main` at `85430ae`) but is not in this repository.
- **Next:** the work that comes next.

State words follow the repository's evidence policy. *Preview* means fixture-backed, *declared* means configured but not observed, and *not observed* means no independent evidence yet.

## Session key

| Tag | Time (IST) | Session |
|---|---|---|
| S1 | Dec 11 05:58–06:30 | Marketplace onboarding, Platform Services pages, 12-agent registry |
| S2 | 06:56–07:52 | Payment gateway, Billing console, runtime bindings |
| S3 | 08:25–10:13 | Customer Zero activation, Razorpay-first billing, tenant-scoped memory |
| S4 | 10:46–11:30 | Multimodal Spine Fabric and its infrastructure |
| S5 | 13:02–13:27 | Mapping Studio foundation (Schema Builder, KPI Mapper) |
| S6 | 15:38–16:09 | Category-driven mapping, connector discovery, Atlassian, Cursor |
| S7 | 16:44 | Kimi Code cloud check |
| S8 | 17:45–18:00 | Buildx Cloud, Bitbucket Pipelines, Atlassian engineering |
| S9 | 20:32–21:00 | Root build for hosted previews |
| S10 | 21:55–21:57 | Google Cloud foundation, integration status manifest |
| S11 | 22:25–23:09 | Service Management (service map), models.dev delegation, Cloudflare |
| S12 | 23:00 – Dec 12 01:29 | Platform import from `spineworkspace-live@85430ae` and its wiring |
| CS | Dec 12 | Consolidation session: one repository, fixes, channel map ([PR #1](https://github.com/SpineInnovTech/spineworkspace-live-1/pull/1)) |

## C1 · Contracts and types — diagram 16 Endpoint Registry

- **Today:**
  - S3, S4, S6, S10 and S11 added the root `contracts/` folder:
    - the Universal Base Schema in `customer-zero-blueprint.ts` (19 families, 94 entities);
    - `spine-fabric.ts` and `mapping-studio.ts`;
    - `governed-execution.ts` and `model-delegation.ts`;
    - `service-management.ts`, the service map;
    - `cloudflare.ts`;
    - `platform-integration.ts`, the integration status manifest.
  - CS moved the governance outcome vocabulary into `@spineworkspace/types/governance-outcomes`, and added `config/channels.json` and `tools/check-channels.mjs`.
- **Next:**
  - Fold the root `contracts/` folder into a package.
  - Plan one contracts home in place of today's five (root `contracts/`, `contracts`, `context-contracts`, `projection-contracts`, `connector-contracts`).
  - Extend the [Endpoint Registry](../contracts/service-management-endpoints.json) beyond Service Management. Its first contract covers the 16 API routes, their access rules, selected response fields and the ten screens that use them. The liveness probe and individual model run lookup are API-only. The catalog describes source, independently of deployments.

## C2 · Data and infrastructure — diagram 15

- **Today:**
  - Migrations in `packages/database/migrations`:
    - `0005_marketplace_onboarding` (S1)
    - `0006_billing` (S2)
    - `0007_fabric` (S4)
    - Replit PostgreSQL: `replit/0002_fabric_spine_plane` (S4) and `replit/0003_model_delegation` (S11)
  - S4 added S3-compatible object HEAD readback in `packages/spine-fabric/src/storage.ts`.
  - S12 imported `packages/cloudflare-adapters`.
  - CS rebuilt `infra/docker/.env.production.example`.
- **Not merged:** `packages/db` (Supabase connector).
- **Next:**
  - Decide the canonical store: D1, Neon PostgreSQL, or MySQL/PostgreSQL.
  - Route D1, R2, KV and Vectorize through `cloudflare-adapters`. About 100 service files use them directly today.
  - Use one migration system. There are three today.
  - Remove 3 upward dependencies.

## C3 · Spine schema and continuity engine — diagram 14, 6

- **Today:**
  - S3 added the Universal Base Schema and one relationship-validated synthetic organization (`contracts/customer-zero-fixtures.ts`: 1,729 canonical records, 1,869 artifact manifests).
  - S12 imported `packages/spine-schema` (45k lines), which includes `adaptive-schema-manager.ts`, `canonical-object-inventory.ts`, `kpi-families.ts` and `kpi-evaluator.ts`.
  - S12 also imported `services/pipeline`.
- **Not merged:**
  - `services/schema-ai` (schema versions, normalizer, drift, tenant adapter)
  - `packages/spine-schema-generator`, `packages/spine-entities`
  - `services/signals`
- **Next, following the founder's schema-first correction:**
  - Reconcile the three base schemas into one: `universalBaseSchema`, `canonical-object-inventory`, and Mapping Studio's 12 entities.
  - Add organization schema bootstrap, so later members inherit the current version.
  - Merge Schema AI.
  - Split `pipeline`, which has 5 upward dependencies.

## C4 · Shared memory and context — diagram 8, 7

- **Today:**
  - S3 added Customer Zero organization-memory seeds for MySQL and PostgreSQL, tenant-isolated (`contracts/organization-memory-seed.ts`).
  - S4 added Fabric memory layers (User, Work, Organization) and evidence planes.
  - S12 imported `services/continuity` and `services/knowledge`.
- **Not merged:** `packages/memory`, `packages/hermes-spine-memory`, `services/context`, `services/context-fetch`.
- **Next:**
  - Build the memory lifecycle: intake → classification → validation → promotion → store → graph → decay. Decay is thin today.
  - Remove 2 upward dependencies.

## C5 · Registries and continuity bridge — diagram 13, 5 — Schema Builder

- **Today, Schema Builder / Mapping Studio** (`packages/mapping-studio`):
  - **S5:** Schema Builder and KPI Mapper became Platform capabilities.
  - **S6:** the category-driven model:
    - L0 traits → L1 18 category contracts with resource types → L2 provider bindings → L3 tenant overrides → L4 domain KPIs.
    - CRM Account and Opportunity map across Salesforce, HubSpot and Zoho.
    - 12 protected canonical entities and 39 KPI templates in 13 domains. NRR and Sales Win Rate evaluate; missing inputs report *incomplete*, not zero.
    - `compileMappingPlan`: deterministic and tenant-scoped, with mandatory isolation, approval, idempotency, readback and reconciliation policies.
    - Connector object discovery (`discoverConnectorObjectModels`) from the base schema. Provider schemas stay `not_observed`.
    - Atlassian bindings (`atlassian-bindings.ts`), and Cursor providers as `metadata_required`.
    - Eight Console destinations: Metadata Discovery, Schema Builder, Relationship Builder, Auto Mapping Studio, KPI Catalog, KPI Mapper, Goal Mapper and Loop Mapper.
    - tRPC `mappingStudio`, Hono `/api/v1/mapping-studio/*`, and existing MCP reads.
- **Today, other registries:**
  - S1: marketplace onboarding, from immutable listings to tenant activation.
  - S3: the connector registry covers the full Customer Zero provider catalog through fixture adapters (`packages/integrations/src/customer-zero.ts`). Reads only; writes are proposals.
  - S11: the models.dev catalog.
  - CS: the binding compiler uses the Platform's runtime evaluator and reproduces all four binding files byte for byte, and CI checks out the pinned catalog (`tools/checkout-marketplace.sh`).
- **State:** Mapping Studio drafts are browser-local and not persisted. Provider bindings are illustrative.
- **Not merged:**
  - services `connector-sync`, `webhook-ingress`, `marketplace-installation`, `agent-registry`
  - packages `discovery-fabric`, `skills`
- **Next:**
  - Schema AI owns standard mapping and extraction; Mapping Studio narrows to customized services.
  - Persist drafts as versioned, additive schema extensions.
  - Give connectors one home. They're in 3 places today: `integrations`, `connectors`, `services/connector`.
  - Build `mcp-pool`, which is a stub.
  - Remove 2 upward dependencies.

## C6 · Identity and organization — diagram 4, 0

- **Today:** S3 and S4 only. The Customer Zero preview and Fabric reads require a verified One Auth principal (`fabric.read`, tenant and workspace claims; `packages/spine-fabric/src/auth.ts`).
- **Not merged:** `services/one-access`, `packages/tenancy`, `packages/auth`, `packages/rbac`, `packages/operator-auth`.
- **Next:**
  - Decide between Clerk + One Auth and Clerk only.
  - Build organizations, tenants, users, roles, API keys and service identities.
  - Build the tenant lifecycle: Clerk → tenant record → schema bootstrap.

## C7 · Capability engine, runtime and governance — diagram 9, 11, 10

- **Today:**
  - S1: 12 agents with 31 bindings and autonomy limits; no agent can approve its own plan (`packages/agents`).
  - S3: Customer Zero operations (14 workflows, 10 sync plans, 14 automations), with proposals frozen for human approval.
  - S11: models.dev delegation with persisted runs.
  - S12 imported `capability`, `intelligence`, `hermes`, `govern` and `model-gateway`.
- **Not merged:**
  - services `iw-agent-runtime`, `workflow`, `twin-orchestrator`
  - packages `core` (Capability Fabric runtime), `orchestrator`
- **Next:**
  - One agent registry. There are 3 today: `agents`, `intelligence`, `adk`.
  - Build out the `services/execution` stub.
  - Remove 4 upward dependencies.

## C8 · Projection — diagram 12

- **Today:**
  - S3: 18-domain Founder projections and handover. 108 of 126 checks are verified against fixtures; the 18 live-provider checks are not observed.
  - S12 imported `projection-engine`, `workbench-config` and `workbenches`.
- **Not merged:** `services/projection`, `packages/domain-shells`.
- **Next:** generate projections from schema coverage, following the founder's correction.

## C9 · Gateway — diagram 3

- **Today:**
  - S2 added the payment gateway on port 4108; S3 made Razorpay the first provider.
  - Platform API routes (`apps/platform/api/platform-router.ts`): Customer Zero, Mapping Studio, service management, Cloudflare plan/execute, model delegation and billing.
  - S12 imported `services/mcp-connector`.
- **Not merged:**
  - `services/mcp-gateway` (Cloudflare Worker)
  - `packages/spine-network` (the 29 governed tools)
  - the platform repo's gateway route `GET /api/v1/operations/services`
- **Next:**
  - Decide on one gateway.
  - Remove 1 upward dependency.

## C10 · Surfaces — diagram 2 — service map

- **Today, service map / Service Management (S11):**
  - `contracts/service-management.ts` maps 12 entries across 8 layers, with their dependencies: 3 apps, 8 services and the database. It also lists:
    - 7 deployment runners: Node, Docker Compose, Replit, AWS Fargate, DigitalOcean, Kimi Build, Buildx Cloud;
    - 5 workload runners;
    - endpoint probes that report honest states.
  - The Cloudflare inventory covers Workers, Pages, Durable Objects, Workflows, Vectorize, AI Gateway and more, with governed Worker/Pages plan → execute.
  - A models.dev delegation panel.
  - `ServiceManagementPage` in the Platform Console.
- **Gaps:**
  - The map covers 8 of the 17 services. Missing: `pipeline`, `intelligence`, `knowledge`, `loader`, `connector`, `govern`, `hermes`, `continuity` and `normalizer`.
  - Its 8 layer names differ from the channels.
  - The founder asked for a separate app with its own publish link; today it's a Console page.
  - The platform repo has a parallel Service Manager (Next.js, Dec 2–10).
- **Built after the line-up, Service Management as its own app (CS, 11–12 Dec):**
  - `packages/service-management` is the control-plane core. It holds:
    - the service map with 23 components, including 9 additional Worker implementations identified by their Wrangler files,
    - 5 binding targets outside this repository;
    - topology from declared dependencies and service bindings;
    - probes with a 4 s timeout;
    - the Cloudflare core and the models.dev core (ported from the Console);
    - Postgres stores and the Infisical secret status.
  - `apps/service-management` holds the screens, published on Cloudflare Pages: Overview, Services, Topology, Runners, Observations, Cloudflare, Models, Executions and Secrets.
  - `services/service-management-api` is the API Worker, published separately as `spine-service-management-api`.
  - Storage is the Spine Fabric SQL plane, not D1:
    - the canonical Postgres tables (`governed_action_plans`, `execution_receipts`, `sync_journal_events`, `tenant_connector_bindings`, `agent_runs`) on Neon `spineworkspace-neon-test`, through Hyperdrive;
    - the tables were applied with `tools/service-management-db.mjs`, which reads the database URL from Infisical.
  - Secrets:
    - `INFISICAL_TOKEN` comes from the Cloudflare Secrets Store;
    - the Cloudflare token and model keys resolve from Infisical by declared name;
    - screens show names and states only.
  - Service Management now supports the Clerk runtime token. [Configuration and permissions](RUNTIME_AUTH.md) must be verified for each deployment. Cloudflare changes stay off by default.
  - Fixed on the way:
    - Cloudflare binding IDs are scoped per tenant, so one tenant's plans no longer point at another tenant's binding;
    - inventory groups that can only be declared no longer mark a working inventory as unavailable.
  - Deployed (12 Dec):
    - The API Worker is live at `https://spine-service-management-api.nirmpapri.workers.dev`, version `34d0c298`, after the review fixes. Smoke results:
      - `/health` answers ok.
      - `/health/ready` reports the database ready through Hyperdrive, with all 5 tables answering. Secrets are `not_configured`, because no Infisical identity is bound yet.
      - It serves 23 components (18 services, 4 applications and 1 infrastructure resource) and a topology of 28 nodes and 40 edges.
      - Execute without a principal answers 401.
      - A `text/plain` POST answers 415, and a POST from another origin answers 403.
      - Preflight and POSTs from `https://spine-service-management.pages.dev` are allowed.
      - Probes report `not_configured`, because no probe URLs are set yet.
    - The Pages project `spine-service-management` is created, and the UI is built against the API. The upload can't run from the build sandbox, whose proxy rewrites Pages' upload token, so the first upload is pending.
    - A whole-branch review found 12 defects (6 important), reproduced on workerd, Postgres 16 and PGlite. All are fixed with tests that failed first. The connection lifecycle and JSONB fixes were re-verified with postgres.js on Postgres 16.
  - Draft continuation after that deployment:
    - The standalone Overview separates the 18 services, 4 applications and database. Each count opens a filtered inventory.
    - Release checks reads database, secret manager and identity evidence. The session endpoint exposes only the effective probe permission and sign-in state. Its presence in source does not establish deployment.
    - Ten screens and sixteen API contracts are available for inspection in the offline build. The connected build needs a matching API and the configured sign-in provider.
  - Still open:
    - an Infisical Universal Auth identity, kept in the Secrets Store as `SERVICE_MANAGEMENT_INFISICAL_CLIENT_ID` and `SERVICE_MANAGEMENT_INFISICAL_CLIENT_SECRET`; its bindings are ready, commented out in `wrangler.jsonc`;
    - the first Pages upload;
    - the 8 layer names still differ from the channels;
    - the Console keeps its own Service Management page until it switches to this app.
- **Today, other surfaces:**
  - Marketing: the Platform Services page (S1).
  - Platform Console: Marketplace (S1), Billing (S2) and Mapping Studio (S6) pages.
  - Workbench: the Founder Workspace and Agentic Home at `#/customer-zero` (S3), and the Spine Fabric view (S4).
  - Kimi Build preview root (S9).
- **Not merged:**
  - apps `web`, `admin`, `agentic-home`, `spine-fabric`, `docs`
  - packages `design-system`, `ui`, and the `*-ui` packages

## Cross-cutting — delivery and evidence

- **Today:**
  - Atlassian, Bitbucket Pipelines and Buildx Cloud (S6, S8).
  - Cursor and Kimi Code environments (S6–S8; rebuilt in CS because the export dropped hidden files).
  - The Google Cloud foundation (S10).
  - The dependency security test (S3).
  - CS:
    - consolidation into one repository;
    - the continuity build and SBOM fixes;
    - refreshed release manifests;
    - the CI catalog checkout;
    - the channel check in `pnpm test`.
- **Open:**
  - GitHub Actions fails at startup for the whole repository.
  - 33 package test suites are not in the root `pnpm test`.
  - The `publication.github` state in `contracts/platform-integration.ts` is stale.
- **Not yet placed in a channel:** services `spine`, `billing`, `store`, `admin`; packages `api`, `kernel`.

## Next work queue (bottom → top)

1. **C1:** one contracts package; the Endpoint Registry.
2. **C2:** canonical-store decision; one data port; one migration system.
3. **C3:** one base schema; organization schema bootstrap; merge Schema AI.
4. **C4:** the memory lifecycle.
5. **C5:** Schema AI owns standard mapping; Mapping Studio for customized services; persisted drafts; one connector home.
6. **C6:** identity decision and build.
7. **C7:** one agent registry and runtime.
8. **C8:** schema-driven projections.
9. **C9:** one gateway.
10. **C10:** Service Management is a separate app (built; see C10). Next, verify Clerk in the deployed Worker and publish the UI. Extend the registry beyond Service Management before switching the Console to the standalone app.

**At every channel:** remove its upward dependencies (`pnpm channels`) and add its package suites to `pnpm test`.

**Overall decision:** merge the rest of `spineworkspace-live` (33 services, 49 packages, 5 apps) into this repository, or consume it as a dependency.
