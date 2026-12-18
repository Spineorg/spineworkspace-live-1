# Deployment and publication

## Runtime profiles

- `development`: Development environment, engineering credentials, experimental/preview/stable channels, evidence level 3, preview principals allowed only for explicit development previews.
- `customer_zero`: Production environment, internal-business credentials, preview/stable channels, evidence level 4 plus tenant isolation.
- `external`: Production environment, customer credentials, stable channel only, evidence level 5 plus tenant isolation and independent readback.

Every profile is deny-by-default. A release manifest is not a tenant provision, an installation grant, or an observed runtime.

## Application and API configuration

The release repository is `Spineorg/spineworkspace-live-1`. Workspace consumes the Platform API, and Service Management consumes the existing control-plane Worker. The Architecture Atlas is a design reference; it is not a runtime, a release source, or a connected provider.

- **Marketing build:** Set `VITE_PLATFORM_APP_URL` and `VITE_WORKSPACE_APP_URL` to the approved public HTTPS frontend URLs.
- **Workspace build:** Set `VITE_PLATFORM_API_URL` to the matching Platform API origin and `VITE_CLERK_PUBLISHABLE_KEY` to the public key for that environment. On Platform, set `WORKBENCH_ORIGINS` to the exact allowed Workspace origins. The local Replit preview uses its existing same-origin proxy instead.
- **Platform runtime:** Set `ONE_AUTH_ISSUER`, `ONE_AUTH_JWKS_URL`, and `ONE_AUTH_AUDIENCE` for the same Clerk environment. `DATABASE_URL` belongs to the server runtime. Configure `GATEWAY_HEALTH_URL` independently from `SPINE_GATEWAY_URL` for readiness observation. If running the small Docker Gateway relay, set `UPSTREAM_GATEWAY_URL` to the upstream catalog endpoint, rather than to the relay itself.
- **Service Management:** Set `VITE_SERVICE_MANAGEMENT_API_URL` and the public Clerk key for the same environment. When using the local Worker on port 8787, run `pnpm --filter @spineworkspace/service-management-api dev --env dev` and point the app on port 3010 at that Worker. Production operator IDs and credentials belong to the Worker; allowed frontend origins are declared in its Wrangler configuration.

The Docker build and runtime settings are declared in `infra/docker/.env.production.example`; provide approved values through the existing environment or Infisical workflow. Validate the Compose file with `docker compose --env-file <environment-file> -f infra/docker/docker-compose.prod.yml config --quiet`. That validates configuration without starting services.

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
5. Configure the approved Neon PostgreSQL `DATABASE_URL`, model providers, and the real Platform provisioning URL and readback contract. The MySQL development fixture is not a production data store.
6. Deploy through one of the supported paths:
   - `infra/docker/docker-compose.prod.yml`
   - `infra/cloudflare/wrangler.toml`
   - Live Cloudflare Workers are redeployed one at a time, in place under their live names, with `node tools/deploy-worker.mjs`. See [docs/WORKER_DEPLOYS.md](docs/WORKER_DEPLOYS.md).
   - `infra/aws/` (ECS Fargate and RDS MySQL)
   - `infra/selfhosted/docker-compose.yml` with Caddy host routing
   - `infra/digitalocean/app.yaml` for App Platform and `infra/digitalocean/droplet.tf` for a Droplet with managed MySQL
   - `infra/composio/runtime.json` for Composio-managed integration and OAuth provisioning (not compute)
7. Run `/health` and `/health/ready` checks, then verify independent provider readback before marking any deployment healthy.

Platform exposes real JSON health contracts at `/health` and `/health/ready`; static HTML responses are never accepted as readiness evidence. The DigitalOcean source archive URL (`source_archive_url`) and administrator CIDR (`admin_cidr`) are required for Droplet bootstrap. Production database credentials are resolved through AWS Secrets Manager or Infisical, not committed to manifests.

## Infisical secret binding

The `packages/secrets` resolver retrieves required runtime bindings from Infisical without storing them in the repository. `tools/bind-secrets.mjs` writes only local, gitignored environment files for Platform and production Docker.

```bash
export INFISICAL_TOKEN='<service-token>'
export INFISICAL_PROJECT_ID='<project-id>'
export INFISICAL_ENVIRONMENT='prod'
RUN_SECRET_BIND=1 node tools/bind-secrets.mjs
```

The resolver supports One Auth, database, GitHub, DigitalOcean, Composio, Cloudflare, model providers, and R2. Do not print secret values, copy them into deployment manifests, or commit the generated environment files.

## Publication

`release/development.json`, `release/customer_zero.json`, and `release/external.json` contain package manifests, runtime contracts, compiled binding checksums, migration/seed checksums, model routes, agent registry, and domain contract checksums.

`release/sbom.json` is the CycloneDX inventory for all apps, services, and packages.

CI verifies builds, contract tests, runtime tests, release drift, and SBOM generation. The publication workflow can validate with `dry_run: true` or publish with `dry_run: false` after an `NPM_TOKEN` is configured. No package or container is published implicitly.
