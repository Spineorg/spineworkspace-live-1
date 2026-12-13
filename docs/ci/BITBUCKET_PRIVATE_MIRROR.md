# Reviewed Bitbucket primary cutover — staged

> **Superseded 2026-12-13.** [ADR-2026-12-13-01](../canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) makes GitHub `Spineorg/spineworkspace-live-1` and GitHub Actions the sole release authority. Bitbucket is not a release authority. This runbook is retained as a historical record only; do not execute its seed or cutover steps.

The intended destination is a distinct verified **private Bitbucket primary repository**, with Bitbucket Pipelines as sole CI runner. GitHub `SpineInnovTech/spineworkspace-live-1` (ID 1490594429) remains the source record until an owner accepts a verified cutover. Preserve its history and PRs #6/#7. No archive, deletion, merge, force, unrelated-history merge or permission broadening is authorized here.

The mapping remains disabled with an unset destination. Continuous GitHub-to-Bitbucket synchronization is superseded: production receiver/retry CLIs refuse startup, and queue/webhook functions are fixture-only. Do not register a webhook or persistent synchronization service. Bitbucket-to-GitHub mirroring is deferred, not implemented.

## Initial owner seed

1. Review the exact source commit containing safe `private-platform` custom-only YAML. Historical reverse `mirror-github` and publishing `buildx-cloud` jobs must not run. Safe YAML must exist in that exact GitHub commit, never in a Bitbucket-only configuration commit. An owner must retire historical Actions triggers through approved settings/workflow review before accepting the sole Bitbucket lane; this patch does not modify `.github` or bypass workflow-write permissions.
2. Verify the new private destination's full name/UUID, project UUID, workspace slug/UUID, visibility, HTTPS URL, verification time and owner review reference. Names/login/old aliases are insufficient. No purchase, resource creation or settings change is implied. Reserve an exclusive seed window with no other destination writer.
3. Copy `tools/mirror/mapping.example.json` into private owner configuration. Retain the exact initial source identity and only the approved full branch ref. Populate destination fields `verified`, `private`, `workspace`, `workspaceUuid`, `projectUuid`, `repository`, `repositoryUuid`, `fullName`, `url`, `verifiedAt`, `reviewReference` from verified values. Use brace-form UUIDs and exactly `https://bitbucket.org/<fullName>.git`. Set `enabled: true`, `phase: "initial-seed"` only after approval.
4. Run from an owner-reviewed **immutable checkout** of that exact GitHub commit on existing authorized Linux execution with Node 22/Git. The worker pins its checkout's pipeline SHA256 at startup and compares the selected commit's regular Git blob before destination Git interaction. Missing, symlink, legacy or changed YAML is refused. No event/environment/mapping/fixture digest override exists. A pipeline change requires a reviewed immutable tool upgrade, not editing a running checkout.
5. Use existing secret custody only. GitHub needs exact-repo contents/metadata read; Bitbucket needs exact-destination metadata read/code write with its documented credential username. No admin, deploy, registry, reverse-write or webhook credential is needed. Never put credentials in code, URLs, arguments, chat or CI variables.

With `SPINE_MIRROR_MAPPING_FILE`, `GITHUB_SOURCE_READ_TOKEN`, `BITBUCKET_MIRROR_USERNAME` and `BITBUCKET_MIRROR_WRITE_TOKEN` supplied through that custody:

```sh
RUN_INITIAL_BITBUCKET_SEED=1 \
INITIAL_SEED_SHA='<reviewed GitHub SHA>' \
INITIAL_SEED_REF='<approved full branch ref>' \
INITIAL_SEED_REVIEW_REFERENCE='<owner seed approval>' \
node tools/mirror/seed.mjs
```

This is an owner seed, not a fabricated webhook. It rechecks provider identities/private/project scope and source ancestry, permits only an empty destination, an exact single-ref/same-SHA replay, or an owner-reviewed exact `preSeedRefs` baseline (see below), and pushes the same ref normally. Entire destination refs are checked again after push/replay. No continuous fast-forward update, extra branch/tag, deletion, reverse push or force is permitted. Concurrent unexpected refs are held without repair; these checks are not atomic across provider writers, so the owner must enforce the exclusive window. Save SHA, pipeline digest, JSON proof and review record. Inspect uncertain outcomes before an exact replay.

### Non-empty destination baseline (owner-reviewed)

The seed guard normally requires an empty destination. With explicit owner review, a non-empty destination is accepted only when the mapping carries an exact `preSeedRefs` baseline: a pinned snapshot of every destination branch and its SHA at seed time. `preSeedRefs` is valid only in `phase: "initial-seed"`, is part of the mapping fingerprint, and the seed refuses any deviation (missing, extra, or moved refs) before and after the push. The baseline may pin the seed ref at an ancestor or exact SHA; the seed's ancestry checks enforce fast-forward/replay at push time. `tools/mirror/bitbucket-preflight.mjs` performs the read-only destination preflight and applies the same reviewed baseline gate when writing the disabled mapping. The existing `iworg/spineworkspace-live-1` destination is seeded under this reviewed exception; its baseline snapshot is recorded in the owner mapping and must be re-verified immediately before seeding inside an exclusive window.

## Verify before accepting primary ownership

After independent seed readback, set `phase: "seed-verification"` and add `seed: {"sha":"<exact seed SHA>","ref":"<same full ref>","reviewReference":"<owner record>"}`. GitHub remains the source record. In the verified private Bitbucket repo, set `RUN_MIRROR_CI=1` and `SPINE_MIRROR_MAPPING_JSON` to that reviewed mapping, then owner-dispatch custom pipeline **private-platform** at the exact seed commit with `REVIEWED_COMMIT_SHA` equal to its SHA. This phase rejects other commits/refs and does not label Bitbucket primary.

Source checks use Node 22/pnpm 9.15.9, frozen install, moderate-or-higher audit, explicit seed/mirror/domain tests, root build/test, Platform server types and Knowledge tests. Python tooling is isolated uv 0.13.9/PyYAML 6.0.3. Skipped/gated tests are not live proof. Docker smoke uses the existing Compose command with ephemeral MySQL credentials, isolated networking and cleanup. No step publishes or deploys. `test-results/docker-smoke/` must contain the actual Bitbucket URL, pipeline/step UUIDs, SHA, commands, images, migration/SQL/readiness observations and verified cleanup. Artifact upload is requested on success/failure; a killed job is not verified. Actual tools, runner capacity and Docker service compatibility remain unverified until that run.

Only after accepting seed and CI evidence does the owner record `phase: "bitbucket-primary"` and `cutover: {"reviewReference":"<acceptance record>","acceptedAt":"<actual ISO time>","verifiedSeedSha":"<seed SHA>","verificationRunUrl":"https://bitbucket.org/<fullName>/pipelines/results/<build number>"}`. These are owner-attested acceptance facts, not a fresh API check by CI. The guard validates Bitbucket repo/project/workspace/branch/commit/build/pipeline/step metadata against the mapping. Primary CI accepts an exact owner-reviewed Bitbucket SHA without requiring that commit in GitHub. Remove initial source credentials from the one-shot execution context; they are not steady-state CI inputs.

Development and review proceed in Bitbucket after acceptance. CI remains custom/owner-dispatched; automatic triggers need a reviewed change. Never select historical publication/reverse-mirror definitions. There is no steady-state GitHub-to-Bitbucket job or reverse mirror. GitHub remains preserved history and PR evidence, not a second writable authority.

## Review migration map

| Record | Before accepted cutover | Required owner decision |
| --- | --- | --- |
| GitHub source | `SpineInnovTech/spineworkspace-live-1`, ID 1490594429 | Preserve repository/history and open drafts; no archive/delete |
| [PR #6](https://github.com/SpineInnovTech/spineworkspace-live-1/pull/6) | Draft `ci/actions-smoke-review-20261212`, head `9ae08f4083caa22232090d6f92ca224ba93edf27`, base `main` at `b653eb64b51dff1c0d51c1d2ffafe9102bc87573`; comments retained | Counterpart review pending; historical unsafe head is not seeded automatically |
| [PR #7](https://github.com/SpineInnovTech/spineworkspace-live-1/pull/7) | Draft `feat/knowledge-sync-slice-20261212`, stacked on PR #6; resolve and record its final reviewed head before seed | Record exact safe seed SHA; counterpart Bitbucket review URL/ID pending |
| Initial branch | One reviewed full GitHub ref | Same ref/SHA; do not promote a draft to main or merge for CI |
| Historical objects | Preserved through safe seed ancestry and existing GitHub records | Any review-ref recreation needs an owner nonexecuting plan with Pipelines off/protected; no automatic unsafe heads |
| CI evidence | Local tests until actual seed verification run | Owner acceptance requires actual seed run and review continuity decision |
| Reverse mirror | None | Deferred; no implementation |

## Local proof and blocked gates

Focused tests use disposable local Git repos. Production continuous entrypoints are denied. Tests prove exact seed/replay, refusal of nonempty/different/extra-ref destinations and legacy/missing/modified pipeline blobs, unchanged source history, sanitized errors, pre-cutover gates and later Bitbucket-only SHA acceptance. Historical queue/loopback tests remain fixture-only. None counts as an external seed or CI/Docker pass.

Blocked: exact private mapping, authorized credentials, source/PR migration approval, exclusive seed/readback, actual seed verification CI/Docker evidence, Actions retirement and final owner acceptance. No external push, CI run, cutover or provider activation occurred in this implementation.

The parent task verified Netlify account access to team **Spine Innovtech** (`spineworkspace`). Its existing production sites (including spineworkspace.com and platform/admin) point to **`iworg/spineworkspace-live`**. That exact legacy Bitbucket repository and those sites are prohibited destinations. Login success verifies neither a new private mirror nor a CI run. Only a distinct verified private mirror and isolated frontend preview may be proposed; the checked-in destination remains unset.

## Isolated frontend preview remains off

Git refs do not create Bitbucket pull requests. A private repository does not make Netlify preview URLs private. Before the first source push, keep automatic Netlify production builds, branch deploys and deploy previews disabled for the proposed new project. Do not link or change existing sites or `iworg/spineworkspace-live`.

Use only a distinct isolated frontend project under the owner-verified account after review. A preview requires a deliberate owner trigger for the exact source SHA and an existing supported access-protection mechanism. Verify anonymous access is denied and authorized access succeeds before sharing a preview URL. If access protection or the intended project mapping is unavailable, leave preview creation/deployment blocked; do not purchase a plan or fall back to a public URL. No Netlify project, protection setting or deployment was created by this patch.
