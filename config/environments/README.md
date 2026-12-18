# Environment settings contract

Every setting, secret and API key each deployment target needs, where each one comes from, and which of them are present today. **Names only.** No value is recorded in any file here, and the tool that maintains them drops values where they arrive.

| File | State | What it says |
|---|---|---|
| [`registry.json`](registry.json) | declared | Runtime profiles (`development`, `customer_zero`, `external`) and the deployment environment each binds (`dev`, `prod`). |
| [`settings-contract.json`](settings-contract.json) | declared | The settings each target needs, derived from the code and configuration that read or supply them. It does not say any value exists. |
| [`settings-observed.json`](settings-observed.json) | observed, dated | Presence by name in Infisical and GitHub, with Worker bindings taken from the dated Cloudflare snapshot. Presence does not verify the value or deployment behavior. |

Declared and observed stay separate states. Nothing in the contract is evidence that a setting is configured; nothing in the observation is evidence that a deployment works.

## The contract

`targets` holds one entry per deployment target (57 targets and 537 variables on 18 December 2026):

| Kind | Targets | Derived from |
|---|---|---|
| `container` | `platform-container`, the production Compose stack | `infra/docker/docker-compose.prod.yml`, its Dockerfiles, `infra/docker/.env.production.example`, `tools/bind-secrets.mjs` |
| `worker` | one per wrangler config with a Worker entry (43; the Service Management UI config is a Pages build) | each `wrangler.toml`/`wrangler.jsonc` (vars, Secrets Store bindings, environments) and the Worker's `*Env`/`*Bindings` types |
| `ci-workflow` | one per `.github/workflows/*.yml` (4) | `secrets.*` and `vars.*` references per job, and the scripts each job runs |
| `ci-smoke` | `ci-docker-smoke` | `infra/docker/docker-compose.ci.yml` (values generated per run) |
| `frontend-build` | marketing, platform, docs, service-management, workbench, workbench-ui | `import.meta.env` reads, `.env.example`, Compose build args, `config/infrastructure/estate.json` hosting targets |
| `local` | `local-development` | `tools/bind-secrets.mjs` (dev), `infra/docker/.env.sandbox.example`, `apps/*/.env.example`, `services/*/.env.example` |
| `sandbox` | `cloud-sandbox` | `infra/docker/.env.cloud-sandbox.example` |

Each variable records `name`, `required`, `secret`, `purpose`, `readBy` (the files that read it) and `source`:

| `source.store` | Meaning |
|---|---|
| `infisical` | Project `iw-providers`, the named `environment`, folder `/`. `key` is the vault name the value comes from; `aliases` are accepted alternatives **in the binder's precedence order** (the only array not sorted); `derivedBy` marks values the binder derives (MySQL credentials from `DATABASE_URL`); `resolvedAt: runtime` marks names a Worker reads from Infisical itself. |
| `github-actions` | A repository, organization or environment `secret` or `variable`. |
| `cloudflare-worker-secret` | A Worker binding set outside the repository: `wrangler secret put`, the dashboard, or a Secrets Store binding (`via: secrets-store`, with `storeId` and `secretName`). `secret: false` entries are plain settings that still live outside the repository. |
| `wrangler-vars` | A `[vars]` entry in the wrangler config. `environments` lists where it is declared; wrangler does not inherit vars into `[env.*]`. |
| `literal-config` | Fixed in repository configuration (Compose literals, Dockerfile `ENV`, example env files, values the binder writes itself). |
| `undeclared` | Read by code, but no file in the repository says where the value comes from. |
| `vercel` | Reserved. No `vercel.json` exists in the repository today. |

`required` is derived, never judged: a Compose `${NAME:?}`, a non-optional field in a Worker Env type, or a workflow reference without a `||` fallback. Literal and generated values are listed but cannot be missing. `purpose` comes from the code that reads the setting or the comment beside it, else `unknown`.

`informational` lists names the code reads that no target supplies; they are reported, not required. `declaredGaps` lists required Worker vars absent from some `[env.*]` blocks. `configIssues` records configuration the derivation could not take at face value.

## Refreshing

```sh
node tools/settings-contract.mjs --check     # offline; exits 1 and prints the drifting names
node tools/settings-contract.mjs --write     # regenerate the contract after code or config changes
INFISICAL_TOKEN=… node tools/settings-contract.mjs --observe   # network: Infisical REST API and gh
```

- `--check` re-derives the referenced names from the sources and compares them, their `required`, `secret` and `source` with the committed contract. `tests/settings-contract.test.mjs` runs the same check in the root `test` script.
- `--write` keeps purposes already in the contract; set one to `unknown` to re-derive it.
- `--observe` reads `INFISICAL_TOKEN` and `INFISICAL_PROJECT_ID` (default: the contract's project), lists every environment recursively with `viewSecretValue=false`, keeps only names the contract references, and reads GitHub with `gh` (authenticated, names only). `--infisical-snapshot <file>` takes a names-only snapshot captured another way; `--repo` and `--observed-at` override the defaults.
- When `config/infrastructure/cloudflare/workers.json` exists, `--observe` also compares each declared Worker secret with the live Worker's secret names. Until then Worker secrets are `not_checked`.

## Observed on 18 December 2026

`settings-observed.json` combines the 18 December Infisical MCP inventory and subsequent name readback, GitHub settings read through `gh`, and the [dated Cloudflare snapshot](../infrastructure/cloudflare/README.md).

- **Infisical `iw-providers`:** `prod` 143 names, all at `/`; `dev` 75 (`/` and `/model-providers`); `staging` empty. The three Platform service address names are present; the connection masks their values.
- **GitHub `Spineorg/spineworkspace-live-1`:** no repository, organization or environment secrets or variables. The only environment is `copilot`. GitHub reports the repository as public.

### Required settings that are missing

| Target | Missing | Where |
|---|---|---|
| `workflow:publish-packages` | `NPM_TOKEN` | GitHub. Needed only when `dry_run=false`. |

The observation's `summary` lists missing and unchecked names per Worker. `worker_not_in_snapshot` means no exact match for that configured Worker name in the dated snapshot.

### Present only through aliases or derivation (Infisical `prod`)

`ONE_AUTH_JWKS_URL` via `JWKS_URL`, `ONE_AUTH_ISSUER` via `CLERK_ISSUER`, `ONE_AUTH_AUDIENCE` via `OAUTH_RESOURCE`; `MYSQL_DATABASE`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` and `MYSQL_USER` derived from `DATABASE_URL`. `VITE_CLERK_PUBLISHABLE_KEY` and `DATABASE_URL` are present under their own names.

### Optional settings missing from Infisical `prod`

`CLERK_FRONTEND_HOST`, `GATEWAY_HEALTH_URL`, `SERVICE_MANAGEMENT_GATEWAY_URL`, `UPSTREAM_GATEWAY_URL`, `VITE_PLATFORM_API_URL`, `VITE_PLATFORM_APP_URL`, `VITE_WORKSPACE_APP_URL`, `WORKBENCH_ORIGINS` and every `SPINE_FABRIC_*` setting. The Compose defaults apply where they exist.

### Read by code, supplied by no target

- **Platform API:** 28 names and the dynamic `SERVICE_MANAGEMENT_*_URL` are read by `apps/platform/api` but not passed to the `platform` service, including the billing, Razorpay and Stripe settings, `APP_ID`, `APP_SECRET` and the Cloudflare control settings. Only `SERVICE_MANAGEMENT_GATEWAY_URL` of the dynamic names is passed.
- **Declared but never interpolated:** 29 names in `infra/docker/.env.production.example` are not referenced by the production Compose file, so the binder never writes them and no service receives them. `GOOGLE_API_KEY`, `OPENAI_API_KEY` and `XAI_API_KEY` exist in Infisical `prod` but cannot reach a container this way.
- **Host adapter secret refs** (`config/hosts/host-adapters.json`): `services/mcp-connector` resolves them from Infisical at run time, but Compose gives it no `INFISICAL_TOKEN` or project. `DESCOPE_HOST_KEY_CLAUDE_CODE`, `DESCOPE_HOST_KEY_DEVIN` and `DESCOPE_HOST_KEY_ZED` exist in `prod`; `DESCOPE_HOST_KEY_LOVABLE` and `JULES_API_KEY` do not.
- **Service Management API Worker:** its Infisical identity bindings (`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`) are commented out in its wrangler config and no `INFISICAL_TOKEN` binding is declared, so its runtime Infisical refs resolve only if one is set on the Worker outside the repository (not checked). Of those refs, `CLOUDFLARE_API_TOKEN`, `GOOGLE_API_KEY`, `OPENAI_API_KEY` and `XAI_API_KEY` exist in `prod`. The models.dev endpoint names (`*_BASE_URL`, `AZURE_OPENAI_ENDPOINT`) have no binding.
- **`deploy-runtime` workflow:** binds GitHub environments `development`, `customer_zero` and `external`, none of which exist, and passes only `RUN_DEPLOY` to the hooks. The hooks read 18 names it never passes, among them `DEPLOY_TARGET` (so `deploy.sh` falls back to `docker`), the health and readback URLs and the GCP settings. Provider CLIs the hooks call (wrangler, terraform, doctl) get no credentials from the workflow either.
- **Frontend builds:** `apps/service-management` and `apps/workbench` read `VITE_CLERK_PUBLISHABLE_KEY` and their API origin with no declared source; the Platform image build does not pass `VITE_PLATFORM_API_URL`.
- **Workers:** 7 required vars are missing from some `[env.*]` blocks (`declaredGaps`), and 19 `process.env` reads sit outside Worker entries and Env types (for example the dev-mcp runner and the knowledge server).

Bitbucket Pipelines are excluded: the pipeline declares itself non-authoritative and references no secured variables.
