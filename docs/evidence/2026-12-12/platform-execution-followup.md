# Platform execution follow-up

Repository: `SpineInnovTech/spineworkspace-live-1` (ID `1490594429`), draft PR #6. Starting review SHA: `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. Corrected clean-build source SHA: `9d8c52f6ebfb1efd2539be336dbe54045f0b9812`. Main remains `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`.

## Changes kept minimal

- `489e74f`: Spine Guide's build/test scripts use pytest for its existing pytest tests. The previous unittest discovery ran no tests and halted the clean build. Ten unit tests now execute and pass; no model evaluation or live call was run.
- `bc8714b`: declare Conformance's missing esbuild build dependency, using the existing resolved version. The lockfile change is only three importer lines.
- `9d8c52f`: regenerate existing release manifests/index and SBOM to reflect the reviewed manifests. No publication or deployment occurs in these generators.

No application architecture, domain identity, public MCP contract, active workflow, provider binding or deployment configuration was changed. The remaining regression failures were not suppressed, marked passing or repaired by importing old environment files.

## Results

| Area | Status | Evidence and limits |
| --- | --- | --- |
| Fresh Node 22 / pnpm frozen install and root build | VERIFIED | Final clean build exit 0 at `9d8c52f6ebfb1efd2539be336dbe54045f0b9812`, after verifying a fresh worktree contained no dist, node_modules, Python venv or tsbuildinfo outputs. Root's selector chooses 57 of 59 workspace projects; 55 declare build scripts. This is the root build command passing, not every target compiled independently: Loader is unscoped, Govern/Shared have no build script, and Coda/Connector scripts only announce skipped/deploy-time bundling. |
| Root regression plus independent completion of its suffix | FAILED | 538 tests passed, 1 failed. Actual `pnpm test` exited 1 after 406 passes and the missing external marketplace compiler input. The remaining nine root commands were run independently: 132 passes, zero failures. No all-green root regression claim. |
| Public MCP source/runtime fixture contract | VERIFIED | MCP service: 202 Vitest tests and 19 Node protocol/auth/parity tests pass, including exact 29-tool parity against the installed client contract and an independent SDK initialize/list/call flow with fixtures. This is not live identity or provider proof. |
| Omitted Worker suites | VERIFIED WITH SKIPS | Nine commands pass: 1,377 passed, zero failed, 246 skipped. Skips: 107 owned PostgreSQL fixtures absent, 3 optional live database tests unconfigured, and 136 explicitly disabled schema-accessor assertions. [Worker evidence](worker-verification.md). |
| Omitted shared-package suites | FAILED | 16 of 23 packages pass; 2,069 tests pass, 30 assertions fail. Seven packages fail overall: two configuration packages, one legacy catalog suite-load failure, and four packages with no tests. Separate local Coda metadata validation fails three array schemas. [Package matrix](shared-package-regression.md). |
| Domain source mapping checks | VERIFIED / ACTIVATION INCOMPLETE | 114 selected tests pass; these overlap root/shared-package totals. Existing 13-app/21-package mappings and aliases are preserved. Planned unified registry/drift coverage and specific semantic relationships remain unresolved. [Domain checklist](domain-activation-followup.md). |
| Release / SBOM / audit | VERIFIED WITH LIMIT | All three release profiles pass drift check; 58 SBOM components have no manifest checksum mismatch. Moderate audit passes with one low elliptic advisory. Static `RUN_DEPLOY=0` deployment-flow check passes; no deployment hook ran. |
| GitHub runner | FAILED BEFORE JOBS | Latest observed starting-head run [49028511057](https://github.com/SpineInnovTech/spineworkspace-live-1/actions/runs/49028511057), SHA `2bc60e0`, reports startup_failure, zero jobs/artifacts. No rerun requested. Connector exposes no startup annotation; browser is signed out and returns the private-repository 404. [Runner follow-up](github-runner-followup.md). |
| Docker migrations/readiness/cleanup and live activation | BLOCKED | No real Docker job executed. No signed live identity, provider OAuth, Fabric byte readback, cross-host execution or reconciliation result is claimed. |

Raw logs, exact commands, source/tree identities and per-suite JSON remain in `/workspace/full-verification-evidence`, `/workspace/worker-verification-evidence`, and `/workspace/package-regression-evidence`. The [full build/regression record](full-build-regression.md) preserves failed attempts as well as the final successful clean build.

## Smallest remaining source work

1. **External catalog input:** `tests/replit.test.mjs` calls the binding compiler, which imports missing `/spine-marketplace/lib/catalog-consumer.mjs`. Establish a reviewed, revision-pinned source/fixture input for this separate environment, or reconcile the compiler's dependency with the existing consolidated sources. No external/old checkout was fetched to hide the failure.
2. **Consolidated configuration contracts:** reconcile `packages/config` and `config-fabric` with this repository's intended configuration source. Missing inputs include `config/base.yaml`, runtime URL-binding files under app `lib` paths, and Fabric manifest/tenant views. Do not copy old resource IDs or recreate another app architecture.
3. **Test contract and coverage:** reconcile the legacy connector parity test with `services/mcp-connector/contracts/public-tools.json` and `src/registry.ts`, preserving 29 public tools and conservative destructive annotations. Add meaningful coverage for ADK, Connector Utils, Provider Base and Workbenches; do not use blanket no-tests flags. Keep the Coda schema repair separate from Platform activation.
4. **Domain activation crosswalk:** reuse the existing mappings, document projection enumeration and cs/account-success alias semantics, and add workflow-versus-capability approval invariants. People onboarding's declared `allowed` policy references an `approval_required` requisition capability; resolve the declaration and intended capability before activation. An actual runtime approval bypass has not been demonstrated. Keep Platform Administration's intentionally internal-only status.

## Exact owner action for the blocked runner

Use existing owner-authorized workflow-write access to apply `docs/ci/docker-smoke-workflow.patch` on `ci/actions-smoke-review-20261212`, as described in the [runbook](../../ci/GITHUB_DOCKER_SMOKE.md). Inspect the failed run's startup annotation in an authorized GitHub session. The agent verified repository push access, but no supported workflow-write route under its current connection was established; it did not broaden credentials, attempt a bypass, or publish workflow files.

Keep PR #6 unmerged. After publication, inspect the dedicated non-deploying Docker PR check at its exact new head SHA and retain its evidence artifact. If it again stops before jobs start, record the diagnostic and stop rather than retrying the zero-job failure or switching providers. Source checks and a green build do not replace Docker proof or clear the documented regression failures.

GitHub Actions remains the only runner lane for this environment. Netlify remains the intended future isolated frontend cloud-build/deployment lane using existing capacity; no site or build was created here. Cloudflare bindings remain separate and unverified. No production, old environment, live OAuth, billing, DNS, customer-data or Terraform action occurred.
