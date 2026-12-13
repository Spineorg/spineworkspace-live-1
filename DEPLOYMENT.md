# Deployment and publication

## Runtime profiles

- `development`: Development environment, engineering credentials, experimental/preview/stable channels, evidence level 3, preview principals allowed only for explicit development previews.
- `customer_zero`: Production environment, internal-business credentials, preview/stable channels, evidence level 4 plus tenant isolation.
- `external`: Production environment, customer credentials, stable channel only, evidence level 5 plus tenant isolation and independent readback.

Every profile is deny-by-default. A release manifest is not a tenant provision, an installation grant, or an observed runtime.

## Development database

```bash
docker compose -f infra/docker/docker-compose.dev.yml up -d database
export DEV_DATABASE_URL='mysql://spine:development-only-password@localhost:3306/spine_development'
pnpm --filter @spineworkspace/database build
pnpm --filter @spineworkspace/database migrate
pnpm --filter @spineworkspace/database seed
```

The migration creates tenant, workspace, principal, connection, binding, evidence, onboarding, execution, audit, model-route, and agent-run tables without destructive operations. Seeds are idempotent and cover all profiles and model routes.

## Production

1. Build all applications and services with `pnpm build`.
2. Run all tests with `pnpm test` and `node --test tests/contracts.test.mjs`.
3. Generate evidence with `node tools/release.mjs` and `node tools/sbom.mjs`.
4. Configure One Auth JWKS, issuer, and audience.
5. Configure the production MySQL `DATABASE_URL`, model providers, and the real Platform provisioning URL and readback contract.
6. Deploy through one of the supported paths:
   - `infra/docker/docker-compose.prod.yml`
   - `infra/cloudflare/wrangler.toml`
   - `infra/aws/` (ECS Fargate and RDS MySQL)
   - `infra/selfhosted/docker-compose.yml` with Caddy host routing
   - `infra/digitalocean/app.yaml` for App Platform and `infra/digitalocean/droplet.tf` for a Droplet with managed MySQL
   - `infra/composio/runtime.json` for Composio-managed integration and OAuth provisioning (not compute)
7. Run `/health` and `/health/ready` checks, then verify independent provider readback before marking any deployment healthy.

Platform exposes real JSON health contracts at `/health` and `/health/ready`; static HTML responses are never accepted as readiness evidence. The DigitalOcean source archive URL (`source_archive_url`) and administrator CIDR (`admin_cidr`) are required for Droplet bootstrap. Production database credentials are resolved through AWS Secrets Manager or Infisical, not committed to manifests.

## Infisical secret binding

`tools/bind-secrets.mjs` binds **every** secret in the selected Infisical project and environment — credentials for all workspace packages, MCP connectors, and integrated tools (One Auth, database, GitHub, DigitalOcean, Composio, Cloudflare, model providers, R2, Stripe/Razorpay, Coda, Webflow, and any key a package or service reads). Known keys are additionally normalized to the canonical names the runtime expects, and client-visible keys (`CLERK_PUBLISHABLE_KEY`, `PLATFORM_API_URL`, `SPINE_GATEWAY_URL`, `GATEWAY_URL`) are mirrored as `VITE_*` for the frontend apps.

```bash
export INFISICAL_TOKEN='<service-token>'
export INFISICAL_PROJECT_ID='<project-id>'
export INFISICAL_ENVIRONMENT='prod'
RUN_SECRET_BIND=1 node tools/bind-secrets.mjs
```

Bound files (all gitignored, mode 0600): `apps/platform/.env`, `apps/workbench/.env`, `apps/marketing/.env`, `infra/docker/.env.production`, and `.env.ci` (shell sourceable). In Bitbucket Pipelines, `RUN_SECRET_BIND=1` also exports every key into the step environment via `.env.ci`, so deploy hooks (e.g. `wrangler deploy`) and services see the full binding. Do not print secret values, copy them into deployment manifests, or commit the generated environment files.

## Netlify (frontends)

Each frontend app carries its own `netlify.toml`. Create one Netlify site per app linked to the Bitbucket repository `iworg/spineworkspace-live-1`, with the site Base directory set to the app folder:

- `apps/marketing` (build: `@spineworkspace/marketing`, publish `dist`)
- `apps/platform` (build: `@spineworkspace/platform`, publish `dist`)
- `apps/workbench` (build: `@spineworkspace/workbench`, publish `dist`)

Build-time environment variables (site settings, never in code):

- platform: `VITE_CLERK_PUBLISHABLE_KEY`
- workbench: `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_PLATFORM_API_URL`

Backend services stay on Cloudflare; production workers deploy through `node tools/deploy.mjs --profile customer_zero --target cloudflare` with `RUN_DEPLOY=1`.

## Publication

`release/development.json`, `release/customer_zero.json`, and `release/external.json` contain package manifests, runtime contracts, compiled binding checksums, migration/seed checksums, model routes, agent registry, and domain contract checksums.

`release/sbom.json` is the CycloneDX inventory for all apps, services, and packages.

CI verifies builds, contract tests, runtime tests, release drift, and SBOM generation. The publication workflow can validate with `dry_run: true` or publish with `dry_run: false` after an `NPM_TOKEN` is configured. No package or container is published implicitly.
