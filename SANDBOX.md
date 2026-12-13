# Sandbox environment

The sandbox is an isolated Development profile for local builds, contract tests, and dry-run deployment validation. It does not create a public deployment, tenant, production database, or runtime authority.

## Requirements

- Node.js 22+
- pnpm 9.15.9 through `npx`
- Docker with Docker Compose
- Optional Infisical development access for secret binding

## Start

```bash
cp infra/docker/.env.sandbox.example infra/docker/.env.sandbox
docker compose -f infra/docker/docker-compose.dev.yml up -d database
export $(grep -v '^#' infra/docker/.env.sandbox | xargs)
node tools/sandbox.mjs
node tools/deploy.mjs --profile development
```

`infra/docker/.env.sandbox` is gitignored. It must never contain production tokens, live database credentials, or provider secrets.

## Validate

```bash
node --test tests/contracts.test.mjs
node --test tests/deployment.test.mjs
node --test tests/sandbox.test.mjs
npx --yes pnpm@9.15.9 build
npx --yes pnpm@9.15.9 test
node tools/deploy.mjs --check
node tools/sbom.mjs
```

## Secret binding

Sandbox secret binding is disabled by default (`RUN_SECRET_BIND=0`). Enable it only with a development Infisical token and project:

```bash
export INFISICAL_TOKEN='<development-token>'
export INFISICAL_PROJECT_ID='<development-project>'
export INFISICAL_ENVIRONMENT='dev'
RUN_SECRET_BIND=1 node tools/bind-secrets.mjs
```

Secret values stay in local, gitignored environment files. Do not use the production Infisical environment in the sandbox.

## Cloud sandbox

The cloud sandbox is a hosted Development environment with its own managed database and isolated app/service topology. It uses `digitalocean-dev` by default, with Cloudflare development as an alternative. Public preview remains disabled until explicitly approved.

```bash
cp infra/docker/.env.cloud-sandbox.example infra/docker/.env.cloud-sandbox
node tools/cloud-sandbox.mjs
node tools/deploy.mjs --profile development --target digitalocean-dev
```

Cloud manifests:

- `infra/digitalocean/sandbox.yaml` — hosted application and worker services with managed development MySQL
- `infra/cloudflare/wrangler.sandbox.toml` — isolated development Worker configuration

The cloud sandbox is not production. Do not use production secrets, production data, production tenant IDs, or production OAuth grants. Dry-run never implies public deployment or health. Actual cloud publication requires an explicit approved execution and independent readback.

## Bitbucket Pipelines sandbox deploy

The `deploy-sandbox` custom pipeline runs the governed deployment flow for the Cloudflare development workers (`--profile development --target cloudflare-dev`). It is a dry-run that writes the release plan unless the `sandbox` deployment environment sets `RUN_DEPLOY=1`.

Required deployment environment variables (Repo settings → Deployments → sandbox):

- `CLOUDFLARE_API_TOKEN` (secured) and `CLOUDFLARE_ACCOUNT_ID`
- `RUN_DEPLOY=1` only when actual publication is explicitly approved
- Optional secret binding: `RUN_SECRET_BIND=1` with `INFISICAL_TOKEN`, `INFISICAL_PROJECT_ID`, `INFISICAL_ENVIRONMENT=dev`

Actual publication also requires real Cloudflare resource IDs for the D1 database, KV namespace, queue, Durable Object and workflow bindings declared in `infra/cloudflare/wrangler.sandbox.toml`. `tools/cloudflare-validate.mjs` blocks `RUN_DEPLOY=1` until the placeholders are replaced.

## Evidence states

- Database: declared until an independent readiness check is observed
- One Auth: not configured
- Model providers: not configured
- Provisioning: not configured
- Gateway health: not observed until probed
- Independent readback: not observed

A successful build or dry-run never implies a deployed, healthy, authorized, or reconciled runtime.
