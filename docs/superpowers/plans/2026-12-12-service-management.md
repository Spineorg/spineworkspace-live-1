# Service Management App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, recommended here) or superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Service Management as the first independently published control-plane app. Order: screens first, then its API Worker and the Cloudflare wiring, then tests and deployment. Sign-in comes later.

**Architecture:** There are two deploy tracks:
- `apps/service-management` (Vite + React) is published to Cloudflare Pages.
- `services/service-management-api` (Hono on Workers, with D1) serves the API contract.

The shared logic lives in `packages/service-management`. It is extracted from the Console's three services (`apps/platform/api/services/{service-management,cloudflare,model-delegation}.ts`), with configuration, stores and principal passed in rather than read from `process.env` or MySQL. The Console stays untouched in this phase.

**Tech stack:** React 19, Vite 7, TypeScript 5.9, Hono 4.13, Wrangler 4.76, Workers + D1 + Pages, Vitest, Miniflare, and Playwright with the preinstalled Chromium.

**Spec:** your Phase 1 control-plane spec, plus your answers:
- Clerk later; screens first.
- UI and API on separate tracks.
- The Console stays as it is for now.
- The Endpoint Registry comes next.

## Global constraints

- **API paths:**
  - From the spec: `GET /api/services`, `GET /api/runners`, `GET /api/topology`, `GET /api/cloudflare/inventory`, `POST /api/cloudflare/plan`, `POST /api/cloudflare/execute`, `GET /api/models/catalog`, `POST /api/models/delegate`, `GET /api/models/runs`.
  - Added: `GET /health`, `GET /health/ready`, `POST /api/services/probe`, `GET /api/models/runs/:id`, `GET /api/executions`.
- **Evidence states only:** declared, observed, executed, read-back, reconciled, `not_configured`, `not_observed`. No start, stop or restart controls. No simulated model response shown as live inference.
- **No sign-in this phase:**
  - In production, endpoints that need a principal return `authorization_required`.
  - A development principal exists only when `ENVIRONMENT=development`, and tests prove it is refused otherwise.
- **Cloudflare execute stays off when deployed:** `CLOUDFLARE_CONTROL_ENABLED` is not set.
- **No secret values in the repo or `wrangler.jsonc`.** You set runtime secrets yourself.
- **Names:**
  - Pages project: `spine-service-management`
  - Worker: `spine-service-management-api`
  - D1 database: `spine-service-management`
- **Tooling:** pnpm 9.15.9.

## Review focus

1. **Production request without a principal:** returns `authorization_required`, never the development principal (Task 6).
2. **Missing or invalid Cloudflare runtime token:** inventory reports the token state, with no 500 (Task 3).
3. **Unreachable or slow probe target:** reports `unavailable` within the 4 s timeout, with no hang (Task 1).
4. **API down or blocked by CORS:** each screen shows "API unavailable", not a blank page (Task 7).
5. **375 px viewport:** every screen stays readable with no horizontal overflow (Task 2).

---

### Task 0: Working Cloudflare credential (runs alongside Tasks 1–8; only Task 9 needs it)

- [ ] Request the `api.cloudflare.com` credential again with the `Bearer` prefix. The current one is rejected as "Invalid format for Authorization header". Required permissions: Workers Scripts Edit, Cloudflare Pages Edit, D1 Edit, Account Settings Read.
- [ ] Verify that `GET /client/v4/user/tokens/verify` returns `success: true`, and read the account id from `GET /client/v4/accounts`.

### Task 1: Service map, runners, topology and probes — `packages/service-management`

**Files:**
- Create `packages/service-management/{package.json, tsconfig.json, src/index.ts, src/inventory.ts, src/topology.ts}`.
- Create `tools/service-map.mjs`, which generates `src/generated/worker-manifests.json` from every `services/*/wrangler.{toml,jsonc}`: Worker name, D1 count and service bindings.
- Modify `contracts/service-management.ts`: add declared entries for the app and its API, which is additive, so the Console sees them too.
- Test: `packages/service-management/test/inventory.test.ts`. Port the 10 cases in `apps/platform/api/service-management.test.ts`.

**Interfaces:**
- `getServiceInventory(): ServiceManagementInventory`
- `getRunners(): { deployment: DeploymentRunner[]; workload: WorkloadRunner[] }`
- `getTopology(): { nodes: TopologyNode[]; edges: TopologyEdge[] }`, where:
  - `TopologyNode = { id, layer, kind, workerName: string | null, inRepository: boolean }`
  - `TopologyEdge = { from, to, relationship, source: "blueprint" | "service_binding" }`
- `probeServices(env: ProbeEnv, serviceId?: string, fetchImpl?: typeof fetch): Promise<ServiceProbeResult>`, where `ProbeEnv = { serviceUrl(id: string): string | null; production: boolean }`.

- [ ] **Tests:**
  - The inventory adds `pipeline`, `intelligence`, `knowledge`, `loader`, `connector`, `govern`, `hermes`, `continuity` and `normalizer`, using their real Worker names.
  - Edges come only from blueprints and service bindings.
  - Binding targets missing from the repo (`workflow`, `tenants`, `store`, `spine`, `integration-management-mcp`) appear as `inRepository: false`.
  - The generated manifest matches the Wrangler files (drift check).
  - Probes: no URL gives `not_configured`; a never-resolving fetch gives `unavailable` after 4 s; `200 {status:"ok",service:<id>}` gives `healthy`; a different reported service gives `mismatch`.
- [ ] Run the tests and confirm they fail. Implement by moving the Console logic, with `env` passed in. Run them again until they pass. Commit.

### Task 2: Screens — `apps/service-management`

**Files:**
- Create the app shell:
  - `apps/service-management/{package.json, index.html, vite.config.ts, tsconfig.json}`
  - `src/{main.tsx, App.tsx}`: navigation with hash routes.
  - `src/ui.tsx`: a copy of `apps/platform/src/flow/ui.tsx`.
  - `src/styles.css`: tokens and `f-*` rules from `apps/platform/src/App.css` and `flow/service-management.css`.
- Create the data layer: `src/data/{client.ts, preview.ts}`.
- Create the screens: `src/screens/{Overview, Services, Topology, Runners, Observations, Cloudflare, Models, Executions}.tsx`.
- Test: `apps/service-management/tests/screens.spec.mjs` (Playwright).

**Interfaces:**
- `createClient(baseUrl: string | null): ServiceManagementClient`.
- The client's methods: `services()`, `probe(serviceId?)`, `runners()`, `topology()`, `cloudflareInventory()`, `planCloudflare(input)`, `executeCloudflare(planHash, auditReason)`, `modelCatalog(profile?)`, `delegate(input)`, `runs(limit?)`, `run(id)`, `executions()`.
- When `baseUrl` is null, the preview client serves declared data from `packages/service-management` (Task 1). Cloudflare, Models and Executions then return `{ state: "api_not_connected" }`.

- [ ] **Test:** visit `#/overview`, `#/services`, `#/topology`, `#/runners`, `#/observations`, `#/cloudflare`, `#/models` and `#/executions`. Assert:
  - each screen's heading, and zero console errors;
  - no horizontal overflow at 375 px and 1440 px;
  - Services lists every declared service, and Topology shows one edge per declared binding or dependency;
  - Cloudflare, Models and Executions show "API not connected".
- [ ] Run it and confirm it fails, because the app doesn't exist yet.
- [ ] **Implement:**
  - Port the Console's Services, Topology, Runners and Observations views, and `CloudflarePanel` and `ModelDelegationPanel`, replacing the tRPC hooks with the client.
  - Add an Overview screen (counts by evidence state) and an Executions screen (plans, receipts and runs).
- [ ] Run the tests and `pnpm --filter @spineworkspace/service-management build`; both pass. Commit.

### Task 3: Cloudflare core

**Files:**
- Create `packages/service-management/src/cloudflare.ts` and `test/cloudflare.test.ts`.
- Port the 9 cases in `apps/platform/api/cloudflare.test.ts`.

**Interfaces:**
- `CloudflareConfig = { token: string | null; accountId: string | null; controlEnabled: boolean; apiBase: string; zoneId: string | null }`
- `getCloudflareInventory(config, principal: RuntimePrincipal | null, store: GovernedExecutionStore, fetchImpl?)`
- `planCloudflareAction(config, principal, input, store, fetchImpl?)`
- `executeCloudflareAction(config, principal, planHash, auditReason, store, fetchImpl?)`
- `correlateWorkers(topology, observedScripts): TopologyNode[]`: adds `deployment: "observed" | "not_observed"` to each node that has a `workerName`.

- [ ] **Tests:** the 9 ported cases, plus:
  - `token: null` gives `not_configured` with no fetch call;
  - `principal: null` gives `authorization_required` and no resource list;
  - `correlateWorkers` marks matching script names as observed.
- [ ] Implement, replacing `process.env` and `createGovernedExecutionStore()` with parameters. Run the tests; they pass. Commit.

### Task 4: Model delegation core

**Files:**
- Create `packages/service-management/src/models.ts` and `test/models.test.ts`.
- Port the 4 cases in `apps/platform/api/model-delegation.test.ts`.

**Interfaces:**
- `getModelCatalog(profile)`
- `delegateModelTask(principal, input, store)`
- `listModelRuns(principal, store, limit?)`
- `getModelRun(principal, store, id)`

Provider endpoints and keys keep coming from `process.env`, as in `@spineworkspace/models.dev`. Workers populate it under `nodejs_compat`.

- [ ] **Tests:** the 4 ported cases, plus: a provider with no endpoint or key persists a failed run (`provider_not_configured`) and never a fabricated response.
- [ ] Implement, run the tests until they pass, and commit.

### Task 5: D1 stores and migration

**Files:**
- Create `packages/service-management/src/stores/{d1-governed-execution.ts, d1-model-delegation.ts}`.
- Create `services/service-management-api/migrations/0001_control_plane.sql`. It mirrors in SQLite the tables of `packages/database/migrations/0004_governed_execution_pg.sql` and `replit/0003_model_delegation.sql`.
- Modify `packages/database/src/{governed-execution.ts, model-delegation.ts}`: add `'d1'` to the store `kind` union.
- Test: `packages/service-management/test/d1-stores.test.ts`, using Miniflare D1 with the migration applied.

**Interfaces:**
- `createD1GovernedExecutionStore(db: D1Database): GovernedExecutionStore`
- `createD1ModelDelegationStore(db: D1Database): ModelDelegationStore`

- [ ] **Tests:** every interface method round-trips, and lists are tenant-scoped, so another tenant sees an empty list.
- [ ] Implement, run the tests until they pass, and commit.

### Task 6: API Worker — `services/service-management-api`

**Files:**
- Create `services/service-management-api/{package.json, tsconfig.json, wrangler.jsonc, src/index.ts, src/env.ts, src/principal.ts}` and `test/api.test.ts`.
- `wrangler.jsonc` settings:
  - `compatibility_flags: ["nodejs_compat"]`, `compatibility_date: "2025-09-01"`
  - a D1 binding named `DB`
  - vars `ENVIRONMENT`, `UI_ORIGINS` and `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN` is a secret, not a var.

**Interfaces:**
- `resolvePrincipal(request, env): { principal: RuntimePrincipal | null; reason: string | null }`:
  - `ENVIRONMENT=development` gives the fixed principal `tenant-development` / `workspace-development` / `development`;
  - anything else gives reason `sign_in_not_configured`.
- The Hono app is exported as the default.

- [ ] **Tests (`app.request` with a Miniflare env):**
  - Every route returns JSON with `schemaVersion`.
  - CORS preflight is allowed only for `UI_ORIGINS`.
  - In production, inventory, plan, execute, delegate, runs and executions return `authorization_required`.
  - In development, a plan is stored in D1 and listed by `/api/executions`.
  - With control disabled, execute returns `cloudflare_control_disabled`.
  - `/health` and `/health/ready` return ok.
- [ ] Implement, run the tests until they pass, and commit.

### Task 7: Connect the screens to the API; local end-to-end test

**Files:**
- Modify `apps/service-management/src/data/client.ts` (HTTP mode).
- Add `apps/service-management/.env.example` (`VITE_SERVICE_MANAGEMENT_API_URL`).
- Test: `apps/service-management/tests/e2e.spec.mjs`.

- [ ] **Test:** start `wrangler dev` (local D1, `ENVIRONMENT=development`) and `vite preview` pointed at it. Check that:
  - Services matches the API;
  - "Probe all" renders a state for each service;
  - Cloudflare shows token `not_configured`;
  - delegating with no provider shows a failed `provider_not_configured` run in Models and Executions;
  - with the Worker stopped, every screen shows "API unavailable".
- [ ] Implement, run the test until it passes, and commit.

### Task 8: Fit into the repository

**Files:**
- Modify `config/channels.json`:
  - `apps/service-management` → channel 10;
  - `services/service-management-api` and `packages/service-management` → channel 9.
- Modify the root `package.json` test chain to add the new suites.
- Regenerate `release/sbom.json`.
- Update `docs/LINEUP.md` (the C10 Service Management entry).
- Save this plan to `docs/superpowers/plans/2026-12-12-service-management.md`.

- [ ] Run `pnpm build`, `pnpm test`, `node tools/check-channels.mjs` (no new upward dependencies), `node tools/release.mjs --check` and `node tools/sbom.mjs`. All pass. Commit and push.

### Task 9: Deploy and smoke-test (needs Task 0)

- [ ] Create the D1 database and apply the migration: `wrangler d1 create spine-service-management` (put its id in `wrangler.jsonc`), then `wrangler d1 migrations apply spine-service-management --remote`.
- [ ] Deploy the Worker: `wrangler deploy` (with `ENVIRONMENT=production` and `UI_ORIGINS` set to the Pages URL).
- [ ] Create the Pages project and deploy the UI:
  - `wrangler pages project create spine-service-management --production-branch main`;
  - build with `VITE_SERVICE_MANAGEMENT_API_URL` set to the Worker URL;
  - `wrangler pages deploy apps/service-management/dist --project-name spine-service-management --branch main`.
- [ ] Smoke test the Worker: `/health`, `/api/services`, `/api/topology` and `/api/cloudflare/inventory` respond, and `POST /api/cloudflare/execute` without a principal returns `authorization_required`.
- [ ] Smoke test the UI: Playwright on the Pages URL covers all 8 screens, with zero console errors and CORS working.
- [ ] Record both URLs in `docs/LINEUP.md` and in PR #1. Commit and push.

## After this phase (not part of this plan)

- **Worker secrets:** you set `CLOUDFLARE_API_TOKEN` (read scopes) and model provider keys. Live Cloudflare inventory and model delegation then show observed evidence.
- **Clerk sign-in:** a JWT template carrying `runtime_profile`, `tenant_id`, `workspace_id` and `profile_verified`. Then Cloudflare control can be enabled.
- **Endpoint Registry** (diagram layer 16): the next app.
- **Console:** its Service Management page switches to the standalone app.

## Verification

- `pnpm build` and `pnpm test` pass, including the new suites. The channel check shows no new violations, and the release, SBOM and deploy checks pass.
- Local: the Playwright end-to-end test passes against `wrangler dev`.
- Live: the smoke tests pass against the Worker URL and the Pages URL.

## Revisions during execution (founder direction)

- **Storage moved from D1 to the Spine Fabric SQL plane.** The Fabric declares governed plans, receipts and agentic runs as SQL-plane records, and D1 as cache only (launch gate 9). Task 5 became Postgres stores over the canonical tables, tested on PGlite. The API Worker reaches Neon `spineworkspace-neon-test` through Hyperdrive. No D1 database is created.
- **Secrets come from Infisical.** The Worker binds `INFISICAL_TOKEN` from the Cloudflare Secrets Store and resolves only its declared secrets. A Secrets screen shows their state by name. `tools/service-management-db.mjs` reads the database URL from Infisical to check and apply the idempotent migration.
- **Gate 8.** Only a preview build bundles the declared catalog. The deployed screens load the HTTP client alone, and a test checks the bundle.
- **End-to-end test.** It runs the real Worker app from Node on PGlite rather than `wrangler dev`, which would need a local Postgres. The deployed smoke test covers the Workers runtime and Hyperdrive.
