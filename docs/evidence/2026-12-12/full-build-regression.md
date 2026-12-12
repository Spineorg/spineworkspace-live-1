# Clean workspace verification — 2026-12-12 UTC

Repository: **SpineInnovTech/spineworkspace-live-1**, ID **1490594429**. Baseline: PR #6 head `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. This work used the new Cloud Linux environment only, authorized Git access, synthetic/source fixtures, and package registries. No provider credentials, deployments, workflow publication, settings, DNS, live OAuth, billing, or Terraform changes.

## Outcome

- **Verified:** actual root build from a new, clean worktree on Node **22.24.0**, pnpm **9.15.9**, final source **`9d8c52f6ebfb1efd2539be336dbe54045f0b9812`**, exit **0**.
- **Failed/blocked:** actual root regression exits **1** at the binding compiler test because the external catalog source `/spine-marketplace/lib/catalog-consumer.mjs` is absent. No unauthorized catalog checkout was attempted and no assertion was skipped.
- **Verified independently:** all remaining commands after that failure completed. Across the root chain and its independently run remainder: **538 passed, 1 failed**. This is not a fully green root test run.
- **Verified:** refreshed release manifests/index pass `--check`; all **58** SBOM component manifest checksums match; `RUN_DEPLOY=0` static deployment check reports `dry_run`; moderate dependency audit exits **0**, with one low advisory.
- **Unverified here:** real Docker execution, MySQL migration/readiness/cleanup, GitHub runner execution, provider activity, and live readiness. The parent task owns those gates.

## Minimal review commits

1. `489e74f9e2979e92ddc2417c091f8d15c22b6b23` — change Spine Guide's build/test command from unittest discovery to its existing pytest runner. The file contains pytest functions/fixtures; unittest discovered zero tests and returned exit 5. Actual pytest collected **10** items (nine metadata tests and one scaffold dummy), all passed. Existing `--with pyyaml` was retained because `app/tools.py` imports `yaml`. Scoped `AGENTS.md` and `.agents-cli-spec.md` were read; no model evaluation or provider call was run.
2. `bc8714b34be9c6980c1e84e2e9932afa18f0eb91` — declare Conformance's missing `esbuild` devDependency (`^0.28.1`, resolved existing `0.28.2`). The lockfile change is only three importer lines. Its build previously failed with `esbuild: not found`.
3. `9d8c52f6ebfb1efd2539be336dbe54045f0b9812` — regenerate only release profiles/index and SBOM with the existing repository generators after verified checksum drift. Five files, 13 insertions and 13 deletions.

Local review branch: `ci/full-verification-20261212` at `/workspace/spine-full-verification`. No push was performed by this agent. Final clean build used a separate detached worktree `/workspace/spine-final-clean-verification` at the final SHA. Both worktrees have clean tracked status and `git diff --check` passes.

## Clean build proof and exact invocation

The initial review worktree was freshly created at the PR SHA. After the two build repairs, a second fresh worktree was created for final verification. `14-clean-output-check.log` records **no `dist`, `node_modules`, `.venv`, or `*.tsbuildinfo` anywhere in that fresh worktree before installation**. Only dependency caches were reused. Its source advanced to the metadata-only final commit before building; no generated build outputs were copied.

Tool paths:

```text
/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/node/bin/node
/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/pnpm/bin/pnpm.cjs
```

The following environment prefix was used for the actual root commands:

```sh
PATH=/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/node/bin:/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/.bin:$PATH \
npm_config_cache=/workspace/.cache/npm \
npm_config_store_dir=/workspace/.cache/pnpm-store \
UV_CACHE_DIR=/workspace/.cache/uv CI=1 \
node /workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/pnpm/bin/pnpm.cjs <command>
```

| Command / result | Evidence |
| --- | --- |
| `install --frozen-lockfile --ignore-scripts`, initial worktree, exit 0 | `01-frozen-install.log` |
| `build`, unchanged PR source, exit 5: Spine Guide zero discovered tests | `03-root-build.log` |
| `--filter @spineworkspace/spine-guide build`, pytest correction, exit 0 / 10 tests | `04-spine-guide-pytest.log` |
| `build`, pytest corrected, exit 1: Conformance lacks esbuild | `05-root-build-fixed.log` |
| `install --lockfile-only --ignore-scripts --no-frozen-lockfile`, exit 0 | `06-conformance-lockfile.log` |
| `install --frozen-lockfile --ignore-scripts`, exit 0 | `07-frozen-after-conformance.log` |
| `build`, both fixes, exit 0 | `08-root-build-conformance-fixed.log` |
| `test`, actual root script on `bc8714b`, exit 1 / 406 pass + 1 fail | `13-root-regression.log` |
| `install --frozen-lockfile --ignore-scripts`, final clean worktree, exit 0 / 59 projects / 1035 packages | `15-final-clean-install.log` |
| `build`, final clean worktree at `9d8c52f`, exit 0 | **`18-final-clean-root-build.log`** |
| Exact remaining root script suffix, each command individually, exit 0 / 132 tests | `19-remaining-root-summary.log`, `19-remaining-root-results.json`, `remaining-01.log` through `remaining-09.log` |
| `audit --audit-level moderate`, final lockfile, exit 0 | `22-final-audit.log` |

`02-root-build.log` is an invocation failure, not a source defect: launching `pnpm build` inside an outer `npx -c` exported npm arguments that collided with the root script's nested `npx`, producing `EUSAGE`. The direct Node22/pnpm invocation above resolved it. npm also warns about the task-local `store-dir` environment setting; current pnpm uses it correctly. Registry connection-reset warnings retried successfully.

Final clean build created `dist/boot.js` and `dist/public/index.html`; hashes for those files and the lockfile are in `24-final-artifact-hashes.log`.

## Root regression detail

| Stage | Passed | Failed |
| --- | ---: | ---: |
| Platform Vitest | 130 | 0 |
| Spine Fabric service Node tests | 8 | 0 |
| Payment Gateway | 6 | 0 |
| MCP Connector Vitest + TypeScript Node tests | 202 + 19 | 0 |
| Execution service | 2 | 0 |
| Contracts | 11 | 0 |
| Deployment declarations | 4 | 0 |
| CI contracts | 6 | 0 |
| Sandbox + Cloud sandbox | 2 + 2 | 0 |
| Cloudflare configuration | 1 | 0 |
| Fixes | 7 | 0 |
| Replit source/build checks | 6 | 1 |
| Remaining Atlassian / Cursor / Kimi / Buildx / GCP / security / consolidation | 31 | 0 |
| Remaining `packages/*/test/*.test.mjs` | 101 | 0 |
| **Total** | **538** | **1** |

Workbench's build stage in the root regression also passed. `23-root-counts.json` contains machine-readable totals. The remaining commands were derived verbatim from `package.json` after `node --test tests/replit.test.mjs`; `run-remaining-root-tests.mjs` records execution and exit status without changing repository tests.

The failing assertion is `tests/replit.test.mjs:95`, running `apps/platform/scripts/compile-bindings.mjs`. It fails with:

```text
ERR_MODULE_NOT_FOUND: Cannot find module '/spine-marketplace/lib/catalog-consumer.mjs'
```

The compiler also imports that catalog root's `lib/runtime-binding.mjs` and reads catalog JSON documents. The repository's committed binding source revision is `f280b53e8f77b9182da70d585d5a7b2fe9825506`. A separately authorized, revision-verified input or a reviewed self-contained compiler/catalog change is needed before rerunning this test. Do not infer a pass from the committed projections alone.

## Release evidence and audit

Before regeneration, `node tools/release.mjs --check` exited 1 with development-profile drift (`09-release-check.log`). A read-only SBOM hash comparison found three stale entries: Platform, Conformance, and Spine Guide (`11-sbom-drift.log`).

Authorized source-only regeneration:

```sh
node tools/release.mjs
node tools/sbom.mjs
```

Both exited 0 (`16-release-refresh.log`, `17-sbom-refresh.log`). Then `node tools/release.mjs --check` exited 0 for all three profiles (`20-release-check-fixed.log`), and the read-only component hash check reported 58 components and zero mismatches (`21-sbom-check-fixed.log`). No deployment hooks were run.

`RUN_DEPLOY=0 node tools/deploy.mjs --check` exited 0 and reported declaration-only `dry_run`, `deploymentComplete: false`, `reconciled: false` (`10-deploy-check.log`).

Final moderate audit exits 0 with one low `elliptic` advisory, [GHSA-848j-6mx2-7j84](https://github.com/advisories/GHSA-848j-6mx2-7j84), previously identified in the lockfile evidence. This is not an all-severity-zero audit.

## Scope limits and next step

The root build selects 57 of the 59 workspace projects and runs 55 declared build scripts. `spineworkspace-loader-service` is excluded by the root's scoped-name filter; Govern and Shared have no build script; Coda and Connector scripts print skip/deploy-bundling messages. A root build success does not prove those targets were independently compiled. `12-build-scope.json` records the inventory. Other agents own omitted package/Worker regressions.

Warnings retained in logs include frontend chunks over 500 kB, large server bundles, TypeScript declaration unused-import warnings, and declared skip scripts. No warning was converted into a live-readiness claim.

Next: review/integrate the three minimal commits, resolve the pinned catalog input under explicit repository access, and rerun the binding-compiler test/root regression. The parent task must still obtain the authorized GitHub Actions Docker smoke result; these Cloud source/build results do not replace it.
