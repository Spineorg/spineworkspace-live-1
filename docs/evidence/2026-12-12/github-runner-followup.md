# PR #6 GitHub runner follow-up

Read-only inspection of `SpineInnovTech/spineworkspace-live-1`, private repository ID `1490594429`, on 2026-12-12. No workflow file was published, no run was started/rerun, no merge occurred, and no login, settings, credential or provider-resource change was attempted.

## Exact source state

[PR #6](https://github.com/SpineInnovTech/spineworkspace-live-1/pull/6) remains open and draft. Head branch: `ci/actions-smoke-review-20261212`; head SHA: `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. Base `main` remains `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`.

The head still contains only the original active workflow files:

| File | Blob SHA |
| --- | --- |
| `.github/workflows/ci.yml` | `d3d22cd6bad6a09c0c50c82e484b80999448edb9` |
| `.github/workflows/deploy-runtime.yml` | `bd2c7f555942be878d48c159e691dedf6f387029` |
| `.github/workflows/publish-packages.yml` | `89d753eda1a2456c23a209dc08105292a42164a6` |

The Docker workflow remains an [owner-applied patch](https://github.com/SpineInnovTech/spineworkspace-live-1/blob/2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290/docs/ci/docker-smoke-workflow.patch), not an installed workflow.

## Latest exact-head Actions results

All runs below target `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`, return `status: completed`, `conclusion: startup_failure`, and synthetic workflow path `BuildFailed`. Each jobs query returned an empty array.

| Run | Event | Jobs | Check suite |
| --- | --- | --- | --- |
| [49028511057 — latest](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057) | pull_request | 0 | `132544827531` |
| [49028443715](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49028443715) | pull_request | 0 | `132544650495` |
| [49028410817](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49028410817) | push | 0 | `132544563354` |

Latest run `49028511057` was created at `2026-12-12T21:28:33Z`, attempt 1, and has zero artifacts. Its suite and the other two GitHub Actions suites report `latest_check_runs_count: 0`, `rerequestable: false`, and `runs_rerequestable: false`. No Docker command, migration, HTTP probe, or cleanup job executed. **Docker smoke remains blocked.**

The commit has one unrelated check run, `150806451662`, named `UX Pilot Design Review`, which reports success with no design issues. This is not GitHub Actions or Docker evidence.

## Startup diagnostic limitation

The connected GitHub app returns no error detail beyond `startup_failure`. Fetching the browser run URL through the connector returns the same REST metadata, not the rendered annotations. Fetching `.../check-suites/132544827531` is rejected by the connector as an unsupported endpoint (`INVALID_ARGUMENT`), not a repository authorization denial. The commit check-suite collection is supported but contains no startup annotation.

Cloud Runtime status confirms the selected environment is running with remote desktop enabled. The Cloud Desktop skill was read; its prescribed runtime/plugin files both exist. This child task has no available CUA/browser JavaScript control tool. The root agent performed the permitted fallback in this environment's Cloud Chrome, opening the exact latest run URL. It observed GitHub **Page not found (404)** with visible **Sign in / Sign up**, so this unauthenticated browser cannot read the private run's annotation. The root marked the page for handoff. No credentials were entered and no login or settings change was attempted. No alternative device or direct session extraction was used. The underlying startup cause remains **unverified**; do not attribute it to billing, permissions, workflow syntax or runner capacity without the actual annotation.

## Existing access and publication route

The connected GitHub app's `get_repo(repository_id: 1490594429)` reports `pull`, `push`, `triage`, `maintain`, and `admin` as true. This confirms repository-level access only; it does **not** report workflow-file write scope or establish that the connection can publish `.github/workflows/*`.

The accessible installation for `SpineInnovTech` is ID `99286987` with `repository_selection: all`. Installation metadata exposes no token scopes or workflow permission field and reports `viewer_can_administer: null`. No installation settings were opened or changed. Do not confuse the broad permissions embedded in the separate `github-actions` app's check-suite metadata with the permissions of this connected GitHub app.

The app exposes generic file/Git writes and failed-job rerun tools but no workflow-dispatch tool or workflow-permission introspection. Given the documented prior workflow-publication restriction and absence of confirming scope information, no workflow write was proposed or attempted. No zero-job run was rerun.

## Exact owner next action

1. Open [latest run 49028511057](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057) in an already authorized GitHub session and capture the full startup annotation. This read does not require changing settings or buying services.
2. Using existing authorized workflow-write access, review/apply the patch on `ci/actions-smoke-review-20261212` following [the committed runbook](https://github.com/SpineInnovTech/spineworkspace-live-1/blob/2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290/docs/ci/GITHUB_DOCKER_SMOKE.md). Keep PR #6 unmerged. Do not broaden the agent's token or send tokens in chat.
3. The owner-reviewed push should create the dedicated `Non-production Docker smoke` PR check on its new exact head SHA. Capture that run URL, job ID, and `docker-smoke-<run-id>-<attempt>` artifact. Inspect migration, liveness/expected identity-readiness refusal, and cleanup evidence before calling it a pass. Do not launch deploy/publish workflows.
4. If startup still fails with zero jobs, stop and return the precise annotation. Source checks cannot substitute for the missing Docker result. Resolve any newly identified account/runner constraint only within a separately authorized boundary.

Commands from the runbook are for the owner in an already authorized checkout, not commands executed by this audit:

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

If the local branch already exists, switch to it rather than recreating a tracking branch. Check current remote head before applying if source follow-up commits have advanced PR #6.

## Exact read evidence

```text
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/pulls/6
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs?head_sha=2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290&per_page=100
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49028443715/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49028410817/jobs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057/artifacts
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/commits/2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290/check-runs
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/commits/2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290/check-suites
GET https://api.github.com/repos/SpineInnovTech/spineworkspace-live-1/contents/.github/workflows?ref=2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290
```
