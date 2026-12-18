# Traceable Worker deploys

`CLOUDFLARE_ACCOUNT_ID` must match the Cloudflare estate snapshot referenced by `infra/deploy/workers.json`. A token must also be authorized for that account. Both deploy and rollback refuse a different account before contacting Cloudflare.

`tools/deploy-worker.mjs` redeploys one live Cloudflare Worker from a pushed commit of this repository. It uses the Worker's live name, records the version it replaces, and tags the new version with its commit. It reads the deployment back, probes health when a probe is declared, and rolls back on its own when either check fails. It is the only Cloudflare Worker deploy path, so the `cloudflare` target of `infra/hooks/deploy.sh` delegates to it.

The decisions behind it are in [ADR-2026-12-18-04](canonical/adr/ADR-2026-12-18-04-traceable-in-place-worker-deploys.md):

- `in-place-worker-names`: Workers keep their live names, custom domains and Durable Object data.
- `traceable-worker-deploys`: deploys run locally, and every version records its commit.

## Before you deploy

1. Check out `main` at a commit that is already pushed to the release-authority repository, with a clean working tree.
   - The expected repository comes from `config/infrastructure/estate.json` → `releaseAuthority`.
   - Release branches are listed in `infra/deploy/workers.json`.
2. Install the Worker package's dependencies, so wrangler can bundle it. For example: `npx --yes pnpm@9.15.9 install --filter <package>...`.
   - The tool runs the nearest `node_modules/.bin/wrangler`.
   - Without one, it runs `npx wrangler@<version>`, using the version pinned in `infra/deploy/workers.json` (4.76.0).
3. Export `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in your shell, for example from Infisical `iw-providers`. Never echo them. The tool redacts secret-looking environment values from everything it prints and records.

| Token permission | Needed for |
|---|---|
| Account › Workers Scripts › Edit | `wrangler versions upload` and `versions deploy`; also covers the reads below |
| Account › Workers Scripts › Read | A read-only `--dry-run`: deployments, versions, scripts, schedules, custom domains |
| Zone › Workers Routes › Read (all zones) | Zone routes that could belong to this Worker |
| Zone › Zone › Read (all zones) | Listing the account's zones |

## Commands

```bash
# Every check plus `wrangler deploy --dry-run`; changes nothing. Works without credentials (live checks skipped).
node tools/deploy-worker.mjs --config services/knowledge/wrangler.toml --env prod --dry-run

# Deploy, non-interactively (the normal local path).
node tools/deploy-worker.mjs --config services/knowledge/wrangler.toml --env prod --message "wave 2b" --yes

# A config whose production Worker is its top level, next to other env blocks.
node tools/deploy-worker.mjs --config services/folder-watcher/wrangler.toml --top-level --yes

# Roll back to the deployment before the current one, or to a version id.
node tools/deploy-worker.mjs rollback --worker spineworkspace-knowledge --previous --message "bad release" --yes
node tools/deploy-worker.mjs rollback --worker spineworkspace-knowledge --to <version-id> --yes

# Every Wrangler config in the repository, its Worker names and its hazards (local files only).
node tools/deploy-worker.mjs scan
```

- **Confirmation.** Without `--yes` the tool asks you to type the Worker name, and refuses when there is no terminal.
- **Output.** Progress goes to stderr; a JSON summary goes to stdout.
- **Exit codes:**
  - `0`: done.
  - `1`: refused, or failed with live traffic unchanged.
  - `2`: usage error.
  - `3`: failed and rolled back automatically.
  - `4`: failed, and the rollback failed too; manual action is needed.
- **Waves.** Run Workers one at a time, and stop at the first failure:

```bash
for config in services/telemetry/wrangler.toml services/store/wrangler.toml; do
  node tools/deploy-worker.mjs --config "$config" --env prod --message "wave 2a" --yes || break
done
```

## What it refuses

Nothing is uploaded unless every check passes. `--dry-run` shows them all at once.

| Check | Refuses when | Fix |
|---|---|---|
| `release-authority` | `origin` is not the repository named in `estate.json`. SSH and HTTPS URLs are normalised. | Deploy from a clone of the release authority. |
| `clean-tree` | Anything is modified or untracked, except records under `release/workers/`. | Commit and push, or stash. |
| `branch`, `head-on-remote` | HEAD is not on `origin/<branch>` after a fetch, or the branch is not a release branch. A detached HEAD needs `--branch`. | Push or merge first. A commit behind the tip is allowed, with a warning. |
| `environment` | The config has env blocks but neither `--env` nor `--top-level` was given; or `--env` names a block that does not exist. Wrangler would create a stray `<name>-<env>` Worker. | Choose the block explicitly. |
| `top-level-name-reused` | The top-level name equals a production env block's Worker name. A bare `wrangler deploy` would push top-level bindings to production. | Rename the top level, for example `<name>-dev`. |
| `misplaced-key` | `name`, `main`, `compatibility_date` or `compatibility_flags` sits after a table header, so TOML assigns it to that table. `services/capability/wrangler.toml` has this bug. | Move the keys above the first table header. |
| `duplicate-worker-name` | Two env blocks resolve to the same Worker (loader, mcp-gateway). | Keep one block. |
| `worker-exists` | The Worker has no live deployment. The tool redeploys in place; it never creates Workers. | Create new Workers through a separate decision. |
| `routing` | A declared route or custom domain is not attached to this Worker. | Fix the config, or pass `--allow-domain-change` (see below). |
| `bindings` | A live var or binding is missing from the config. `wrangler versions upload` drops undeclared vars and bindings; it keeps secrets. | Declare it, or pass `--allow-binding-drop`. |
| `durable-object-migrations` | The upload would apply Durable Object migrations. That happens when the live migration tag is behind the config, absent, or missing from the config (wrangler then replays every step). | Reconcile the migrations, or pass `--allow-migrations` after review. |
| `wrangler-dry-run` | `wrangler deploy --dry-run --outdir <tmp>` fails, or wrangler resolves a different Worker name than the tool. | Fix the build or the config. |

Warnings do not refuse, but appear in the plan and the record:
- Custom domains attached to the Worker but not declared in the config.
- Cron triggers that differ from the config.
- A gradual rollout in progress.
- A commit behind the branch tip.

## What a deploy does

1. Writes the release record with the deployment being replaced: version ids and percentages.
2. Runs `wrangler versions upload --tag <first 12 characters of the commit> --message "<owner>/<repo>@<branch> <full commit>: <operator message>"`.
   - The message defaults to the commit subject.
   - Cloudflare truncates messages at 1000 bytes; the tool trims the operator's text first.
3. Runs `wrangler versions deploy <version>@100% --yes`, with the same message on the deployment.
4. Reads the deployment back from the API. It must show the new version at 100%.
5. Runs the health probe, if `infra/deploy/workers.json` declares one for this Worker.
6. If step 4 or 5 fails, restores the recorded deployment, including any split, and prints an `AUTOMATIC ROLLBACK` banner.
   - It reads the restored deployment back too.
   - The record keeps the whole sequence.

### Routes and custom domains

The versions flow never applies routes, custom domains or cron triggers, so this tool cannot move a hostname. The `routing` check exists because a later plain `wrangler deploy` or `wrangler triggers deploy` of the same config would apply them. Run from a script or CI, with no terminal, wrangler moves custom domains from other Workers and overwrites DNS records without asking. It also detaches custom domains that the config does not declare.

`--allow-domain-change` only lets the code deploy proceed while the config and the live attachments differ. Applying a routing change is a separate step, after a founder decision. Run `wrangler triggers deploy --config <file> --env <env>` from an interactive terminal, so that wrangler asks before it moves anything. Wrangler 4.76 marks that command experimental.

### Health probes

Declare a probe under the live Worker name in `infra/deploy/workers.json`:

```json
"workers": {
  "spineworkspace-knowledge": {
    "healthProbe": { "url": "https://knowledge-management.spineworkspace.com/health", "expectStatus": 200 }
  }
}
```

- `expectBodyIncludes`, `attempts`, `intervalMs` and `timeoutMs` are optional; the defaults are in the file's `health` block.
- URLs must be https, without credentials.
- Redirects are not followed.
- The response body is searched, never printed or recorded.
- A probe that points at the wrong place rolls back a good deploy. Declare only endpoints that you have seen answer.
- No probe is declared yet. Until one is, a deploy is verified by read-back only.

## Release records

Each run writes `release/workers/<worker>/<UTC time>-deploy-<commit>.json` (or `-rollback.json`); see [release/workers/README.md](../release/workers/README.md).

- These records are the only files the dirty-tree check ignores, so a wave can run back to back.
- Commit the records of a wave afterwards, through a pull request.

## Rollback

- `--previous` restores the deployment immediately before the current one, including a split. After a rollback, running it again goes forward again.
- `--to <version-id>` checks that the version exists, then deploys it at 100%.
- Cloudflare keeps versions for 30 days, so older ones cannot be restored.
- Rolling back does not roll back D1, KV, queues or Durable Object data.
- Cloudflare refuses to restore a version whose secrets have changed since it was deployed, and the tool reports that refusal. Use an interactive `wrangler rollback` only if restoring old secret values is really intended.

## Secrets

- The tool never reads, prints or records secret values. Error output and `--verbose` output are redacted.
- `wrangler versions upload` keeps every existing Worker secret, so redeploying in place keeps secrets.
- Loading Worker secrets from Infisical is a follow-up and is not implemented. It matters only for recreated or renamed Workers. The provenance inventory of 18 December found 6 live secret names that are missing from `iw-providers`.

## Plan limits

The account is on **Workers Paid**. The founder stated this on 18 December 2026; it could not be read through the API. The paid limits that matter for these deploys:

- **CPU time:** 30 seconds per request by default, configurable up to 5 minutes with `[limits] cpu_ms`. Workers Free allows 10 ms.
- **Cron Triggers:** 5 minutes, or 15 minutes for intervals of an hour or more.
- **Subrequests and vars:** 10,000 subrequests per request and 128 vars per Worker.
- **Workers:** 500 per account; the account has 72.
- **Bundle size:** 64 MiB uncompressed. The dry run prints the total upload size.

## Calling it from a workflow later

Deploys run locally for now; no workflow calls the tool. A manually triggered workflow could later run it as one step. It would need:

- `actions/checkout` with `fetch-depth: 0`, so the branch-containment check has history;
- the two Cloudflare secrets;
- `--yes`.

Under GitHub Actions the tool also checks that `GITHUB_REPOSITORY` is the release authority and `GITHUB_SHA` is HEAD, and it records the run id in the release record. The records under `release/` are what such a workflow would upload as an artifact.
