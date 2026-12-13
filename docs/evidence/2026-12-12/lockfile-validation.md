# Lockfile follow-up evidence — 2026-12-12 UTC

Repository: `SpineInnovTech/spineworkspace-live-1` (1490594429). New Cloud environment only. Baseline main: `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`.

## Follow-up discovery

GitHub's branch listing showed `ci/lockfile-maintenance-test` still at the baseline main SHA. The all-PR endpoint returned only PRs #1–#4; no lockfile-maintenance PR exists in that returned repository history. Only #1 and #2 remain open. No workflow file was published, workflow launched, provider settings changed, or deployment attempted by this check.

## Review commits

The source changes were integrated into `ci/actions-smoke-review-20261212` as `401f0cc` and `b1e0efa`. The original local validation commits below identify the tested worktree. Raw command logs remain in `/workspace/lockfile-evidence/`; this record retains their results and content hashes.

- `ea04f06eaea89c9bc7543f60cd2cc15d6b2d0712` — Repair package resolution and refresh workspace lockfile. Two files: `apps/platform/package.json`, `pnpm-lock.yaml`.
- `054ae5551cc64b4aeed372c3a7565860380acf00` — Fix contract suite syntax before CI execution. One missing parenthesis in `tests/contracts.test.mjs`.

Local review branch: `ci/lockfile-review-20261212`, worktree: `/workspace/spine-lockfile-review`. No push performed. Working tree clean after commits; `git diff --check` passed.

The manifest correction uses the already resolved published `@radix-ui/react-collapsible` 1.2.4 range, replacing the unresolvable `^1.2.10`. It removes two unused invalid additions: `@radix-ui/react-form@^1.1.3` (registry latest observed 0.3.3) and nonexistent `@radix-ui/react-resizable-panels` (registry 404). Source imports the existing `react-resizable-panels` dependency. Security overrides from PR #4 are retained and reflected in the refreshed pnpm lockfile.

Final SHA256:

```text
678719248811589b1ff7b2f9c97bccd987e7835f4e585882f11651413d4ef780  pnpm-lock.yaml
5442ae85b51ca78ec5465c0a1e406d840363c46a0fd4d7b938d8868c7521c51d  apps/platform/package.json
```

## Execution

Toolchain: Node `v22.24.0`, pnpm `9.15.9`, Linux Cloud host. Dependencies installed in this new worktree using a task-local npm cache and pnpm store, with lifecycle scripts disabled. These are host-side dependency/source checks, **not** a Docker smoke or GitHub Actions pass.

Commands ran in `/workspace/spine-lockfile-review`. The Node22/pnpm shell prefix for each pnpm command was:

```sh
npm_config_cache=/workspace/.cache/npm npx --yes --package=node@22 --package=pnpm@9.15.9 -c '<command>'
```

| Result | Command inside toolchain shell | Evidence |
| --- | --- | --- |
| Failed on unchanged main | `pnpm install --store-dir /workspace/.cache/pnpm-store --frozen-lockfile --ignore-scripts` | `02-frozen-baseline.log`: exit 1, `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`; lockfile missing new overrides |
| Failed on unchanged manifests | `pnpm install --store-dir /workspace/.cache/pnpm-store --lockfile-only --ignore-scripts --no-frozen-lockfile` | `03-regenerate.log`: exit 1, unresolvable collapsible range; `05-regenerate-fixed.log` records subsequent unresolvable form range |
| Verified after minimal manifest corrections | Same lockfile-only command | `06-regenerate-fixed.log`: exit 0 |
| Verified | `pnpm install --store-dir /workspace/.cache/pnpm-store --frozen-lockfile --ignore-scripts` | `07-frozen-fixed.log`: exit 0, 59 workspace projects, 1035 packages installed; resolution skipped |
| Verified moderate-or-higher gate | `pnpm audit --audit-level moderate` | `09-audit-moderate.log`: exit 0, one low advisory |
| Verified | `pnpm --filter @spineworkspace/platform... --workspace-concurrency=1 build` | `11-platform-build.log`: exit 0, Platform and seven dependency packages built |
| Verified | `pnpm --filter @spineworkspace/platform test && pnpm --filter @spineworkspace/conformance test` | `13-platform-conformance-tests.log`: exit 0, Platform 130 tests across 18 files; Conformance 2 tests |
| Verified after syntax correction | `node --test tests/security.test.mjs tests/contracts.test.mjs services/tenants/tests/migrations.test.mjs` | `14-fixed-contracts.log`: exit 0, 13 tests |

The JSON audit invocation (`pnpm audit --audit-level moderate --json`) returned exit 1 even with only one low advisory; the ordinary audit gate above returned exit 0. The JSON data is retained in `08-audit-fixed.json`: 1196 dependencies; 0 moderate/high/critical; low `elliptic` advisory [GHSA-848j-6mx2-7j84](https://github.com/advisories/GHSA-848j-6mx2-7j84).

The first pnpm invocation without a task-local store failed attempting to create `/home/agent/.local/share/pnpm`; using explicit `--store-dir /workspace/.cache/pnpm-store` resolved it. Registry `ECONNRESET` warnings retried successfully. No credentials were supplied.

Build warnings: frontend main chunk exceeds 500 kB and bundled API is 7.2 MB; package deprecations are preserved in the regeneration log. No build failure.

## Additional failed checks and limits

`10-focused-build.log` records the original contract syntax failure; fixed by the second commit and retested successfully.

An initial worker test invocation (`pnpm --filter @spineworkspace/connector --filter @spineworkspace/govern --filter @spineworkspace/conformance test`) failed on missing built workspace dependency entries (`@spineworkspace/capability`, `@spineworkspace/workbench-config`). Follow-up command `pnpm --filter @spineworkspace/types --filter @spineworkspace/capability build` failed because `@spineworkspace/spine-schema` had not been built. These worker suites remain unverified; see `12-vite-package-tests.log` and `15-worker-dependency-tests.log`. No broad dependency-order or architecture changes were made. Root requested stopping at successful focused Platform/Conformance/contracts validation.

Full monorepo regression, real MySQL migration, readiness, Docker cleanup, and GitHub runner execution are not proved by these results. The root task owns the isolated Docker CI patch and runner/permission handoff. The exact next step is to include the two review commits in its review branch, publish only through authorized source access, and have the owner publish/run the separately reviewed non-deploying GitHub workflow if workflow-write remains unavailable.
