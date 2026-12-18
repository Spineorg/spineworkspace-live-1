# Observed Cloudflare estate

The JSON files in this directory record what the Cloudflare account `3b815e3cd31a7ce892c2c65ea8873387` contained when it was read through the Cloudflare REST API. They are **observed** evidence with a date (`observedAt`), not declarations. They do not show that a Worker is healthy, reachable, built from a particular commit or reconciled with the repository. The intended estate remains declared in [`../estate.json`](../estate.json), [`../atlas-stage-bindings.json`](../atlas-stage-bindings.json) and [`../../runtime-ownership.json`](../../runtime-ownership.json). Those files are not changed by this snapshot.

`tools/cloudflare-snapshot.mjs` generates every file. It issues only `GET` requests.

## Files

| File | Contents | Records at the observation below |
| --- | --- | --- |
| `workers.json` | Every Worker script: name, created and last-modified time, latest deployment (time, source, trigger), compatibility date and flags, usage model, placement mode, handlers, tags, static-assets flag, bindings, cron triggers, tail consumers | 72 Workers, 552 bindings (274 vars and secrets recorded by name only) |
| `routing.json` | Workers custom domains (hostname → service, environment, zone) and, for every zone, zone Worker routes (pattern → script) | 48 custom domains, 3 zones, 0 zone Worker routes |
| `storage.json` | KV namespaces, D1 databases, R2 status and buckets, Queues with producers and consumers, Hyperdrive (name and id), Durable Object namespaces | 19 KV, 10 D1, R2 not enabled, 30 queues, 2 Hyperdrive, 22 Durable Object namespaces |
| `dns.json` | DNS records per zone: name, type, proxied, TTL; content and priority only for DNS-only records | 3 zones, 155 records (65 proxied) |
| `pages.json` | Pages projects: domains, production branch, creation time, latest deployment time and environment | 1 project |

Every file carries `version` (`spine-cloudflare-snapshot.v1`), `observedAt` (ISO 8601, UTC), `source` (`cloudflare-api`) and `accountId`. Keys are sorted and every array is in a canonical order, so a refresh only produces a diff where the account changed.

## Redaction rules

The repository is public. The rules below are enforced in code. The single `redact()` function in the tool is an allowlist: a field reaches a snapshot only if a rule copies it. `assertRedacted()` then refuses to write if anything prohibited remains. `tests/cloudflare-snapshot.test.mjs` proves each rule with sentinel values.

- **Secrets** (`secret_text`, `secret_key`, `secrets_store_secret`): binding name and type only. The API never returns secret values, and anything it might return beside the name is discarded.
- **Plain-text and JSON vars** (`plain_text`, `json`): binding name and type only. Values are never written.
- **Resource bindings**: type, name and target reference only. That means KV namespace id, D1 database id, R2 bucket and jurisdiction, queue name, service, environment and entrypoint, Durable Object class, script and namespace id, Hyperdrive id, Vectorize index, Analytics Engine dataset, and workflow name and class. Workers AI has no target resource, so the API's opaque `project` field is not written. Any binding type the tool does not know is written as type and name only.
- **Hyperdrive**: name and id only. The origin host, port, database, user and every credential are never written.
- **DNS**: name, type, proxied and TTL for every record. `content` (and MX priority) only for DNS-only records, because the content of a proxied A, AAAA or CNAME record would reveal the origin. DNS-only content is already public DNS data, such as SPF, DKIM public keys and domain-verification tokens. Email addresses inside it (for example DMARC `rua=mailto:`) become `[email-redacted]`.
- **workers.dev and preview URLs**: two things never reach this repository.
  - The account's workers.dev subdomain.
  - Whether any Worker answers on its workers.dev address or on preview URLs. A public list of reachable internal services would be a map for an attacker.

  The tool still reads that state, but writes it only to a private file named with `--private-out <path>`, and refuses any path inside the repository. It never prints it, and it never counts it as drift. Any `<label>.workers.dev` string is written as `[workers-subdomain].workers.dev`. The guard fails if the subdomain or an exposure flag appears in a repository document.
- **People and accounts**: deployment author emails, deployment messages, DNS comments and tags, zone owner, account name, Pages build settings, Pages environment variables and commit metadata are never read into the snapshot. Credentials embedded in URLs become `[redacted]`.
- Account, zone and resource ids are written. They already appear in this repository's wrangler files.

## Refresh

The tool reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment. It has no defaults and never prints the token. The token is held in Infisical project `iw-providers`. Inject it into the process environment from there, and never commit it, paste it into a file or put it on a command line. A token with read permission is enough. The tool needs read access to Workers scripts, routes and custom domains, KV, D1, R2, Queues, Hyperdrive, Pages, zones and DNS, and it stops with the failing endpoint if one is missing.

```sh
node tools/cloudflare-snapshot.mjs --check    # read the account, compare with these files, ignore observedAt
node tools/cloudflare-snapshot.mjs            # read the account and rewrite all five files with a new observedAt
node tools/cloudflare-snapshot.mjs --report   # offline: compare these files with the repository's declarations
node tools/cloudflare-snapshot.mjs --check --private-out <path outside the repository>   # also record exposure state privately
```

`--check` exits 0 when the account matches the committed files, 1 on drift, and 2 on a configuration or API failure. It prints only the names of changed resources, such as `changed workers.json worker spineworkspace-gateway`, and never their values. A changed var or secret value is therefore not drift. After the drift list, it prints the declared-versus-observed comparison below.

Workers.dev and preview-URL state is never part of that output or of the exit code. With `--private-out <path>`, either mode writes it to `<path>` with owner-only permissions. If a previous private file exists at that path, it also writes the names of Workers whose state changed since then.

To record a new observation:

1. Run the tool without flags.
2. Review `git diff config/infrastructure/cloudflare`.
3. Run `node --test tests/cloudflare-snapshot.test.mjs`.
4. Replace the dated section below with the output of `--report`.

Keep earlier observations in git history. Do not edit them to match a later state.

## Observed estate — 2026-12-18

`observedAt` is `2026-12-18T08:33:43.920Z`, and the reads finished at 08:34:13Z. This first snapshot was produced by passing the API responses through the tool's own `collectSnapshot`. The responses came from 306 read-only `GET` requests made with the agent session's Cloudflare API connector, because no API token was present in the local environment. The request list matched the tool's own plan exactly. Running `--check` with a token reproduces the files.

### Counts by type

| Resource | Count |
| --- | --- |
| Worker scripts | 72 (61 last deployed from wrangler, 11 from the API) |
| Bindings | 552: plain_text 223, service 121, secret_text 51, d1 39, queue 29, kv_namespace 28, durable_object_namespace 22, assets 13, vectorize 9, ai 9, hyperdrive 4, workflow 3, ratelimit 1 |
| Workers custom domains | 48 hostnames on 24 Workers (43 in `spineworkspace.com`, 5 in `spineinnovtech.com`, none in `spineworkspace.dev`), all environment `production` |
| Zone Worker routes | 0 in all three zones |
| Zones | 3 (`spineinnovtech.com`, `spineworkspace.com`, `spineworkspace.dev`) |
| DNS records | 155: `spineinnovtech.com` 40 (7 proxied), `spineworkspace.com` 109 (57 proxied), `spineworkspace.dev` 6 (1 proxied) |
| KV namespaces | 19 |
| D1 databases | 10 |
| R2 | not enabled on the account (API error 10042); no buckets |
| Queues | 30 (17 without a consumer, 16 without a producer) |
| Hyperdrive configurations | 2 |
| Durable Object namespaces | 22 (all SQLite-backed) |
| Pages projects | 1 (`spine-service-management`, no deployment; only its `pages.dev` domain) |
| Cron triggers | 1 Worker: `spineworkspace-pipeline` (`*/5 * * * *`) |
| Tail consumers, Smart Placement | none |

### Workers with a custom domain (24)

| Worker | Hostnames |
| --- | --- |
| `dns-dashboard` | `dns.spineworkspace.com` |
| `folder-watcher-prod` | `watcher.spineworkspace.com` |
| `spineinnovlabs-marketing` | `spineinnovlabs.spineworkspace.com`, `spineinnovtech.spineworkspace.com` |
| `spineinnovtech-marketing` | `spineinnovtech.com`, `www.spineinnovtech.com` |
| `spineinnovtech-marketing-dev` | `dev.spineinnovtech.com` |
| `spineinnovtech-marketing-test` | `test.spineinnovtech.com` |
| `spineinnovtech-ops-dashboard` | `ops.spineinnovtech.com` |
| `spineworkspace-account-success` | `cs.spineworkspace.com` |
| `spineworkspace-admin` | `admin.spineworkspace.com` |
| `spineworkspace-dev-mcp` | `dev-mcp.spineworkspace.com` |
| `spineworkspace-fabric` | `fabric.spineworkspace.com` |
| `spineworkspace-folder-watcher` | `watcher.dev.spineworkspace.com` |
| `spineworkspace-gateway` | `auth.spineworkspace.com`, `gateway.spineworkspace.com` |
| `spineworkspace-intelligence` | `intelligence.spineworkspace.com` |
| `spineworkspace-knowledge` | `knowledge-management.spineworkspace.com` |
| `spineworkspace-marketing` | `account-success.spineworkspace.com`, `businessops.spineworkspace.com`, `content.spineworkspace.com`, `finance.spineworkspace.com`, `founderops.spineworkspace.com`, `humanresources.spineworkspace.com`, `legal.spineworkspace.com`, `marketing.spineworkspace.com`, `ops.spineworkspace.com`, `personal.spineworkspace.com`, `productengineering.spineworkspace.com`, `revops.spineworkspace.com`, `sales.spineworkspace.com`, `service.spineworkspace.com`, `support.spineworkspace.com`, `technical-account-success.spineworkspace.com`, `www.spineworkspace.com` |
| `spineworkspace-marketing-test` | `marketing-site.test.spineworkspace.com` |
| `spineworkspace-mcp-connector` | `mcp.spineworkspace.com` |
| `spineworkspace-mcp-gateway` | `mcp-gateway.spineworkspace.com` |
| `spineworkspace-pipeline` | `pipeline.spineworkspace.com` |
| `spineworkspace-platform` | `platform.spineworkspace.com` |
| `spineworkspace-twin-orchestrator` | `twin.spineworkspace.com` |
| `spineworkspace-web` | `activation.spineworkspace.com`, `app.spineworkspace.com`, `business-intelligence.spineworkspace.com`, `connector.spineworkspace.com`, `marketplace.spineworkspace.com`, `onboarding.spineworkspace.com` |
| `spineworkspace-webhook-ingress` | `ingress.dev.spineworkspace.com` |

### Workers deployed since 2026-12-15 (9)

"Deployed" means the Worker's latest deployment was created on or after 2026-12-15T00:00:00Z, whatever triggered it.

| Worker | Latest deployment | Trigger |
| --- | --- | --- |
| `spineworkspace-agent-registry-dev` | 2026-12-18T00:06:02.977413Z | upload |
| `spineworkspace-agent-registry-test` | 2026-12-18T01:12:31.71362Z | upload |
| `spineworkspace-execution-dev` | 2026-12-18T01:12:51.832563Z | upload |
| `spineworkspace-marketplace-dev` | 2026-12-18T01:12:42.148985Z | upload |
| `spineworkspace-mcp-connector-dev` | 2026-12-18T01:12:48.8405Z | upload |
| `spineworkspace-mcp-pool-dev` | 2026-12-18T01:12:38.080084Z | upload |
| `spineworkspace-one-auth-dev` | 2026-12-18T01:12:45.212688Z | upload |
| `spineworkspace-payment-gateway-dev` | 2026-12-18T01:12:55.147301Z | upload |
| `spineworkspace-spine-fabric-dev` | 2026-12-18T01:12:58.90541Z | upload |

Three more Workers were modified after 2026-12-15 without a new deployment, which means a settings change rather than a new version:

| Worker | Last modified |
| --- | --- |
| `spineworkspace-marketplace-installation` | 2026-12-18T07:51:29.917105Z |
| `spineworkspace-one-access` | 2026-12-18T07:51:36.258996Z |
| `spineworkspace-workflow` | 2026-12-18T07:51:33.077241Z |

## Drift against the repository — 2026-12-18

Matching uses exact names. A wrangler config contributes its top-level `name` and every `[env.*]` name. An environment without its own name contributes the derived `<name>-<env>`, but no live Worker matched only through a derived name. The comparison uses the repository after the capability configuration fix described below. `node tools/cloudflare-snapshot.mjs --report` regenerates every list in this section.

### Live Workers with no wrangler config in this repository (31)

`dns-dashboard`, `spineinnovlabs-marketing`, `spineinnovtech-corporate-site`, `spineinnovtech-marketing`, `spineinnovtech-marketing-dev`, `spineinnovtech-marketing-test`, `spineinnovtech-ops-dashboard`, `spineworkspace-account-success`, `spineworkspace-admin`, `spineworkspace-core-engine`, `spineworkspace-execution-dev`, `spineworkspace-fabric`, `spineworkspace-gateway`, `spineworkspace-marketing`, `spineworkspace-marketing-test`, `spineworkspace-marketplace-dev`, `spineworkspace-mcp-connector`, `spineworkspace-mcp-connector-dev`, `spineworkspace-mcp-pool`, `spineworkspace-mcp-pool-dev`, `spineworkspace-one-auth-dev`, `spineworkspace-payment-gateway-dev`, `spineworkspace-platform`, `spineworkspace-platform-test`, `spineworkspace-provider-management-mcp-prod`, `spineworkspace-spine`, `spineworkspace-spine-fabric-dev`, `spineworkspace-tenants`, `spineworkspace-tenants-test`, `spineworkspace-web`, `spineworkspace-workbench`

`spineworkspace-capability-worker` now matches `services/capability/wrangler.toml`.
- On 2026-12-18 its `name` moved to the top level. Before that it followed the `[observability.traces]` header, and under TOML scoping it belonged to that table, so the file declared no top-level Worker name.
- `main`, `compatibility_date` and `compatibility_flags` still sit in that table. They need the same move before the config can deploy.

### Wrangler configs with no deployed Worker (6)

| Config | Worker names it can deploy |
| --- | --- |
| `apps/admin/wrangler.jsonc` | `spineworkspace-admin-local`, `spineworkspace-admin-ui`, `spineworkspace-admin-test` |
| `apps/agentic-home/wrangler.jsonc` | `spineworkspace-agentic-home-local`, `spineworkspace-agentic-home`, `spineworkspace-agentic-home-test` |
| `infra/cloudflare/wrangler.sandbox.toml` | `spine-sandbox`, `spine-sandbox-dev` |
| `infra/cloudflare/wrangler.toml` | `spine-platform`, `spine-platform-customer-zero`, `spine-platform-dev`, `spine-platform-external` |
| `packages/spineworkspace-mcp-tool-connector/wrangler.toml` | `spineworkspace-mcp-tool-connector` |
| `services/session-logs/wrangler.dev.toml` | `spineworkspace-session-logs-dev` |

The Pages config `apps/service-management/wrangler.jsonc` matches the live Pages project `spine-service-management`, which has no deployment.

### Hostnames in `config/runtime-ownership.json` against live custom domains

- **Live service differs from the declared `productionRuntime` (1):** `admin.spineworkspace.com` is declared `unmapped` and observed on `spineworkspace-admin`.
- **No live Worker custom domain (3):**
  - `spineworkspace.com` is declared `spineworkspace-marketing`. The apex has a DNS-only `A` record, so a Worker custom domain does not serve it. `www.spineworkspace.com` is on `spineworkspace-marketing`.
  - `admin-api.spineworkspace.com` and `console.spineworkspace.com` are both declared `unmapped` and have no DNS record.
- **Match (7):**
  - `app.spineworkspace.com`, `connector.spineworkspace.com` and `marketplace.spineworkspace.com` are served by `spineworkspace-web`.
  - `auth.spineworkspace.com` is served by `spineworkspace-gateway`.
  - `mcp.spineworkspace.com` is served by `spineworkspace-mcp-connector`.
  - `mcp-gateway.spineworkspace.com` is served by `spineworkspace-mcp-gateway`.
  - `platform.spineworkspace.com` is served by `spineworkspace-platform`.
- **Declared `retired` but still live (1):** `app.spineworkspace.com` is still a custom domain of `spineworkspace-web`.

## Declared estate against observed — 2026-12-18

Compared with `config/infrastructure/estate.json` (declared; 48 services, applications, supplementary apps and portable surfaces) and `config/infrastructure/atlas-stage-bindings.json`. Only exact name equality counts as a match. Similar names are listed as ambiguous candidates for a person to confirm, never as matches.

**Declared Worker services with no live Worker (1):**
- `services/gateway`: its declared config `infra/cloudflare/wrangler.toml` names only `spine-platform*`, and none of those exist. The gateway hostnames `auth.` and `gateway.spineworkspace.com` are served by `spineworkspace-gateway`, which has no wrangler config here.

`services/capability` is observed through its config's top-level name, after the fix above.

**Declared applications with no live Worker, Pages project or declared host served as declared (7):** `apps/docs`, `apps/workbench`, `apps/marketing-prototype`, `apps/product-prototype-backup`, `apps/admin`, `apps/agentic-home`, `packages/workbench-ui`.
- `apps/platform` and `apps/marketing` count as observed only through `runtime-ownership.json` hosts.
- `apps/service-management` counts as observed only because its Pages project exists. That project has no deployment.

**Live Workers that estate.json does not declare**, matched to `runtime-ownership.json` instead (5):

| Worker | Hostname declared in runtime-ownership.json |
| --- | --- |
| `spineworkspace-gateway` | `auth.spineworkspace.com` |
| `spineworkspace-marketing` | `spineworkspace.com` |
| `spineworkspace-mcp-connector` | `mcp.spineworkspace.com` |
| `spineworkspace-platform` | `platform.spineworkspace.com` |
| `spineworkspace-web` | `app.spineworkspace.com`, `connector.spineworkspace.com`, `marketplace.spineworkspace.com` |

**Live Workers that estate.json does not declare, with ambiguous name candidates (16).** These are not asserted as matches:

| Live Worker | Candidate estate path(s) |
| --- | --- |
| `spineworkspace-admin` | `apps/admin` (whose wrangler comment attributes this Worker to `services/admin`, which is not in this repository) |
| `spineworkspace-execution-dev` | `services/execution` |
| `spineworkspace-fabric` | `services/spine-fabric` |
| `spineworkspace-marketing-test` | `apps/marketing` |
| `spineworkspace-marketplace-dev` | `services/marketplace` |
| `spineworkspace-mcp-connector-dev` | `services/mcp-connector` |
| `spineworkspace-mcp-pool` | `services/mcp-pool` |
| `spineworkspace-mcp-pool-dev` | `services/mcp-pool` |
| `spineworkspace-one-auth-dev` | `services/one-auth` |
| `spineworkspace-payment-gateway-dev` | `services/payment-gateway` |
| `spineworkspace-platform-test` | `apps/platform`, `services/gateway` |
| `spineworkspace-provider-management-mcp-prod` | `services/provider-management-mcp` |
| `spineworkspace-spine-fabric-dev` | `services/spine-fabric` |
| `spineworkspace-tenants` | `services/tenants` |
| `spineworkspace-tenants-test` | `services/tenants` |
| `spineworkspace-workbench` | `apps/workbench`, `packages/workbench-ui` |

Seven services that estate.json declares as `adapter_required` (no Worker config yet) have live Workers with candidate names:
- `services/execution`, `services/marketplace`, `services/mcp-connector`, `services/mcp-pool`, `services/one-auth`, `services/payment-gateway` and `services/spine-fabric`.
- All seven of their `-dev` Workers were deployed on 2026-12-18.
- `spineworkspace-mcp-connector` serves `mcp.spineworkspace.com`.

The `migration_only` service `services/tenants` also has two live candidates.

**Live Workers not declared anywhere in the estate, with no name candidate (11):** `dns-dashboard`, `hub-controller-api`, `spineinnovlabs-marketing`, `spineinnovtech-corporate-site`, `spineinnovtech-marketing`, `spineinnovtech-marketing-dev`, `spineinnovtech-marketing-test`, `spineinnovtech-ops-dashboard`, `spineworkspace-account-success`, `spineworkspace-core-engine`, `spineworkspace-spine`.
- `hub-controller-api` does have a wrangler config, `packages/api/wrangler.toml`, but no estate entry refers to it.

**atlas-stage-bindings.json:**
- **Not observed:** the Worker name `spine-platform` (stage 02, `services/gateway`).
- **Observed with the declared ids and names:** every declared store. That is three D1 databases, three KV namespaces, seven queues and both Hyperdrive ids.
- **Observed:** the Pages project `spine-service-management`.

`config/environments/registry.json` declares runtime profiles, not binding names. It gave no binding names to cross-reference.

## What this snapshot does not cover

- Workers for Platforms dispatch namespaces.
- Workers versions other than the latest deployment.
- Secrets Store, Vectorize index definitions, Workflows instances, AI Gateway, Access, WAF and other rulesets.
- Email Routing and zone settings.
- R2 buckets outside the default jurisdiction.
- Reachability, health or source provenance of any Worker.
