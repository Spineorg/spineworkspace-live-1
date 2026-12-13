> Historical record — superseded by the authorized Bitbucket-only CI lane. Do not apply the GitHub workflow patches or run the historical owner commands below. Use [the private mirror and Bitbucket activation runbook](BITBUCKET_PRIVATE_MIRROR.md). GitHub remains the source record until verified Bitbucket primary cutover; an owner must retire historical Actions triggers before accepting the sole Bitbucket lane. Historical observations are retained for audit.

# First Docker smoke: isolated GitHub Actions environment

This applies only to `SpineInnovTech/spineworkspace-live-1` (repository ID `1490594429`). The inspected baseline is `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`, the merge of PR #4. GitHub Actions is the only authorized Linux runner lane for this environment. The source/deployment split and consolidated architecture remain unchanged.

## Current evidence

- **Verified:** a fresh authorized clone and the connected GitHub app agree on main's SHA. Open PRs #1 and #2 are older consolidation/auth branches; they are not the missing CI or lockfile follow-ups and were left alone.
- **Failed:** the main push run [49021653831](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021653831) reports `startup_failure`, with zero jobs and zero artifacts. The connected app gives no underlying startup explanation; billing, permissions, and YAML are not established causes.
- **Blocked:** `ci.yml` contains no Docker job. `deploy-runtime.yml` and `publish-packages.yml` can deploy/publish and must not be used for this smoke, including their dry-run options.
- **Verified:** `ci/actions-workflows` and `ci/lockfile-maintenance-test` both still point to the baseline. Runs [49021827152](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021827152) and [49021838775](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021838775) also failed before jobs started. No dedicated lockfile-maintenance PR was found.
- **Failed:** baseline Node 22 / pnpm 9.15.9 frozen install reports `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`. The follow-up refreshes the lockfile and repairs invalid package declarations found during resolution; validation results are recorded separately.
- **Blocked:** the prior workflow-publication permission limitation is recorded in PR #4. This follow-up does not broaden credentials, change settings, or try to publish workflow files with that connection.

No real container smoke result, migration execution, container readiness proof or cleanup result has been obtained yet. The follow-up's source tests are explicitly insufficient to claim those results.

The subsequent [Platform execution follow-up](../evidence/2026-12-12/platform-execution-followup.md) records the clean build, wider regression failures and activation checklist. A future Docker pass does not clear those separate source gates.

## Review and owner action

The review branch contains the Docker support files and `docs/ci/docker-smoke-workflow.patch`. The patch adds `.github/workflows/docker-smoke.yml` and changes two commands in the existing verification workflow to enforce the frozen lockfile and the previously documented moderate-or-higher audit gate. The remaining low-severity advisory stays visible in audit evidence. Neither deploy/publish workflow changes. The workflow uses read-only repository permission, no repository secrets, same-repository PRs, Node 22, a disposable `ubuntu-24.04` GitHub runner, an exact head SHA checkout, bounded execution, and evidence upload on success or failure. Dependency installation/builds occur inside its Docker image. It does not publish images or deploy an application.

An owner with existing authorized workflow write access should review and apply the patch to this same review branch. Do not broaden the agent's token or provide a token in chat. From an authorized checkout of this repository:

```sh
git fetch origin ci/actions-smoke-review-20261212
git switch --track origin/ci/actions-smoke-review-20261212
git apply --check docs/ci/docker-smoke-workflow.patch
git apply docs/ci/docker-smoke-workflow.patch
git add .github/workflows/ci.yml .github/workflows/docker-smoke.yml
git diff --cached -- .github/workflows/ci.yml .github/workflows/docker-smoke.yml
git commit -m "Add isolated non-production Docker smoke workflow"
git push origin HEAD:ci/actions-smoke-review-20261212
```

If the branch is already checked out, switch to it rather than creating another tracking branch. Keep the PR unmerged until review and actual runner proof. Pushing the owner-reviewed workflow commit updates the PR and triggers only verification workflows. Inspect the `Non-production Docker smoke` check on that new head SHA. Manual dispatch is available after GitHub makes the workflow discoverable; no merge is needed merely to trigger the PR check.

The owner should inspect the startup annotation on run `49021653831`. If the new run also has `startup_failure` and zero jobs, capture its exact diagnostic and stop. Do not buy runner time, alter billing/settings, broaden credentials, switch providers, or reuse old resources as a workaround. Runner availability must be resolved within existing authorization.

## Execution and acceptance

The workflow verifies the repository and SHA, runs the harness tests, then executes:

```sh
RUN_DOCKER_SMOKE=1 node tests/docker-runtime-smoke.mjs
```

The harness uses the dedicated CI Compose file, generated ephemeral database credentials, an internal runtime network, no published host port, and the authoritative `packages/database` migration entrypoint. It must capture:

1. GitHub run URL/ID, exact checked-out SHA, image identities, Docker/Compose versions and command exit codes.
2. Successful MySQL startup and real migration execution, plus independent SQL table/Customer Zero seed assertions.
3. Platform process liveness and expected HTTP 503 configuration readiness with missing identity. A database query is separate from the API's configuration-only readiness observation. This smoke does not prove signed identity or live provider readiness.
4. Failure evidence when a stage fails, and cleanup commands plus zero remaining project containers, volumes and networks. A cleanup failure fails the smoke.

The workflow uploads `test-results/docker-smoke/` as `docker-smoke-<run-id>-<attempt>`. Read the evidence rather than relying only on a green job. A process killed beyond its cleanup grace period is not verified cleanup; inspect that run before retrying. No existing environment files, old accounts/resources, deployment hooks, live OAuth, billing, DNS or Terraform are inputs.

After the first real Docker proof, continue with the explicitly unverified [identity, OAuth, Fabric binary readback, cross-host reconciliation and domain registry gates](../evidence/2026-12-12/isolated-runtime-gates.md). Netlify remains a future separately authorized isolated frontend-preview lane; no project or preview has been created here.
