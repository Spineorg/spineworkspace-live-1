# Final infrastructure — Spine Platform and Workspace

**Status:** Consolidated infrastructure reference. Declared configuration only; no deployment, observation or provider readiness is implied.
**Date:** 13 December 2026
**Authority:** [`config/infrastructure/estate.json`](../../config/infrastructure/estate.json), [`config/environments/registry.json`](../../config/environments/registry.json), [`infra/deploy/profiles.json`](../../infra/deploy/profiles.json), [ADR-2026-12-13-01](../canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md).

---

## 1. Primary runtime

| Concern | Choice | State |
|---|---|---|
| Compute | **Cloudflare Workers** | Primary target; Workers adapters and release evidence remain pending |
| Fortress database | **Neon PostgreSQL** | Declared; baseline migration not yet validated at a commit |
| Operational state | **Cloudflare** — D1, KV, Durable Objects and Queues | Owns intake, caching and coordination; canonical data has one Neon home |
| Identity | **Clerk**, configured against Neon, behind the `ONE_AUTH_*` contract | Wired in Platform and Workbench |
| File and media bytes | **Source systems** | Spine retains authorized revision references in Neon. R2 is excluded by [ADR-2026-12-18-02](adr/ADR-2026-12-18-02-one-home-per-record.md). |
| Release authority | **GitHub** `Spineorg/spineworkspace-live-1`: pushed commits are the source. Worker deploys run locally through `tools/deploy-worker.mjs` and record their commit (ADR-2026-12-18-04). | Source authority verified; traceable Worker deploys in progress |
| Secrets | **Infisical** project `iw-providers`, bound at deploy time | Wired through `tools/bind-secrets.mjs` |
| Frontend hosting | Cloudflare Pages, Netlify, Lovable, Replit or local | Same artifact per surface; one primary host to certify |

Google Cloud, AWS, DigitalOcean and self-hosted targets remain declared alternatives. They are not the primary path and provision nothing by default.

---

## 2. Environments

| Profile | Environment | Default target | Allowed targets | Approval | Readback |
|---|---|---|---|---|---|
| `development` | dev | `docker-dev` | docker-dev, cloudflare-dev, digitalocean-dev, gcp | not required for local preview | required for provider deployments |
| `customer_zero` | prod | `cloudflare` | cloudflare, aws, digitalocean, selfhosted, gcp | org-admin plan approval | required |
| `external` | prod | `digitalocean` in the current deploy profile | digitalocean, aws, cloudflare, selfhosted, gcp | org-admin plan approval and readback | required |

**Alignment gap:** the deploy profile still defaults `external` to DigitalOcean, while the accepted runtime decision is Cloudflare-first. The profile needs to be aligned before an external deployment. Until then, the estate and ADR-01 describe the target, and the deploy profile describes the current declaration.

Frontend policy per profile:

- `development` — local origins `localhost:3000/3001/3002/3100`, embedded Workbench, fixtures only.
- `customer_zero` — `platform.spineworkspace.com` and `workbench.spineworkspace.com`, production, governed writes only.
- `external` — verified tenant from the principal, same hosts, governed writes only, tenant-isolation and readback evidence required.

---

## 3. Service portability

21 services are declared. Portability is honest, not aspirational.

| Portability | Count | Services |
|---|---|---|
| `worker_configured` | 10 | gateway, connector, continuity, govern, hermes, intelligence, knowledge, loader, normalizer, pipeline |
| `adapter_required` | 7 | mcp-connector, execution, marketplace, payment-gateway, mcp-pool, one-auth, spine-fabric |
| `library` | 2 | conformance, shared |
| `migration_only` | 1 | tenants |
| `python_service` | 1 | spine-guide |

**Workers adapter gaps** (from the estate):

- `mcp-connector` imports `node:sqlite` and `node:fs`.
- `execution` imports `node:http` and `node:events`.
- `marketplace` imports `node:fs` and `node:path`.
- `payment-gateway` imports `node:http` and `node:events`.
- `mcp-pool`, `one-auth` and `spine-fabric` start through `services/shared` Node HTTP and need a Workers entry point.

`services/gateway` is configured in `infra/cloudflare/wrangler.toml`. The other nine Worker services carry their own `wrangler.toml`.

---

## 4. Data stores

| Store | Owns | Never owns |
|---|---|---|
| Neon PostgreSQL | Fabric relational records; tenants, workspaces, membership, bindings, work, plans, approvals, receipts, audit, billing | Operational caches; provider secrets |
| Cloudflare D1 | Continuity sessions, checkpoint indexes, edge operational records | Canonical business truth |
| Cloudflare KV | Caches, tenant configuration projections, rate state | Durable evidence |
| Durable Objects | Coordination, execution state, single-owner queues | Canonical records |
| Cloudflare Queues | Execution and sync jobs | Records of record |
| R2 / S3 / Spaces | Fabric artifacts: documents, files, images, media, exports | Database rows or credentials |
| MySQL | Frozen legacy schema | Forward schema work |
| Provider systems | The operational records they own | Shared context or governance |

Every record carries tenant, workspace, canonical ID, source provider, connection, external record ID, evidence class, observed time and version. Artifacts are verified by readback against their manifest.

---

## 5. Hosts and network

- [Cloudflare MCP portal configuration](../../config/mcp/cloudflare-portal.json) describes the Access-protected portal and its per-user OAuth connection to Spine Network MCP. On 18 December 2026 Cloudflare reported the connector attached and waiting for authorization, with zero synced tools. Each upstream server also needs its own Access application with an Allow policy; without one, no portal user can select the server. On 19 December 2026 Tana received one with the members-only policy that also protects the portal. Superhuman Docs still had none, and all three upstreams were still waiting for authorization with zero synced tools. The MCP registry remains the discovery contract; the portal does not replace Spine workspace authorization or expose the internal pool.
- [Observed Cloudflare model infrastructure](../../config/models/cloudflare-observed.json) records AI Gateway names, provider slugs and model-service Workers. A registered provider is configuration evidence; production model routing requires an authenticated, persisted inference run.

Target hostnames, not observed deployments:

| Host | Surface | Notes |
|---|---|---|
| `spineworkspace.com` | Marketing | Static |
| `platform.spineworkspace.com` | Platform console | Worker and static |
| `workbench.spineworkspace.com` | Portable Workbench | Static artifact; origin must be in `WORKBENCH_ORIGINS` |
| `docs.spineworkspace.com` | Docs | Target; current docs app is a scaffold |
| `mcp.spineworkspace.com/mcp` | Spine Network MCP | Public 29-tool edge; single agent gateway |
| `api.spineworkspace.com` | Platform API | Not an MCP authority |

`config/runtime-ownership.json` is a stale November declaration and references removed apps (`web`, `admin`, `agentic-home`). It is not authoritative for the current estate.

---

## 6. Delivery

- **GitHub is the only release authority.** Workflows: `ci.yml`, `deploy-runtime.yml`, `publish-packages.yml`, `close-cursor-prs.yml`. Bitbucket and CircleCI are retired.
- **Cloudflare Workers:** each Worker is redeployed in place under its live name, locally, through `tools/deploy-worker.mjs` (ADR-2026-12-18-04). See [WORKER_DEPLOYS.md](../WORKER_DEPLOYS.md).
  - Every version is tagged with its commit.
  - The tool records the version it replaces, reads the deployment back, and rolls back on failure.
- **Three pipelines target:** Platform, Marketplace, Workbench. The source repository is read-only and runs no pipeline.
- **Deploy flow:** scope → preinstall → build → test → evidence → predeploy → deploy → verify → postdeploy → readback → audit → notify.
- **Release evidence:** `release/` manifests, SBOM, deploy-profile validation, skill bindings, audit. Checksums cover the binding tool and runtime contracts; regenerating evidence is a deliberate step, not a side effect.
- **Approval:** production deployments require org-admin plan approval and independent readback. `RUN_DEPLOY=0` is the default; a dry run is not a deployment.

---

## 7. Secrets

- Source of truth: **Infisical**, project `iw-providers`, environment `dev` or `prod`.
- `tools/bind-secrets.mjs` reads the selected environment and writes one file atomically with mode `0600`: `dev` writes `apps/platform/.env`, and `prod` writes `infra/docker/.env.production` containing only the variables the production Compose file reads, so operator and deployment tokens stay out of it. Values are single-quoted, and values containing a newline, quote or trailing backslash are refused. A run fails if a variable Compose requires is missing. It never prints values; it prints the count and file name.
- Runtime contract aliases: `ONE_AUTH_*` accepts `CLERK_*`; `DIGITALOCEAN_*` accepts `DO_*`; `GITHUB_TOKEN` accepts `GH_TOKEN`.
- Settings contract: [`config/environments/README.md`](../../config/environments/README.md) lists, by name only, every setting, secret and API key each deployment target needs and where it comes from (`settings-contract.json`, declared), and which are present in Infisical and GitHub (`settings-observed.json`, observed with a date). `node tools/settings-contract.mjs --check` fails when code and contract drift.
- No secret values in the repository, configs, logs, client bundles or release evidence. Placeholders and references only.
- The browser holds no provider credentials and no Neon connection string.

---

## 8. Observability and evidence

- Correlation IDs across frontend, Gateway and provider.
- Health endpoints: `/api/health` and `/api/health/ready`; legacy `/health` and `/health/ready`.
- Connector freshness, action-run status, readback outcomes and release provenance are first-class records.
- Evidence states: **declared, observed, executed, read back, reconciled**. They are never collapsed.
- A green build, a configured route or a deployed Worker with zero bindings is not availability.

---

## 9. Recovery and infrastructure gaps

| Gap | Source | Status |
|---|---|---|
| `infra/secrets/registry.yaml` | `spineworkspace-live` | Absent here |
| `infra/config/` — adk, connectors, mcp, models.yaml, spine-network | `spineworkspace-live` | Absent here |
| MCP gateway and provider MCP servers | `spineworkspace-live/services` | Absent; `mcp-connector` and `mcp-pool` exist |
| `connector-sync`, `webhook-ingress`, `workflow` | `spineworkspace-live/services` | Absent; parts live in connector and loader |
| `one-access`, `capability`, `billing`, `task-management`, `telemetry` | `spineworkspace-live/services` | Absent or route-only |
| `spine-network`, `spine-entities`, `mcp-bridge`, `rbac`, `tenancy`, `webhooks`, `design-system`, `ui` | `spineworkspace-live/packages` | Absent |
| Docs application | `spineworkspace-live/apps/docs` | Current `apps/docs` is a 13-file Vite scaffold |
| Workbench implementation | Local `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench` | `packages/workbench-ui` is a re-export shim |
| Neon baseline | — | No validated migration at an exact commit |
| Fourth repository | — | Pending creation; not yet in the estate |

Recovery is by capability, behind contracts and tests, with the source revision recorded. It does not create a second runtime beside an existing one.

---

## 10. What this page does not claim

No Cloudflare resource is provisioned or observed by this document. No Neon migration has run. No Worker is deployed. No DNS or host has moved. No secret is copied. No production readiness, customer count or provider grant is claimed. Those require release evidence at an exact commit, readback and reconciliation.
