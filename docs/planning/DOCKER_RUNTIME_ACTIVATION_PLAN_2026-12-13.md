# Docker Runtime Activation and Remediation Plan

**Date:** 2026-12-13  
**Source review:** `docs/reviews/USER_DOMAIN_PLATFORM_REVIEW_2026-12-13.md`  
**Initial target:** Docker Compose only  
**Purpose:** execute the review findings in a controlled Docker runtime, prove the Platform end to end, and then activate domains incrementally

## 1. Scope and non-negotiable boundaries

This plan covers source remediation, Docker integration testing, production-like rehearsal, Customer Zero activation, domain activation, and conditional Billing work. It does not authorize deployment, provider OAuth, external writes, payment collection, Terraform apply, production reconciliation, or Replit publication.

### Boundaries

- Docker is the only initial runtime target. AWS, GCP, DigitalOcean, Cloudflare and Replit remain later acceptance targets.
- Use `infra/docker/Dockerfile.node` and `Dockerfile.static` for runtime images. The root `Dockerfile` remains a development preview image.
- Do not load the existing ignored `infra/docker/.env.production` into containers. It contains credential-shaped values and a multi-endpoint JWKS setting. Use a new ignored `.env.production.local` populated through the approved secret flow.
- AI never writes canonical truth directly. Consequential actions retain planHash → human approval → execution → independent readback → reconciliation → audit.
- Authorization denial is terminal. No connector, credential, host or model fallback is permitted after denial.
- Development stubs are labeled fixtures. Docker integration success is not production evidence.
- Do not activate all 21 domains simultaneously. Each domain requires its own evidence gate.
- No public MCP expansion beyond the ratified 29 tools.

## 2. Evidence levels

| Level | Purpose | What may be claimed afterward |
| --- | --- | --- |
| L0 — Source gate | Build, typecheck, static contracts and unit tests | Source is reviewable and reproducible |
| L1 — Docker integration | Real containers, MySQL, S3-compatible storage, test JWKS and local provider stubs | Docker wiring works; still not production |
| L2 — Production-like rehearsal | `NODE_ENV=production`, no preview fallbacks, real identity configuration, HTTPS object storage, durable records and real health probes | Runtime is ready for a controlled live acceptance proposal |
| L3 — Customer Zero live acceptance | One real user, one real connector read/write, independent readback, one model response, one MCP call, rollback/restore | Only the proven Customer Zero slice is active |
| L4 — Domain/external expansion | Per-domain live proof, external tenant isolation and optional paid acceptance | Expand only the domains and commercial flows that pass |

Every phase records declared, observed, executed, read-back and reconciled states separately.

## 3. Target Docker topology

### Core services

- `platform`, `marketing`, `workbench`
- `gateway`, `one-auth`, `marketplace`, `mcp-pool`, `mcp-connector`
- `spine-fabric`, `execution`
- `database` using MySQL 8.4

### Optional profiles

| Profile | Services | Activation rule |
| --- | --- | --- |
| `dev-storage` | S3-compatible MinIO service and bucket initializer | L1 only; HTTP permitted only in development |
| `observability` | OpenTelemetry collector, Prometheus or equivalent minimal alert sink | After application health contracts are stable |
| `billing` | `payment-gateway` | Only when Billing is explicitly in scope |
| `guide` | `spine-guide` | Optional; not required for the first live slice |
| `test` | Test JWKS, OpenAI-compatible stub and provider stub | L1 only; never deployed in production-like mode |

Production-like object storage uses HTTPS R2, S3 or Spaces. MinIO evidence remains L1 unless TLS with a trusted certificate is added.

## 4. Execution waves

### Wave 0 — Security and repository preflight

**Tasks**

1. Create `infra/docker/.env.production.local` from `.env.production.example`; leave values for the approved secret flow. Keep it ignored.
2. Do not copy, print, commit or mount the old `.env.production`. Rotate any genuinely live value it contains through the owning provider.
3. Configure exactly one `ONE_AUTH_JWKS_URL`; do not use comma-separated JWKS endpoints.
4. Add a secret-safe preflight that rejects tracked credential patterns, credential-bearing URLs, blank required production settings and multiple JWKS endpoints without printing values.
5. Add `serviceManagement.probe` authorization:
   - introduce `authedProcedure` and an operator/permission-aware procedure in `apps/platform/api/middleware.ts`;
   - apply them to privileged Service Management and administrative procedures;
   - retain intentional public read-only catalog and documentation endpoints.
6. Change `packages/connectors/src/placeholders.ts` so `testConnection()` and `sync()` return explicit `unsupported`/`not_implemented` results instead of success.
7. Correct `packages/connectors/src/__tests__/mcp-pool.parity.test.ts` to read `services/mcp-connector/contracts/public-tools.json`.
8. If Billing is in scope, require CA-verified MySQL TLS in `packages/database/src/billing.ts` before any provider acceptance.

**Tests**

- Unauthorized and non-operator probe calls fail without making outbound requests.
- Authorized probe calls are audited and use only approved service URLs.
- Every placeholder adapter is ineligible for health, installation or execution.
- The connector parity suite loads and validates exactly 29 public tools.
- Secret scans and `git diff --check` pass; no environment file content appears in logs.

**Exit gate:** G0 — no known stop-ship authorization, placeholder-success or tracked-secret issue remains.

### Wave 1 — Deterministic Docker baseline

**Tasks**

1. Repair `infra/docker/docker-compose.prod.yml`:
   - apply `x-service-defaults` or explicitly set `restart`, `env_file` and database dependencies per service;
   - use `.env.production.local`, never the old file;
   - add service healthchecks and appropriate `depends_on.condition: service_healthy`;
   - keep Billing, storage, observability and guide services behind profiles.
2. Harden runtime images incrementally:
   - run Node services as the built-in non-root `node` user;
   - add `init: true`, `cap_drop: ALL` and `no-new-privileges` where compatible;
   - test read-only root filesystems with `/tmp` as tmpfs before applying them broadly;
   - pin production base images by digest after the first working baseline.
3. Add bounded CPU/memory settings for local and hosted Docker to prevent uncontrolled resource use.
4. Verify that each runtime image contains its required config, migrations, declarations and bundled assets. Do not assume the bundle is complete because the build passed.
5. Add a Docker smoke runner gated by `RUN_DOCKER_SMOKE=1`; it must build, start, probe and stop the stack without external provider writes.
6. Keep `spine-guide` outside the first stack unless selected explicitly.

**Tests**

- `docker compose config --quiet` succeeds; full rendered config is never printed because it may contain secrets.
- Every image builds from a clean context with the frozen lockfile.
- Every core container reaches its declared health state or reports a precise configuration failure.
- No container runs with preview principals, sample MCP data or Customer Zero fixtures enabled in production-like mode.
- Restart, stop and recreation preserve MySQL data.

**Exit gate:** G1 — reproducible core containers with deterministic startup and no secret leakage.

### Wave 2 — Identity, persistence and dependency readiness

**Tasks**

1. Provision Docker MySQL and run the authoritative migrations from `packages/database/migrations`; do not use `apps/platform/db/schema.ts` as the schema source.
2. Seed only approved non-production data in L1. Do not install Customer Zero synthetic events or authorization grants in production-like mode.
3. Add a shared database health helper with a short timeout and a real `SELECT 1`; reuse the existing pooled connection discipline.
4. Update `/api/health/ready` to check:
   - actual database connectivity;
   - One Auth configuration and a sanitized JWKS reachability/shape check where configured;
   - gateway readiness when configured;
   - object-storage configuration/readback only when Fabric storage is enabled.
5. Point legacy `/health` and `/health/ready` to the same observation functions as `/api/health*`; retain explicit liveness versus readiness semantics.
6. Add real user acceptance with a verified One Auth principal and authoritative tenant/workspace membership. The standalone One Auth service remains discovery metadata unless its authority is changed through a separate ADR.
7. Add a PostgreSQL test service only to the test profile and execute the 246 skipped PostgreSQL-dependent Pipeline tests. Do not mix PostgreSQL and MySQL authorities in the same runtime profile.
8. Implement Docker backups and a separate restore target. Never test restoration by overwriting the only data volume.

**Tests**

- Readiness fails when the database URL exists but the database is stopped or credentials are invalid.
- Readiness fails closed for malformed/unreachable JWKS configuration.
- A real user receives only the authorized tenant/workspace projection; cross-tenant access is rejected.
- MySQL and PostgreSQL migration suites pass independently.
- A backup restores into a clean volume and row counts/checksums match the source evidence.

**Exit gate:** G2 — real identity, durable persistence and dependency-level readiness pass in Docker.

### Wave 3 — Real multimodal Fabric storage

**Tasks**

1. Extend `packages/spine-fabric/src/storage.ts` with authorized `putObject` and `getObject` support using the existing S3 client/configuration pattern.
2. Enforce tenant/workspace-prefixed object keys, content-length limits, content-type allowlists, sanitized errors and server-side credential resolution.
3. Store object manifests only after a successful provider response; keep uploaded, observed, read-back and reconciled states separate.
4. Implement the Store service/binding expected by `services/connector/src/index.ts`, or remove the compatibility file/upload routes until that service exists.
5. Add MinIO to the L1 `dev-storage` profile and prove real byte writes/reads. Use HTTPS R2/S3/Spaces for L2/L3.
6. Prove document, file, image/media and JSON manifests independently; do not infer binary evidence from metadata alone.

**Required tests**

- Write bytes → independently retrieve bytes → compare SHA-256, length and content type.
- Cross-tenant key access is denied; expired/invalid credentials fail closed.
- 404, 403, timeout, checksum mismatch and oversized content remain distinct.
- Restarting containers does not change object provenance or canonical state.

**Exit gate:** G3 — real object upload and independent binary readback pass, with no synthetic manifest promoted as provider truth.

### Wave 4 — Connectors, MCP, models and the first governed loop

**Tasks**

1. Select one initial provider path, preferring an existing host-controlled GitHub connection before creating a native integration.
2. Build the L1 provider stub only for deterministic tests; label all results simulated. Build the L3 acceptance separately with real authorization.
3. Prove the complete live chain in L3:
   - host/tenant authorization and binding health;
   - real source-object read and deduplicated ingestion;
   - pending governed review;
   - frozen planHash and explicit human approval;
   - one low-risk provider write;
   - independent provider readback;
   - reconciliation, audit and Workbench projection refresh.
4. Verify one authenticated public MCP call without changing the 29-tool contract. Add a separate live cross-host handoff proof before claiming federation.
5. Configure one admitted model provider and validate its response shape, usage, budget and tenant/workspace-scoped `agent_runs` record.
6. Keep unimplemented accelerators and random-score paths out of evidence. Validate model responses before extracting content.
7. Define probe authentication policy: public minimal health metadata or private authenticated probes. Never put credentials in health URLs.

**Exit gate:** G4 — one real governed read/write loop, one authenticated MCP call and one real model response are independently evidenced.

### Wave 5 — Canonical domain and projection hardening

**Canonical source**

Create `config/domains/registry.json` as the single domain authority. Each entry contains:

- canonical `domainId`, label and activation status;
- aliases and successor/predecessor relationships;
- schema key, KPI family and projection ID;
- authorized roles and role-projection ownership;
- canonical hostname and alias hostnames;
- Workbench package and runtime renderer;
- connector/capability bindings;
- acceptance level: `declarative_only`, `fixture`, `docker_integration`, `live_verified`.

Add a typed resolver in `packages/workbench-config/src/domain-registry.ts` and a `tools/project-domains.mjs --check` drift gate. Generate projections; do not maintain parallel handwritten domain lists.

**Required alias decisions**

| Current conflict | Required canonical decision |
| --- | --- |
| `founder` versus `Executive` | One canonical ID with the other retained as an alias |
| `people` versus `humanresources` | One domain ID, projection and hostname |
| `cs` versus `account-success` | Ratify distinct responsibilities or merge under one owner; no duplicate view authority |
| `engineering` versus `productengineering` | One projection owner with explicit alias behavior |
| Eight legacy workbenches versus 21 packages | Replace parallel lists with generated mappings |
| People onboarding versus requisition creation | Correct capability reference and require appropriate approval |

**Contract validation**

Add `packages/workbenches/test/domain-contracts.test.mjs` covering all 21 domains:

- unique IDs and paths;
- role default-view resolution;
- view/entity and entity-reference resolution;
- KPI fields and formula dependencies;
- workflow capability references and governance policy;
- Twin/skill and runtime-agent bindings;
- componentRef/importPath resolution or explicit `declarative_only` status.

**Runtime projection work**

- Map declarative views to the actual Workbench renderer or implement the intended component. Do not use stubs as acceptance evidence.
- Add missing canonical schema registrations and entity mappings.
- Align empty workflow arrays with Customer Zero operations or mark the package non-executable.
- Bind KPI formulas to certified evaluators; implement formulas beyond `win-rate` and `nrr` only with real canonical coverage and tests.
- Bind declarative Twin profiles to existing authorized agents where possible. New agents require a distinct unmet responsibility.

**Exit gate:** G5 — one canonical registry drives all domain projections, and every active domain passes structural contract validation.

### Wave 6 — Observability, release, backup and rollback

**Tasks**

1. Emit secret-safe JSON logs with request, tenant/workspace, planHash and correlation IDs; do not log prompts, tokens, connection strings or object contents.
2. Add the `observability` profile after core health is stable. Capture service health, request failures, provider latency, queue/backlog, model usage and reconciliation failures.
3. Add alert rules for readiness failure, repeated provider mismatch, stuck approvals, connector drift, model budget breach and restore failure.
4. Add `pnpm-lock.yaml` checksum evidence to `tools/sbom.mjs` and retain image digests in release evidence.
5. Replace positional AWS-style port indexing only if AWS is later selected; it is not part of the Docker-critical path.
6. Implement a Docker rollback runbook:
   - immutable image tag per release;
   - previous compose/image manifest retained;
   - rollback plan and human approval;
   - previous image redeployment without deleting volumes;
   - independent health/readback;
   - database restoration only as a separately approved operation.
7. Update `infra/hooks/rollback.sh` so it cannot be mistaken for an executed rollback. It may create a proposal, but execution requires the target-specific runbook and evidence.

**Exit gate:** G6 — release, alert, backup, restoration and rollback evidence is complete for the Docker target.

## 5. Domain activation sequence

A domain is activated only after G0–G5 and its own checklist pass. The following order minimizes simultaneous provider and schema change.

| Wave | Domains | Provider/evidence focus | Domain-specific prerequisite |
| --- | --- | --- | --- |
| D1 | Common Platform, `platform-administration`, `engineering` | Real user, GitHub read/write, deployment evidence | Admin role/view wiring; Engineering projection owner and entity mappings |
| D2 | `book-of-records`, `knowledge-management`, `founder`, `business-intelligence` | Document/object evidence, KPI lineage, executive projection | Book/BI/KM schema and KPI registration; Founder/Executive alias |
| D3 | `sales`, `revops`, `account-success`, `cs` | CRM ingestion, Account 360 and approved CRM update | CS/Account boundary; RevOps entity/KPI completeness |
| D4 | `technical-account-success`, `support`, `product`, `operations`, `ops` | Support escalation, delivery and operational requests | TAS/Support registry and role/skill mapping; Ops registration; Product/Engineering ownership |
| D5 | `marketing`, `campaigns`, `brandstore` | Approved content/campaign draft and publication readback | Campaign workflow parity; KPI fields; brand publication workflow; no unattended sends |
| D6 | `people`, `legal` | HR and contract projections only after explicit activation decision | People/humanresources unification, onboarding governance, Legal projection alignment |
| Conditional | `finance` and paid Billing | Test merchant, signed webhooks, independent subscription readback | MySQL TLS, atomic checkout operations, rate limits, dunning and entitlement enforcement |

Finance read-only projections may be activated with the relevant evidence wave; paid collection remains a separate gate.

## 6. Docker runbook by stage

The commands below are instructions for the relevant execution phase, not actions performed by this plan.

### Stage A — Source and Compose validation

```bash
cd /mnt/agents/output/app
npx --yes pnpm@9.15.9 install --frozen-lockfile --ignore-scripts
npx --yes pnpm@9.15.9 build
npx --yes pnpm@9.15.9 test

docker compose \
  --env-file infra/docker/.env.production.local \
  -f infra/docker/docker-compose.prod.yml \
  config --quiet
```

Do not print the fully rendered Compose configuration. It may contain resolved secrets.

### Stage B — L1 database and integration profile

```bash
docker compose -f infra/docker/docker-compose.dev.yml up -d database
npx --yes pnpm@9.15.9 --filter @spineworkspace/database build
npx --yes pnpm@9.15.9 --filter @spineworkspace/database migrate
npx --yes pnpm@9.15.9 --filter @spineworkspace/database seed

RUN_DOCKER_SMOKE=1 node tests/docker-runtime-smoke.mjs
```

The seed command is L1-only. Do not run fixture seeds or preview activation in the production-like profile.

### Stage C — Production-like rehearsal

```bash
docker compose \
  --env-file infra/docker/.env.production.local \
  -f infra/docker/docker-compose.prod.yml \
  build --pull

docker compose \
  --env-file infra/docker/.env.production.local \
  -f infra/docker/docker-compose.prod.yml \
  up -d --wait

curl -fsS http://localhost:3000/api/health
curl -fsS http://localhost:3000/api/health/ready
docker compose -f infra/docker/docker-compose.prod.yml ps
```

`up` is consequential and requires the corresponding approved execution phase. L2 additionally requires verified identity, HTTPS object storage, no preview fallbacks and independent configuration readback. Local container health alone does not establish L2.

### Stage D — Logs and evidence

```bash
docker compose -f infra/docker/docker-compose.prod.yml logs --no-color --tail=100 platform
docker compose -f infra/docker/docker-compose.prod.yml logs --no-color --tail=100 spine-fabric
node tools/release.mjs
node tools/sbom.mjs
node tools/deploy.mjs --check
```

Review logs for accidental sensitive values before sharing them. Store sanitized evidence under `docs/evidence/<date>/docker-<wave>.md` with image digests, config checksum, planHash, test results, health observations, independent readback and unresolved failures.

## 7. Required test and evidence matrix

| Evidence area | Automated gate | Independent acceptance |
| --- | --- | --- |
| Source | Frozen install, full build, full Node 22 regression, typecheck and diff hygiene | Review changed files and release manifest |
| Authorization | Probe and privileged-route tests prove unauthenticated calls cannot cause requests | Operator call audit and denied-call evidence |
| Compose | Static Compose tests, clean image builds and container smoke | Restart/recreate and non-root/security checks |
| Persistence | MySQL/PostgreSQL migrations and store tests | Backup restoration into a clean volume |
| Readiness | Database-down, bad-JWKS, gateway-down and storage-down cases | Orchestrator/readiness behavior observed |
| Fabric | Put/get, checksum, size, content type, tenant scope and failure tests | Independent object readback and manifest reconciliation |
| Governed execution | Plan, approval, provider, mismatch and tenant-isolation tests | Real provider readback and audit receipt |
| MCP/federation | 29-tool parity and protocol tests | Authenticated live MCP call and cross-host evidence |
| Models | Response schema, budget, usage and scoped-run tests | Real provider response and run readback |
| Domains | All 21 contract definitions validated | Per-domain live activation checklist |
| Operations | Release/SBOM drift and secret scans | Restore and rollback drill with observed health |

## 8. Pull-request execution order

Keep changes reviewable and avoid one large remediation commit.

1. **PR-01 — Stop-ship security:** authenticated procedures, probe authorization, placeholder fail-closed behavior, connector parity path, secret-safe preflight and tests.
2. **PR-02 — Docker baseline:** Compose defaults/profiles, healthchecks, non-root runtime, bounded resources, image smoke tests and environment-template completion.
3. **PR-03 — Persistence and readiness:** real database/JWKS/storage probes, unified health endpoints, backup/restore automation and PostgreSQL test profile.
4. **PR-04 — Fabric:** authorized put/get, Store service/binding, MinIO L1 tests and HTTPS storage L2 acceptance.
5. **PR-05 — Canonical domains:** registry, generated projections, alias decisions, structural tests and runtime renderer mappings.
6. **PR-06 — Governed live slice:** host-first connector, approved low-risk write, independent readback, authenticated MCP and one real model run.
7. **PR-07 — Operations:** observability, alert rules, lockfile SBOM evidence, immutable releases and verified rollback.
8. **PR-08+ — Domain waves:** D1 through D6 in separate PRs with per-domain evidence. Billing remains a separate conditional PR series.

Every PR includes the authoritative build/test gates, `git diff --check`, updated acceptance evidence and explicit remaining live-environment gates. No PR claims production solely from preview success.

## 9. Definition of done for the first Docker live slice

The first Customer Zero Docker slice is complete only when all statements are independently true:

- G0–G6 are closed with linked evidence.
- One real user is verified and restricted to the intended tenant/workspace.
- The Docker stack runs without preview principals, synthetic customer events or sample MCP data.
- MySQL persistence survives container recreation and a clean-volume restore succeeds.
- One real connector object is ingested and deduplicated into pending review.
- One low-risk provider write is explicitly approved, executed, independently read back and reconciled.
- One real document/file is uploaded and independently retrieved with matching checksum.
- One authenticated public MCP call succeeds without changing the 29-tool contract.
- One real model response records usage and a tenant/workspace-scoped run.
- Readiness fails when a required dependency is unavailable.
- Logs contain no detected credentials, prompts or tenant secrets.
- A previous immutable image is restored through the governed rollback runbook and passes health checks.
- Only the domains supported by this evidence are marked live; every other domain remains fixture or declarative.

## 10. Immediate continuation point

Start with **PR-01 and PR-02**, keeping all external providers disabled. Once G0/G1 pass, continue with persistence/readiness and Fabric before touching domain expansion or live paid flows. This gives the Docker runtime a safe, inspectable base for every subsequent integration.
