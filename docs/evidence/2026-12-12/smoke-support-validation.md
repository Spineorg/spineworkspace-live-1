# Docker smoke support validation — source checks only

Repository: `SpineInnovTech/spineworkspace-live-1` (ID `1490594429`). Base main: `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`. Review branch: `ci/actions-smoke-review-20261212`.

## Verified

- Source fixes: package resolution and lockfile (`401f0cc`), contract syntax (`b1e0efa`), isolated Docker harness (`632d058`), and TCP application-user database startup check (`ae5254e`). The last change avoids treating the temporary MySQL initialization socket as ready.
- Node `v22.24.0`: 28 integrated source tests passed with this command:

  ```sh
  node --test tests/ci-contracts.test.mjs packages/database/test/database.test.mjs tests/contracts.test.mjs tests/security.test.mjs services/tenants/tests/migrations.test.mjs tests/cloudflare-config.test.mjs
  ```

- After adding the TCP startup assertion, the six smoke harness tests passed again. They reject missing migration tables, wrong Customer Zero fixture identity, false-ready responses, absent configuration-gate enforcement, uncleaned resources, failed task/cleanup combinations, wrong repository/OS/SHA, and leaked fixture strings.
- Both CI Compose and proposed workflow parse as YAML; internal networking and the database TCP query are present. `git apply --check docs/ci/docker-smoke-workflow.patch` passes. Active `.github/workflows/` files are byte-for-byte unchanged from main in the source review branch.
- Independent source review found and corrected the PR head-versus-event SHA mismatch, the incorrect protected endpoint/status assumption, and command deadlines that could have consumed the cleanup budget.
- Separate [lockfile validation](lockfile-validation.md) records the passing frozen install, moderate audit, Platform dependency build, 130 Platform tests and two Conformance tests. One low `elliptic` advisory remains.

## Blocked / not verified

There is no real Docker build, MySQL migration, HTTP container observation, or resource-cleanup result in this record. No GitHub Docker job has been launched. The existing exact-main runs failed at startup with zero jobs, and the connected app could not expose their underlying diagnostic. See [runner audit](github-runner-audit.md).

The harness is intentionally limited to an ephemeral MySQL/Platform stack. Its success requires real database queries and migration/seed assertions, process liveness, and expected HTTP 503 identity-configuration refusal. It will not report live readiness, identity verification, provider OAuth, binary object readback or cross-host reconciliation. The production Compose stack is not modified or certified. Worker suites and the full monorepo regression remain unverified in this follow-up.

## Exact next action

An owner with existing authorized GitHub workflow-write access applies the two-file [workflow patch](../../ci/docker-smoke-workflow.patch) to this same review branch and pushes it. Follow [the runbook](../../ci/GITHUB_DOCKER_SMOKE.md). Do not merge to get a test result. Record the new head SHA and `Non-production Docker smoke` run URL, then inspect the uploaded `evidence.json`, command logs, migration proof, readiness-refusal observation and zero remaining project resources. If GitHub again fails before jobs start, capture its startup annotation; no provider switch, credential expansion, purchase or settings change is authorized.
