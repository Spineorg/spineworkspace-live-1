# GitHub runner audit — 2026-12-12

## Scope and verified baseline

Read-only audit through the connected GitHub app. Repository: `SpineInnovTech/spineworkspace-live-1`, private repository ID `1490594429`. No workflow was launched or rerun. No settings, credentials, provider resources, or repository files were changed during the audit.

The current main branch resolves to `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`, the merge of [PR #4](https://github.com/SpineInnovTech/spineworkspace-live-1/pull/4). Branches `ci/actions-workflows` and `ci/lockfile-maintenance-test` also resolve to that exact SHA; neither contains a published follow-up change relative to main.

Verified branch API reads:

- `GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/branches/main`
- `GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/branches/ci/actions-workflows`
- `GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/branches/ci/lockfile-maintenance-test`

## Results

| Result | Branch | Run ID and URL | SHA | Jobs |
| --- | --- | --- | --- | --- |
| Failed at startup | main | [49021653831](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021653831) | `b653eb64b51dff1c0d51c1d2ffafe9102bc87573` | 0 |
| Failed at startup | ci/actions-workflows | [49021827152](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021827152) | `b653eb64b51dff1c0d51c1d2ffafe9102bc87573` | 0 |
| Failed at startup | ci/lockfile-maintenance-test | [49021838775](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49021838775) | `b653eb64b51dff1c0d51c1d2ffafe9102bc87573` | 0 |

All three runs have `status: completed`, `conclusion: startup_failure`, `event: push`, `path: BuildFailed`, and workflow ID `448798233`. That synthetic workflow has `state: deleted`. Main's run has no artifacts, and the main commit has no check runs. There is no runner job ID, executed Docker command, migration result, readiness result, or cleanup result to report. This is not a Docker smoke pass.

Exact evidence endpoints:

```text
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs?head_sha=b653eb64b51dff1c0d51c1d2ffafe9102bc87573&per_page=100
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49021653831
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49021653831/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49021827152/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49021838775/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49021653831/artifacts
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/commits/b653eb64b51dff1c0d51c1d2ffafe9102bc87573/check-runs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/commits/b653eb64b51dff1c0d51c1d2ffafe9102bc87573/check-suites
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/workflows/448798233
```

The commit check-suite collection confirms GitHub Actions suites `132526504821`, `132526967023`, and `132526999854` each report `completed`, `startup_failure`, and `latest_check_runs_count: 0`; it supplies no diagnostic reason. The run logs endpoint (`GET .../actions/runs/49021653831/logs`) returns 404. The connector rejects `GET .../check-suites/132526504821/check-runs` as an unsupported endpoint. The underlying startup reason is therefore **blocked/unverified** through this app. Do not attribute it to billing, YAML, permissions, or runner capacity without further evidence. No settings or authentication endpoint was queried.

## Existing workflows and commands

The committed `.github/workflows` directory contains exactly three workflows:

- [ci.yml](https://github.com/SpineInnovTech/spineworkspace-live-1/blob/b653eb64b51dff1c0d51c1d2ffafe9102bc87573/.github/workflows/ci.yml): active workflow ID `448798194`, `Verify SpineWorkspace`, `ubuntu-latest`, Node 22, `contents: read`. Runs package installation, audit, contract tests, build, root tests, release/SBOM generation, `node tools/deploy.mjs --check`, and artifact upload. **No Docker build/Compose/migration/readiness/cleanup command exists.** No `workflow_dispatch` trigger is defined.
- [deploy-runtime.yml](https://github.com/SpineInnovTech/spineworkspace-live-1/blob/b653eb64b51dff1c0d51c1d2ffafe9102bc87573/.github/workflows/deploy-runtime.yml): can execute deployments, so it is excluded even though a dry-run input exists.
- [publish-packages.yml](https://github.com/SpineInnovTech/spineworkspace-live-1/blob/b653eb64b51dff1c0d51c1d2ffafe9102bc87573/.github/workflows/publish-packages.yml): has package-write permission and can publish, so it is excluded even though a dry-run input exists.

Exact directory/workflow endpoints:

```text
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/contents/.github/workflows?ref=b653eb64b51dff1c0d51c1d2ffafe9102bc87573
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/workflows/ci.yml
```

The GitHub app exposes `rerun_failed_workflow_run_jobs` and `rerun_workflow_job`, but no workflow-dispatch tool. There are no jobs to rerun in the exact-SHA failures, and rerunning the existing CI would not supply Docker proof.

## Missing follow-up material

The exact main tree (`414c0a1302983374b7c6a2d40832eb7a4d55e8ff`) contains no Docker smoke script, `tests/ci-contracts.test.mjs`, `.env.ci.example`, or pending CI patch artifact. This differs from some PR #4 prose. Read via:

```text
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/git/trees/414c0a1302983374b7c6a2d40832eb7a4d55e8ff?recursive=1
```

PR #4 records a prior workflow-publication permission limitation. That historical statement is not a reason to broaden credentials. No open lockfile issue was returned by a repository-scoped `lockfile` search; the named lockfile follow-up branch exists but is unchanged from main.

## Exact next owner step

Review the newly prepared non-production smoke support files and owner-applied workflow patch. Using existing authorized repository access, publish the workflow change on the review branch; do not change token scopes or repository settings for this task. Run only the dedicated non-publishing/non-deploying Docker smoke workflow for the reviewed exact SHA on GitHub Actions. Inspect the linked main failure's startup annotation if the workflow again fails before jobs begin. Return the resulting run URL and evidence artifact, or the exact startup error. Capture repository/SHA, commands, real Docker migration/readiness output, and verified cleanup; container-free checks do not close the first milestone.
