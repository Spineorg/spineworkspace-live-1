# Shared-package regression evidence — 2026-12-12 UTC

Repository: `SpineInnovTech/spineworkspace-live-1` (1490594429), PR #6 source baseline `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. Tests used `/workspace/spine-full-verification` after the full-build agent made required package outputs available. No source files were changed by this test task.

## Result

**23 Vitest package suites attempted: 16 passed, 7 failed. Final aggregate: 2,069 tests passed and 30 assertions failed; 212 test files passed and 14 failed. Four of the seven failing packages contain no test files, so their exit-1 results are coverage gaps rather than failed assertions. A separate local Coda metadata validation also failed. This is not an all-green regression or any Docker/live proof.**

Counts use only each package’s final valid invocation. Domain-specific subset results reported by another task overlap these suites and must not be added again.

## Toolchain and exact commands

Node `v22.24.0`, pnpm `9.15.9`; dependency lifecycle scripts were disabled by the full-build task’s frozen install. Each Vitest suite ran sequentially with one worker:

```sh
/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/node/bin/node /workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/pnpm/bin/pnpm.cjs --filter <package-name> run test --maxWorkers=1
```

The Node 22 binary directory was prepended to PATH, CI=true, NO_COLOR=1. The inherited environment had no configured provider secrets, and inspected transport tests use fixtures or injected mock fetch implementations. No provider, cloud resource, OAuth, DNS, Terraform, deployment, Docker or customer-data operation was invoked.

Per-suite exact commands, start SHA, commit tree, package tree, worktree status, duration and summaries are in `final-results.json`; complete stdout/stderr is retained in each listed log. The initial suite batch started at `489e74f9e2979e92ddc2417c091f8d15c22b6b23`; later suites and the two after-build reruns used `bc8714b34be9c6980c1e84e2e9932afa18f0eb91`. Those follow-up commits alter only the Spine Guide/Conformance manifests and lockfile: all `packages/**` sources remain identical to PR #6 baseline. Some early logs show the other agent’s then-uncommitted Conformance/lockfile edit; this task did not write it.

| Package | Exit | Tests passed / failed | Files passed / failed | Status | Log |
| --- | ---: | ---: | ---: | --- | --- |
| `@spineworkspace/adk` | 1 | 0 / 0 | 0 / 0 | FAIL — no tests found | `01-adk.log` |
| `@spineworkspace/capability` | 0 | 328 / 0 | 41 / 0 | PASS | `02-capability.log` |
| `@spineworkspace/cloudflare-adapters` | 0 | 11 / 0 | 4 / 0 | PASS | `03-cloudflare-adapters.log` |
| `@spineworkspace/config` | 1 | 12 / 25 | 3 / 10 | FAIL | `04-config.log` |
| `@spineworkspace/config-fabric` | 1 | 38 / 5 | 4 / 3 | FAIL | `05-config-fabric.log` |
| `@spineworkspace/connector-contracts` | 0 | 19 / 0 | 1 / 0 | PASS | `06-connector-contracts.log` |
| `@spineworkspace/connector-utils` | 1 | 0 / 0 | 0 / 0 | FAIL — no tests found | `07-connector-utils.log` |
| `@spineworkspace/connectors` | 1 | 99 / 0 | 13 / 1 | FAIL | `08-connectors.log` |
| `@spineworkspace/context-contracts` | 0 | 111 / 0 | 12 / 0 | PASS | `09-context-contracts.log` |
| `@spineworkspace/contracts` | 0 | 195 / 0 | 23 / 0 | PASS | `25-contracts-after-build.log` |
| `@spineworkspace/lib` | 0 | 3 / 0 | 1 / 0 | PASS | `11-lib.log` |
| `@spineworkspace/model-gateway` | 0 | 181 / 0 | 15 / 0 | PASS | `12-model-gateway.log` |
| `@spineworkspace/normalizer` | 0 | 6 / 0 | 1 / 0 | PASS | `13-normalizer.log` |
| `@spineworkspace/omni-router` | 0 | 8 / 0 | 1 / 0 | PASS | `14-omni-router.log` |
| `@spineworkspace/projection-contracts` | 0 | 103 / 0 | 5 / 0 | PASS | `15-projection-contracts.log` |
| `@spineworkspace/projection-engine` | 0 | 174 / 0 | 18 / 0 | PASS | `26-projection-engine-after-build.log` |
| `@spineworkspace/provider-base` | 1 | 0 / 0 | 0 / 0 | FAIL — no tests found | `17-provider-base.log` |
| `@spineworkspace/sdk` | 0 | 92 / 0 | 8 / 0 | PASS | `18-sdk.log` |
| `@spineworkspace/session` | 0 | 25 / 0 | 3 / 0 | PASS | `19-session.log` |
| `@spineworkspace/spine-schema` | 0 | 224 / 0 | 21 / 0 | PASS | `20-spine-schema.log` |
| `@spineworkspace/types` | 0 | 155 / 0 | 12 / 0 | PASS | `21-types.log` |
| `@spineworkspace/workbench-config` | 0 | 285 / 0 | 26 / 0 | PASS | `22-workbench-config.log` |
| `@spineworkspace/workbenches` | 1 | 0 / 0 | 0 / 0 | FAIL — no tests found | `23-workbenches.log` |

## Exact unresolved failures

- `packages/config`: 25 assertions fail across 10 files. The source loader cannot find `config/base.yaml`; client-graph checks also reference absent `apps/marketing/lib/runtime-url-bindings.ts` (and list the parallel Platform path). Restoring old environment bindings or another app architecture is not authorized; reconcile these tests/loaders with the consolidated config design.

- `packages/config-fabric`: 5 assertions fail across 3 files. `config/fabric/manifests` and tenant configuration views are absent; Wrangler-binding tests also depend on the missing base config. These are source/consolidation gaps, not evidence of live Cloudflare resource failure.

- `packages/connectors`: 99 tests pass, but `src/__tests__/mcp-pool.parity.test.ts` cannot load `services/mcp-connector/tool-manifest.json`. The public-29-tool parity assertions in that suite never execute. The current canonical artifacts are `services/mcp-connector/contracts/public-tools.json` and `src/registry.ts`; the latter conservatively marks `prepare_action`, `approve_action`, and `store_in_spine` destructive. This legacy test also expects only `approve_action` to be destructive, so simply restoring the old filename would not reconcile it. Preserve the 29-tool contract and current conservative annotations; update the legacy test against canonical source only after review, without inventing an old manifest or weakening the contract to make it green.

- `packages/adk`, `packages/connector-utils`, `packages/provider-base`, and `packages/workbenches`: their advertised `vitest run` command finds no test files and exits 1. Do not convert this into a passing result with a blanket no-tests flag.

- Coda local validation, run without the manifest script’s `|| true`, exits 1: `formulas[5].schema.items`, `[6].schema.items`, and `[7].schema.items` are invalid. These correspond to `GetMemoryByCategory`, `GetTriageQueue`, and `GetPersonalMemories` array-returning formulas in `packages/coda-pack/pack.ts` (lines 505, 542, 572). Safe command:

  ```sh
  pnpm --filter @spineworkspace/coda-pack exec packs validate pack.ts --no-checkConnectors
  ```

  The installed SDK’s validate implementation was inspected first. `--no-checkConnectors` disables server connector lookups; it only compiles the pack to a temporary directory and validates metadata. No formula execution, upload, release, API token or live connection occurred. See `24-coda-validation.log` and `coda-result.json`.

## Resolved execution prerequisites and limits

- `contracts` initially had 2 suite-load failures and `projection-engine` had 8 because required `context-contracts` / `workbench-config` build outputs were not yet present. After the full build completed, only these two suites were rerun: contracts **195/195**, projection-engine **174/174**. The first-run logs are retained, but those load failures are superseded in final totals.

- The first harness invocation used `pnpm test --maxWorkers=1`; pnpm rejected that flag before Vitest ran. It was corrected to `pnpm run test --maxWorkers=1`. All 23 invocation-error logs remain under `invocation-errors/`, excluded from test totals. No source change was needed.

- `omni-router` has `--passWithNoTests` in its script, but this run actually collected and passed 8 tests; its success is not an empty-suite pass.

- No failing assertions were repaired, disabled, skipped or reclassified as passes. The exact next source work is to reconcile the missing config/catalog artifacts and decide the four missing test suites; Coda schema repair is separate from Platform Docker activation. Real Docker migrations/readiness/cleanup, signed identity, live OAuth, binary readback and cross-host reconciliation remain independent blocked gates.
