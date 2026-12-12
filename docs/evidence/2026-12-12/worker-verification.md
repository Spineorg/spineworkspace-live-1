# Worker verification at PR #6 head

**Verified:** all nine Worker service test commands exited 0 at `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. Across 156 files, 1,377 tests passed, zero failed, and 246 were skipped. The source worktree remains clean; no source changes or commits were needed.

Source: `SpineInnovTech/spineworkspace-live-1`, PR #6, isolated worktree `/workspace/spine-worker-verification`, branch `ci/worker-verification-20261212`. This report covers the exact PR head before any subsequent root fixes.

## Toolchain and installation

- Node `22.24.0`, pnpm `9.15.9`, Vitest `4.1.12`.
- Fresh frozen install with ignored lifecycle scripts passed for all 59 workspace projects / 1,035 packages: `pnpm install --frozen-lockfile --ignore-scripts --store-dir /workspace/.cache/pnpm-store`.
- Node and pnpm executable directories were prepended to PATH from `/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/`; npm cache remained `/workspace/.cache/npm`.
- Built the 16-package union of the nine Worker services' declared workspace dependency closures with `--workspace-concurrency=1 build`. The exact selection and package paths are in `dependency-closure.json`; complete command and results are below and in `dependency-build.log`.

```sh
pnpm --filter '@spineworkspace/connector^...' \
  --filter '@spineworkspace/govern^...' \
  --filter '@spineworkspace/knowledge^...' \
  --filter '@spineworkspace/pipeline^...' \
  --filter '@spineworkspace/intelligence^...' \
  --filter '@spineworkspace/normalizer-service^...' \
  --filter '@spineworkspace/continuity^...' \
  --filter 'spineworkspace-loader-service^...' \
  --filter '@spineworkspace/hermes^...' \
  --workspace-concurrency=1 build
```

## Suite results

All test commands used the checked-in `test` script, CI mode, one worker, no file parallelism, and JSON reporting:

```sh
pnpm --filter PACKAGE run test --maxWorkers=1 --no-file-parallelism \
  --reporter=json --outputFile=/workspace/worker-verification-evidence/SERVICE.json
```

`results.json` records each exact command, exit status, duration, and reporter counts. Per-service `.json` files hold individual assertions; `.log` files preserve command output.

| Worker service | Test files | Passed | Failed | Skipped | Exit |
|---|---:|---:|---:|---:|---:|
| connector | 9 | 141 | 0 | 0 | 0 |
| govern | 12 | 198 | 0 | 0 | 0 |
| knowledge | 9 | 135 | 0 | 0 | 0 |
| pipeline | 66 | 436 | 0 | 246 | 0 |
| intelligence | 36 | 246 | 0 | 0 | 0 |
| normalizer | 1 | 4 | 0 | 0 | 0 |
| continuity | 7 | 75 | 0 | 0 | 0 |
| loader | 5 | 46 | 0 | 0 | 0 |
| hermes | 11 | 96 | 0 | 0 | 0 |
| **Total** | **156** | **1377** | **0** | **246** | **0 for all 9 commands** |

The root `pnpm test` command does not select any of these nine Worker suites. `test-inventory.json` also lists every service test script, including services with no test script and non-Worker suites outside this task (Conformance, Tenants, Spine Guide).

## Unverified gates from skips

All 246 skips belong to Pipeline:

- **107 owned local PostgreSQL integration assertions** were skipped because their dedicated `SPINE_LOCAL_*` database fixtures were not configured. This includes canonical intake, tenant references, goals, continuity, infrastructure observations, and personal intake.
- **3 optional live Neon write/readback assertions** were skipped because `DATABASE_URL` was absent. No live database was contacted or configured.
- **136 schema-accessor assertions** are explicitly disabled by `describe.skip` in the source. Its comment says schema resolution moved to a separate schema-ai service and these should return as an end-to-end suite once that endpoint is stable. This is existing source commentary, not confirmation that such a service is deployed in the new environment.

| Skipped file | Assertions |
|---|---:|
| `services/pipeline/src/context-graph.postgres.test.ts` | 5 |
| `services/pipeline/src/continuity-console.postgres.test.ts` | 5 |
| `services/pipeline/src/personal-intake-read.postgres.test.ts` | 5 |
| `services/pipeline/src/canonical/canonical-intake-event.postgres.test.ts` | 17 |
| `services/pipeline/src/canonical/canonical-intake-uuid-key.postgres.test.ts` | 3 |
| `services/pipeline/src/canonical/work-tenant-postgres.test.ts` | 18 |
| `services/pipeline/src/e2e/continuity-write-live.integration.test.ts` | 1 |
| `services/pipeline/src/e2e/signal-write-live.integration.test.ts` | 1 |
| `services/pipeline/src/e2e/work-write-live.integration.test.ts` | 1 |
| `services/pipeline/src/infrastructure/observation.postgres.test.ts` | 4 |
| `services/pipeline/src/goals/goal-binding-postgres.test.ts` | 24 |
| `services/pipeline/src/goals/goal-tenant-references-postgres.test.ts` | 20 |
| `services/pipeline/src/normalizer/continuity-resume.postgres.test.ts` | 6 |
| `services/pipeline/src/normalizer/schema-accessor.test.ts` | 136 |

`skipped-tests.json` lists every skipped assertion by name. No skips were suppressed or represented as passes.

## Limits and preliminary command failures

These are Node/Vitest fixture tests, including in-memory SQLite and mocked Worker bindings/provider requests. They do not verify Docker, deployed Cloudflare Workers, a live D1/PostgreSQL database, real provider OAuth, cross-host execution, or production readiness. No Docker execution, deployment, provider secrets, live OAuth, billing, DNS or infrastructure writes were performed.

Node printed experimental SQLite warnings; the test processes still exited successfully. Dependency builds emitted bundle-size notices, without build failures.

Two invocation setup failures were corrected without source changes:

1. The initial frozen-install attempt used pnpm's default store and failed creating `/home/agent/.local/share/pnpm` in this cloud environment. Retrying with the writable workspace store succeeded. See `install.log` and `install-with-store.log`.
2. An initial `pnpm test` shorthand rejected runner flags before running any tests. Using `pnpm run test` correctly forwards the flags. The rejected invocations are retained under `initial-cli-attempt/`; they are not suite failures.

## Exact next step

Retain these results with the PR's review evidence. Continue the owner-applied non-deploying GitHub Actions Docker workflow gate separately. In a later authorized isolated test lane, supply the owned PostgreSQL fixtures and restore the intentionally skipped schema-resolution end-to-end coverage; do not point these tests at a live customer database.
