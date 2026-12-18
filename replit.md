# SpineWorkspace on Replit

> Last updated: 2026-12-15 · Runtime: Node.js 22 + pnpm 9.15.9 · Database adapters: MySQL and PostgreSQL

## Project context

This repository contains three customer product apps and their services:

- `apps/marketing` — public Marketing application.
- `apps/platform` — Platform Console and API, including organization living memory and Schema Registry.
- `packages/workbench-ui` — the separately served Workspace frontend, using the portable role-aware Workbench implementation and consuming the Platform projection.
- `apps/docs` — the separate supporting documentation site; it is not one of the three customer product apps.

Spine is living memory: an organization profile plus append-only connector events. Each connector proposal, authorization, or readback receives a new revision. Workbench reads the resulting projection rather than maintaining a second organization database.

### Non-negotiable boundaries

- AI never writes directly to canonical Spine truth.
- Consequential actions require `Proposal (planHash) → Human Approval → Executing → Verifying Readback → Reconciled → Fortress Audit`.
- A connector proposal is not OAuth authorization, execution, health, or readback.
- Agents use only their registered subset of the 29 public MCP tools. They cannot self-approve, exceed maximum autonomy, or invoke unregistered operations.
- Development and production data remain separate. Never copy development sample records into production.
- Secrets belong in Replit Secrets or the deployment secret store, never in chat, source, URLs, or committed `.env` files.

## Prerequisites

- Authorized GitHub repository access for `Spineorg/spineworkspace-live-1`.
- A Clerk application and a JWT template named `spine-runtime` containing `runtime_profile`, `tenant_id`, `workspace_id`, and `profile_verified: true`.
- Production One Auth issuer, audience, and JWKS configuration.
- A development database for schema and projection verification.

## 1. Connect and run the repository

1. Open **Repositories** in Replit and connect GitHub.
2. Select `Spineorg/spineworkspace-live-1`, then **Use in chat**.
3. Ask Replit to run the repository and show a preview. Do not paste credentials into the prompt; use the secure secrets flow.
4. In the Project Editor, enable **Show hidden files** to see `.replit` and `.replitignore`.

The checked-in setup provides:

- `onBoot`: activates pnpm 9 and installs workspace dependencies.
- `run`: starts development applications through the workspace scripts.
- `build`: builds all applications, services, and runtime packages.
- `postBuild`: validates Replit configuration and the production bundle. It does not migrate or publish.

Verification:

```bash
node tools/replit-deploy-check.mjs
```

Expected: `state: configuration_validated`, one external port, and `deploymentComplete: false`.

## 2. Development destinations

| Destination | Port | Purpose |
|---|---:|---|
| Marketing | 3000 → 80 | Main Replit development preview entry; the only external preview port |
| Platform | 3001 | Development-only server, reached through `/__preview/platform/` |
| Workspace | 3002 | Development-only server, reached through `/__preview/workspace/` |

The Replit workflow runs the three frontends separately. Marketing proxies the two internal app paths through the single preview port, so Platform and Workspace do not need public port mappings. The production deployment command remains Platform on its existing port; do not change that command as part of development setup. Autoscale and Reserved VM support only one published external port. Do not add public `externalPort` entries for Platform, Workspace, or internal microservices in this project.

The portable Workspace resolves Platform API calls through `/__preview/platform` in this preview and through the separate Platform development server on port 3001 when opened directly. Set `VITE_PLATFORM_API_URL` explicitly for a separately hosted Workspace build.

## 3. Configure secrets

Use **Tools → Secrets** for development. Use **Publishing → Adjust settings → Production app secrets** for production values.

| Setting | Required when | Notes |
|---|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | Real sign-in | Browser publishable key, not a secret key |
| `DATABASE_URL` | Persistent organization memory | Replit injects environment-specific PostgreSQL values |
| `DEV_DATABASE_URL` | Optional MySQL development | Used outside Replit PostgreSQL |
| `ONE_AUTH_JWKS_URL` | Production authentication | Backend token verification |
| `ONE_AUTH_ISSUER` | Production authentication | Expected token issuer |
| `ONE_AUTH_AUDIENCE` | Production authentication | `spine-runtime` or the environment-specific equivalent |
| `APP_ID` / `APP_SECRET` | Backend JWT infrastructure | Keep values server-side |
| `PLATFORM_PROVISIONING_URL` | Real tenant provisioning | No provisioning claim without readback |
| `VITE_PLATFORM_API_URL` | Workbench deployment | Platform origin only, no credentials |
| `VITE_PLATFORM_APP_URL` / `VITE_WORKSPACE_APP_URL` | Marketing links outside development | Public app URLs, not credentials; configure only after the release host is confirmed |
| `SPINE_GATEWAY_URL` | MCP tool invocation | HTTPS Gateway endpoint for authorized provider operations |
| `GOVERNED_EXECUTION_PERSISTENCE` | Execution store selection | `auto`, `memory`, or `postgres`; production requires a durable store |
| `PLATFORM_EXECUTION_URL` | Execution service proxy | HTTPS Platform origin used by the standalone execution service |
| `BILLING_PROVIDER` | Billing route selection | Defaults to `razorpay`; no provider is active without credentials and plan mappings |
| `BILLING_PLAN_PRICE_MAP` | Hosted subscription checkout | Server-controlled internal plan key to provider plan ID mapping; never a public price |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay API | Server-side merchant credentials; use test mode for controlled verification |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhooks | Separate webhook HMAC secret; never the API key secret |
| `BILLING_PERSISTENCE` / `BILLING_PREVIEW` | Billing storage and local preview | Production/Replit deployment requires durable storage; preview bypass is disabled |
| `PLATFORM_BILLING_URL` | Standalone payment gateway | HTTPS Platform origin; the gateway stores no local payment state |
| `WORKBENCH_ORIGINS` | Cross-origin Workbench | Comma-separated exact origins, no wildcard in production |
| `ORGANIZATION_MEMORY_PREVIEW` | Local preview only | Set to `1`; ignored when `REPLIT_DEPLOYMENT=1` |
| `ORGANIZATION_MEMORY_PERSISTENCE` | Adapter selection | `auto`, `memory`, or `postgres` |
| `INFISICAL_PROJECT_ID` / `INFISICAL_TOKEN` | Infisical binding | Optional centralized secret resolution |
| `COMPOSIO_API_KEY` | Composio connectors | Optional managed integration provider |
| Model-provider keys | Live model routing | Optional; missing keys remain `not_configured` |

## 4. Create and seed the organization memory schema

The living-memory tables are:

- `organization_profiles`: tenant/workspace identity, organization, business model, role, objectives, and applications.
- `organization_memory_events`: monotonic revisions, connector state, evidence, correlation ID, plan hash, payload, and occurrence time. There is no update/delete path in the memory store.

### Replit PostgreSQL

Generate the Drizzle migration and inspect it before applying it:

```bash
pnpm --filter @spineworkspace/database generate:replit
node tools/replit-deploy-check.mjs
```

Apply the approved migration and idempotent development seed:

```bash
export DATABASE_URL='YOUR_REPLIT_DEVELOPMENT_DATABASE_URL'
pnpm --filter @spineworkspace/database migrate:replit
pnpm --filter @spineworkspace/database seed:replit
```

`migrate:replit` requires `RUN_DB_MIGRATE=1` internally through the package script. The seed requires `RUN_DB_SEED=1`. Do not run these against production without an approved migration plan and production-safe data.

The PostgreSQL connection follows Replit’s environment split: development SSL is disabled, production SSL rejects unauthorized certificates. `REPLIT_DEPLOYMENT=1` identifies the published environment; it is not used to infer a development preview principal.

### Existing MySQL runtime

The same organization profile and seed also exist in `packages/database/migrations/0003_living_memory.sql`. Apply through the existing approved migration command when using MySQL:

```bash
export DATABASE_URL='YOUR_MYSQL_DEVELOPMENT_URL'
pnpm --filter @spineworkspace/database build
pnpm --filter @spineworkspace/database migrate
```

## 5. Verify Workbench projection

Start the applications and inspect the projection:

```bash
curl -fsS "$PLATFORM_URL/api/organization-memory/projection"
```

Expected initial development values:

- Organization: `Example Technologies`
- Role: `CTO / Integration Architect`
- Revision: `4`
- Three seeded connectors, including one `HubSpot` proposal
- Business objectives for retention, utilization, and delivery milestones

Open Workspace at `/__preview/workspace/` in the Marketing preview and verify:

- Organization, tenant/workspace IDs, and objectives match the projection.
- Role-authorized domains match the existing role-to-domain registry.
- Integration Health shows `3 living connectors`.
- Source Coverage shows `4 memory events`.
- Connector proposals show `dispatched: false` and `readback: not_observed`.

Add a connector proposal through the API:

```bash
curl -X POST "$PLATFORM_URL/api/organization-memory/connectors" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $IW_SESSION" \
  -d '{"providerId":"zendesk","name":"Zendesk · Support","scope":"Workspace"}'
```

Expected result: HTTP 201, `state: approval_required`, a new SHA-256 plan hash, and revision `5`. Workbench immediately shows Zendesk as `proposed`, with no execution and no readback. Refresh and restart the app to confirm persistence for the selected database adapter.

## 5.5 Host ingestion and Twin Loop Flow

Host-authorized connectors feed `POST /api/ingestion/sync`: provider read → validated normalization with lineage → deduplicated Fabric append → Workbench projection. Repeated provider events return `state: deduplicated` without incrementing the revision or triggering another outbound write.

Workbench also exposes the four Twin interaction controls:

- **Store in Spine** captures user-authored context for governed review.
- **Ask your Twin** assembles authorized context and a next-action recommendation.
- **Assign your Twin** freezes an objective with an immutable plan hash.
- **Approve Twin's Action** invokes governed execution and independent readback before reconciliation.

There is no unrestricted Execute or Automate control. A proposal replay does not create a second receipt or another memory revision.

Verify the full loop:

```bash
curl -X POST "$PLATFORM_URL/api/ingestion/sync" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $IW_SESSION" \
  -d '{"bindingId":"conn_salesforce_revenue","accountId":"bor_account_0184"}'
```

Expected first result: `state: ingested`. Repeating the same request returns `state: deduplicated` and leaves the revision unchanged. Workbench displays the normalized record, the current revision, and the resulting OODA interaction state.

## 6. Production migration and publication

1. Run `pnpm build` and `pnpm test` successfully.
2. Review generated PostgreSQL migrations and production data explicitly.
3. Keep `[deployment.database] replitManagedMigrations=false`; schema changes require an approved migration plan.
4. Configure production secrets separately from development secrets.
5. Use production-safe organization data, never the development sample organization or connector events.
6. Publish the Platform, then verify `/health`, the projection, and Workbench against production evidence.
7. Do not mark the deployment complete until independent readback confirms the deployed projection and database state.

## 7. Replit Agent and Skills

- `replit.md` provides project architecture, setup, verification, and troubleshooting context.
- `.agents/skills/spine-workspace/SKILL.md` provides the repeatable living-memory workflow. Installed project Skills persist across Agent sessions and can be committed for team use.
- Use **+ → Use a skill** to attach the project Skill, or save it to the Workspace for governed reuse.
- Keep approval and evidence requirements in Agent prompts. Do not ask Agent to modify the production database directly.

## Troubleshooting

### Replit Git askpass fails

Use **Git → Connect to repository** and authorize the Git Provider App. Do not place a token in the remote URL. Pull or sync through the Git pane before restoring local work.

### Publish fails because multiple ports are exposed

Keep only `localPort = 3000` with `externalPort = 80` for the Marketing development preview. Platform and Workspace remain development-only destinations behind the same-origin proxy.

### `Replit migration journal not found`

Run `pnpm --filter @spineworkspace/database generate:replit`, review the generated migration, then rerun `node tools/replit-deploy-check.mjs`.

### PostgreSQL SSL errors

Keep the adapter’s environment-specific SSL behavior. Do not force `rejectUnauthorized: false` globally. Development uses no SSL; production requires certificate verification compatible with the managed database.

### Projection returns `authentication_required` or `configuration_required`

Configure Clerk and backend One Auth. `ORGANIZATION_MEMORY_PREVIEW=1` is only a local preview shortcut and is ignored in deployment mode.

### Workbench CORS is denied

Add the exact Workbench origin to `WORKBENCH_ORIGINS`. Do not use `*` or credentials in the URL.

### Revision resets after restart

Verify which `DATABASE_URL` the process reads and whether it points to the same environment and database. The in-memory adapter is for tests only and is not persistent.

## Official Replit references

- [Replit App Configuration](https://docs.replit.com/features/project-setup/configuration.md)
- [replit.md guidance](https://docs.replit.com/features/project-setup/replit-dot-md.md)
- [Ports](https://docs.replit.com/features/project-setup/ports.md)
- [Run your app in Replit](https://docs.replit.com/build/code/run-your-first-preview.md)
- [Development and production databases](https://docs.replit.com/features/data-and-storage/development-and-production.md)
- [Agent Skills](https://docs.replit.com/features/agent/skills.md)

## Remaining production proof

This setup verifies living-memory projection behavior, not the first live customer journey. Tenant-owned connector activation and a real provider write followed by independent readback still require production credentials and evidence.


## Customer Zero fixture boundary

`CUSTOMER_ZERO_PREVIEW=1` enables the synthetic Customer Zero activation API only for local demonstration and verification. It is ignored when `REPLIT_DEPLOYMENT=1`, and the `/api/customer-zero/*` routes then return `customer_zero_preview_not_enabled`. Do not enable these fixtures as a substitute for production tenant provisioning, provider OAuth, object-storage verification, billing collection, or independent provider readback.

The reusable Base Schema is source-controlled and contains no credentials. Customer Zero organization profile/events remain in the isolated in-memory preview and explicit fixture activation path; shared persistent migrations and the Replit seed command do not install these synthetic memory events. Production activation must use the standard authenticated onboarding and evidence flow.
