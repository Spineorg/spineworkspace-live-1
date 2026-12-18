# ADR-2026-12-18-04: Traceable Worker redeploys, in place and run locally

**Status:** Accepted. Implementation in progress: the deploy tool exists in source, and no Worker has been redeployed with it. No deployment, upload, host move, workflow change or publication is performed by this record.
**Date:** 2026-12-18
**Decider:** Founder direction (18 December 2026):
1. Redeploy every Worker in place under its current live name.
2. Run deploys locally, from a traceable tool, on commits already pushed to the home repository; not from GitHub Actions.
3. Amend the release-authority decision accordingly.
4. The account is on Workers Paid.

**Supersedes:** the GitHub Actions-only release rule in decision 6 of [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) and its register entry `github-release-authority`. Cloudflare Worker deploys run locally.
**Keeps:**
- `Spineorg/spineworkspace-live-1` as the only source authority;
- Bitbucket Pipelines and CircleCI never gate, approve or publish;
- the Cloudflare-first runtime;
- Node 22 and `pnpm@9.15.9` named in evidence;
- the evidence vocabulary: declared, observed, executed, read back and reconciled are separate states.

## Context

The deployment provenance inventory of 18 December 2026 covered the account's 72 Workers.

- **Nothing deployed traces to the home repository.**
  - No Worker version carries a commit of `Spineorg/spineworkspace-live-1`.
  - No Worker builds from Git.
  - Only 8 Workers carry any commit annotation. For most of those, the current version is a later untagged manual deploy.
- **The predecessor's release scripts broke when the organisation moved,** because they hard-coded their repository name.
- **The home repository has no working deploy path.**
  - `deploy-runtime.yml` has never run.
  - `infra/hooks/deploy.sh` would run a bare `wrangler deploy` at the repository root.
- **The target configurations disagree with the live estate.**
  - `infra/cloudflare/wrangler.toml` declares new `spine-platform*` Workers. Their stores do not exist, and their zone routes collide with live custom domains.
  - Twelve service configurations reuse a production Worker name at the top level.
  - `services/capability/wrangler.toml` scopes its `name` and `main` to `[observability.traces]`.
  - Durable Object data survives only while the owning Worker keeps its name and class names.

Wrangler 4.76.0 sets traps of its own:
- Run with no terminal, `wrangler deploy` and `wrangler triggers deploy` move custom domains from other Workers and overwrite DNS records without asking, and replace the Worker's whole set of custom domains.
- `wrangler versions upload` drops vars that the configuration does not declare.
- An unknown `--env` on a configuration without env blocks creates a new `<name>-<env>` Worker.

## Decision

1. **Workers are redeployed in place under their live names** (`in-place-worker-names`).
   - Every live Worker is redeployed from this repository under its current name: `spineworkspace-*` and the other live names.
   - The `spine-*` names of the target configurations are not used.
   - Custom domains, Durable Object data, bindings and secrets stay with the Worker, and rollback is the previous version.
   - The new Platform ships as a new version of `spineworkspace-platform`, which already serves `platform.spineworkspace.com`.
   - Adopting a new Worker name or moving a hostname requires its own decision.

2. **Worker deploys run locally, and every version records its commit** (`traceable-worker-deploys`, superseding `github-release-authority`).
   - **Source authority.** The pushed commit on `Spineorg/spineworkspace-live-1` remains the source authority.
   - **Where deploys run.** Run `tools/deploy-worker.mjs` from a local checkout. Non-interactive local execution is supported.
   - **What every version records.** Each version is tagged with the first 12 characters of its commit. Its message names the repository, branch and full commit.
   - **Release records.** Each run writes a record under `release/workers/` before anything changes.
   - **Refusals.** The tool refuses:
     - a dirty working tree;
     - a commit that is not on the remote branch it claims;
     - a branch that is not a release branch;
     - an `origin` that is not the release-authority repository. The expected repository is read from `config/infrastructure/estate.json` → `releaseAuthority`, never from code.
   - **Read-back and rollback.** It reads every deployment back. When the read-back or a declared health probe fails, it restores the recorded deployment automatically.

3. **The deploy path changes no unversioned state silently.**
   - The tool uploads with `wrangler versions upload` and deploys with `wrangler versions deploy`, so it never applies routes, custom domains or cron triggers.
   - It refuses, unless explicitly overridden, any of the following:
     - a configuration whose declared routes or custom domains differ from the live attachments;
     - live bindings that the upload would drop;
     - Durable Object migrations the upload would apply;
     - a Worker that does not exist yet.

4. **The plan is Workers Paid.** The founder stated this on 18 December 2026; it was not readable through the API. CPU, subrequest and cron limits in operator guidance assume the paid plan.

## Consequences

**Positive**

- Each live version names the commit it came from, and each change has a record with the version it replaced.
- The organisation move cannot break the deploy path again: the repository identity lives in configuration.
- Founder Ops can redeploy wave by wave without CI credentials in GitHub.

**Costs and limits**

- Local deploys depend on the operator's machine having the Worker's dependencies and a scoped Cloudflare token. The token does not live in GitHub.
- Twelve configurations, `services/capability` and the duplicate env blocks of loader and mcp-gateway must be fixed before those Workers can be redeployed.
- Seven live Workers have configuration only in the predecessor and need target configurations first: gateway, marketing, platform, mcp-connector, mcp-pool, spine and tenants.
- Routing changes stay manual and deliberate.
- No health probe is declared yet. Until one is, a deploy is verified by deployment read-back only.
- Loading Worker secrets from Infisical is not implemented. In-place redeploys keep existing secrets; recreated Workers would need it.

## Non-goals

This record does not:
- deploy, upload or roll back any Worker;
- add or change any GitHub workflow;
- move any hostname;
- copy any secret;
- create any Cloudflare token.

## Implementation evidence

- `tools/deploy-worker.mjs` and `tools/worker-deploy/`
- `infra/deploy/workers.json`
- `tests/deploy-worker.test.mjs`
- `docs/WORKER_DEPLOYS.md` and `release/workers/README.md`
- `infra/hooks/deploy.sh` (the `cloudflare` target delegates to the tool)

## Pending evidence

- A first Worker redeployed with the tool, read back with its commit tag, and its release record committed.
- A Cloudflare API token with the documented scopes, available to the operator.
- Wave 0 configuration fixes, and target configurations for the seven predecessor-only Workers.
- Health probes declared for Workers with public endpoints.
