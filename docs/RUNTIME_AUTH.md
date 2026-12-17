# Platform sign-in and Docker deployment

A Clerk session identifies the person. The Platform and Service Management API verify a signed runtime token before reading workspace records. Administrative actions require additional authority. The Docker sandbox used to edit the repository has a separate sign-in.

## Service Management

The [endpoint registry](../contracts/service-management-endpoints.json) maps the ten screens to API methods, response fields and required scopes. The API enforces access. The Cloudflare inventory has a separate anonymous response without tenant plans. The release evidence records the contract, Worker configuration and SQL migration digests.

Build the Pages UI with `VITE_SERVICE_MANAGEMENT_API_URL` pointing at the trusted HTTPS Worker and the same `VITE_CLERK_PUBLISHABLE_KEY` as Platform. With no API URL, the app opens its local catalog preview. With an API URL and no Clerk key, the anonymous catalog is still available.

In the Worker set `UI_ORIGINS` to the allowed console origins, `ONE_AUTH_JWKS_URL` to the issuer's HTTPS key set, and `ONE_AUTH_ISSUER` and `ONE_AUTH_AUDIENCE` to the actual token issuer and audience. Bind the tenant data store through Hyperdrive. Keep production `ENVIRONMENT` distinct from the local development mode, which has a synthetic identity. Leave `CLOUDFLARE_CONTROL_ENABLED` disabled until the execution path has been verified.

The UI asks Clerk for the `spine-runtime` template on protected requests. The Worker expects RS256 or ES256, a valid expiry, a user subject, verified membership, tenant and workspace IDs, and an external or customer_zero profile. Values must come from trusted membership and authorization data. Do not use user-editable metadata, form inputs or a universal static grant. Operator requests use the person's signed subject for audit attribution even when a connector is organization-owned.

| Operation | Required signed scope |
|---|---|
| List executions and model runs within the caller's workspace | `service-management.read` |
| Probe configured services | Also `service-management.probe` |
| View Cloudflare resources | Also `service-management.cloudflare.read` |
| Prepare or execute Cloudflare changes | Also `service-management.cloudflare.plan` or `service-management.cloudflare.execute` for the corresponding operation |
| Delegate to a model | Also `service-management.models.delegate` |
| Inspect secret status | Also `service-management.secrets.read` |

Use a space-separated `scope` or an `scp` claim. All operations beyond workspace history also require the signed tenant and workspace to match the Worker's `OPERATOR_TENANT_ID` and `OPERATOR_WORKSPACE_ID`. These new grants are opt-in. A general Platform login or an MCP approval grant conveys no operator permission. Keep provider API keys in the existing secret store. Never include them in a browser token.

### Verifying a console build

1. Open **Release checks** at `#/readiness`. With no API URL, the production build uses repository declarations only. Searching the endpoint registry never invokes a route.
2. In a connected build, `GET /health/ready` reports database, secret manager and identity configuration separately. Its v1 HTTP status is the database signal. A successful response alone does not verify login, provider access or the entire release.
3. `GET /api/session` returns signed-out status to anonymous callers. For a bearer request it validates workspace read access and returns the effective probe permission. It never returns token material or subject identifiers. Missing, invalid or incompatible session responses leave probing unavailable. Every probe rechecks permission on the Worker.
4. Run an authorized probe of the management API from **Observations**. Refreshing the release screen rechecks prerequisites without dispatching a probe. Probe observations are scoped to this console session. Development and preview modes cannot pass the production checks.
5. Match the deployed bundle and Worker to the intended release. Verify isolation with a second tenant and check one approved provider round trip with independent readback before opening integrations.

## Production Compose

The [example](../infra/docker/.env.production.example) lists deployment settings. Provision real values outside Git. Use separate application and database credentials, distinct MySQL root and application passwords, and set the actual Workbench origin and Platform API URL. Set `CLERK_FRONTEND_HOST` to the Clerk frontend API hostname without the URL scheme. Rebuild both Vite apps when public settings change. This Compose target uses the MySQL onboarding store. Apply the repository migrations, including the onboarding plans table, to the target database before customer use.

To use Infisical, build the secrets package first with `pnpm --filter @spineworkspace/secrets build`. With a project ID, environment and machine identity configured in a trusted shell, run `pnpm secrets:bind`. The tool replaces only the selected environment file. Production writes `infra/docker/.env.production`, development writes `apps/platform/.env`. Validate the intended target before replacing an existing local file. Supply all required settings together. This dotenv writer rejects multiline values, single quotes and trailing backslashes. Other host credentials stay in their own secret channels.

Validate without starting services or printing the rendered configuration.

```sh
docker compose --env-file infra/docker/.env.production -f infra/docker/docker-compose.prod.yml config --quiet
docker compose --env-file infra/docker/.env.production -f infra/selfhosted/docker-compose.yml config --quiet
```

The deployment hook also accepts a separate file via `SPINE_COMPOSE_ENV_FILE`. It checks the rendered configuration before starting containers. The self-hosted Caddy routes use Compose service DNS. Cloudflare Pages and the Service Management Worker are separate deployment targets. The standalone discovery endpoint is not a browser session check.

## Check the existing Docker Cloud sandbox

Run these checks on the client that has the Docker login. The first command checks a previously configured alias. For an ID-based setup, use the existing ID reported by the Docker console.

```sh
sh tools/check-cloud-sandbox.sh
sbx --cloud ls
sh tools/check-cloud-sandbox.sh sbx_ID
```

If the sandbox is running and its generated SSH configuration needs refreshing, sign in with `sbx login` and run `sh tools/check-cloud-sandbox.sh --refresh sbx_ID`. This explicitly runs Docker's SSH setup and checks again. The check leaves the repository unchanged. Exit status 2 means a client setup problem, 255 means SSH could not connect, 3 means the expected checkout was unavailable, and 4 means the Git read failed after SSH connected. The check does not test push rights. See [Docker Cloud SSH](https://docs.docker.com/ai/sandboxes/cloud/usage/#connect-with-ssh).

## Before production use

Verify an external tenant can sign in to Workbench and view its own records. Check that a different tenant cannot read them, that ordinary users cannot use operator actions, and that sign-out clears the session view. Test provider consent, approved execution and independent readback with a sandbox account before allowing live writes.
