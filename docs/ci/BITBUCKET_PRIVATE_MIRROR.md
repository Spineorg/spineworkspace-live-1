# Staged private mirror and Bitbucket verification

GitHub `SpineInnovTech/spineworkspace-live-1` (repository ID `1490594429`) remains the source. Bitbucket Pipelines is the selected CI runner. The older `spineworkspace-live` repository and its environments/account bindings are excluded. This implementation has not pushed to a remote mirror or started CI.

The checked-in mapping is disabled with `destination: null`. The pipeline is custom-only: mirrored pushes do **not** automatically start CI. Existing deployment/publication/reverse-mirror jobs were removed from the Bitbucket YAML. The GitHub workflow patches in this directory are historical and must not be applied or retried for this lane.

## Required owner activation

1. Review the GitHub source commit and this patch. Before activating the sole Bitbucket lane, an owner must retire/disable historical GitHub Actions push/PR triggers through an approved owner-controlled settings or workflow review. This patch does not change `.github` files or bypass workflow-write permissions. Existing source pushes can still encounter historical triggers until the owner completes that action; such runs are not requested CI proof.
2. Verify the exact **new private** Bitbucket repository in the intended existing project/workspace. Record repo full name/UUID, project UUID, workspace slug/UUID, private visibility and exact HTTPS clone URL. Confirm the same-project mapping; never infer it from a similar name or old account alias. No purchase, project creation, visibility or settings change is authorized by this runbook. Start with an empty destination and owner-managed restrictions against direct non-mirror writes.
3. Copy `tools/mirror/mapping.example.json` to a private service configuration path. Keep the source identity unchanged, set only approved full branch refs, and populate `destination` using verified values below. Set `enabled: true` only after review. Do not commit credentials or use a URL containing credentials.

```json
{
  "verified": true,
  "private": true,
  "workspace": "<verified-workspace-slug>",
  "workspaceUuid": "{<verified-workspace-uuid>}",
  "projectUuid": "{<verified-project-uuid>}",
  "repository": "<verified-new-repository-slug>",
  "repositoryUuid": "{<verified-repository-uuid>}",
  "fullName": "<verified-workspace-slug>/<verified-new-repository-slug>",
  "url": "https://bitbucket.org/<verified-workspace-slug>/<verified-new-repository-slug>.git",
  "verifiedAt": "<actual-verification-ISO-time>",
  "reviewReference": "<owner-review-record>"
}
```

4. Use an existing authorized Linux service with Node 22, Git and a dedicated private local durable directory. One worker/process and one local filesystem are supported; this is not a distributed/NFS lock. The listener binds only `127.0.0.1:8789`. The owner must supply an already-authorized HTTPS ingress preserving raw body and signature headers. This patch creates no hosting service or DNS.
5. Install credentials through existing service secret custody, never a file in the repository, URL, CLI argument, chat or Bitbucket build variable. GitHub needs read-only contents/metadata for this exact source. Bitbucket needs read metadata and write code for this exact private destination; select the documented Git/API username for the chosen credential type. No workspace admin, pipeline execution, deploy, registry or reverse GitHub write privilege is needed. Use a separate random webhook HMAC secret, at least 32 characters. Mirror credentials must never be available to checked-out source code or CI steps.
6. Configure `RUN_ONE_WAY_MIRROR=1`, `SPINE_MIRROR_MAPPING_FILE`, `SPINE_MIRROR_STATE_DIRECTORY`, `GITHUB_MIRROR_WEBHOOK_SECRET`, `GITHUB_SOURCE_READ_TOKEN`, `BITBUCKET_MIRROR_USERNAME`, and `BITBUCKET_MIRROR_WRITE_TOKEN` on that service. Optional `SPINE_MIRROR_PORT` selects a loopback port. Start `node tools/mirror/server.mjs` under the existing supervisor. Fixture injection is not exposed through the CLI or webhook. Graceful SIGTERM/SIGINT stops ingress and awaits the active worker; forced termination requires lock recovery.
7. An owner registers a **push-only** GitHub webhook on the exact source repository to the approved HTTPS `/events/github`, with HMAC and TLS verification enabled. Redeliver an actual source push event for the selected branch to seed the mirror; never fabricate provider provenance. Verify the private queue and exact destination SHA readback before CI.

The worker re-reads authenticated GitHub/Bitbucket metadata before a real push and checks exact repository IDs, private visibility, workspace and project. It reads Git objects and makes only an ordinary `<exact SHA>:<same full branch ref>` push. There is no force, `--mirror`, pruning, deletion, tag, unrelated-history merge or reverse push. Divergent histories are held. Concurrent destination changes fail the ordinary push/readback instead of being overwritten. Git children are asynchronous, bounded to 90 seconds and 8 MB output per command; only their own process group is killed on timeout. Ingress remains able to persist new deliveries during Git operations.

## Exact owner-run Bitbucket check

After readback proves the reviewed GitHub SHA exists in the verified destination, the owner selects that exact mirrored branch/commit and custom pipeline **verified-private-mirror**, supplying `SMOKE_EXPECTED_SHA` equal to the GitHub SHA. Set repository-scoped CI values `RUN_MIRROR_CI=1` and `SPINE_MIRROR_MAPPING_JSON` to the exact reviewed mapping. These are identity metadata, not tokens. The guard checks Bitbucket repo/project UUID, workspace, branch, commit, build number, pipeline UUID and step UUID. Private visibility, verified mapping and workspace UUID are owner-verified activation facts; the CI guard does not independently query provider metadata. The mirror worker performs the fresh API check before each push. Missing provider metadata blocks activation; never invent a value.

Source checks use Node 22/pnpm 9.15.9 and an isolated Python tooling environment with uv 0.13.9/PyYAML 6.0.3 (uv frozen resolution), frozen install with scripts disabled, moderate-or-higher audit, explicit mirror/smoke/domain-review checks, root build/test, Platform server types and Knowledge tests. Existing gated/skipped tests do not become live proof. Docker smoke uses the existing `tests/docker-runtime-smoke.mjs` and `infra/docker/docker-compose.ci.yml`, with random ephemeral MySQL credentials and an isolated runtime network. The standard Docker service allocation is 3072 MB within the step; no paid size or purchase is configured. Actual runner allowance, image/Node package availability and Docker/Compose compatibility remain unverified until the first owner-run job.

Only the selected local Docker endpoint is accepted: `tcp://localhost:2375`, or the local Unix socket for an independently reviewed existing Linux runner. Remote Docker overrides are rejected. The smoke records actual migrations, SQL/table/Customer Zero checks, process liveness and expected unconfigured-identity 503 readiness, then removes its containers/network/volumes/application image. `test-results/docker-smoke/` records the exact Bitbucket run URL, pipeline/step UUIDs, SHA, commands, image digests, readiness and cleanup. The scoped artifact requests upload on success/failure. A killed job or missing artifact is not verified cleanup or a pass. There is no publish, deployment, shared database, live OAuth or provider activation step.

## Delivery and recovery

HTTP 202 acknowledges a durable queue snapshot, **not** a push. The queue retains only delivery ID, raw-payload hash, branch/commit identities, attempt state and sanitized evidence. Raw webhook bodies, credentials and authenticated stderr are not retained. Same-ID/same-payload replay is idempotent; conflicting payloads are rejected. Restart drains queued deliveries. A push followed by lost acknowledgement becomes an exact readback replay. Late events already included in the source-backed destination are superseded. Failures are held with a fixed sanitized code; there is no autonomous retry/backoff or automatic force repair.

Monitor the private queue/service health. GitHub redelivery of an already-held delivery ID does not requeue it. Stop the service, inspect both repository identities/histories and retain divergence for owner review; never repair it by force or deleting refs. For a reviewed transient failure, with the original mapping/state environment still present:

```sh
RUN_ONE_WAY_MIRROR=1 \
MIRROR_RETRY_DELIVERY='<held delivery ID>' \
MIRROR_RETRY_EXPECTED_SHA='<same held SHA>' \
MIRROR_RETRY_REVIEW_REFERENCE='<owner review record>' \
node tools/mirror/retry.mjs
```

Restart the receiver to drain the reviewed event. Requeue preserves attempt/review history. If a crash leaves `worker.lock` or `queue.lock`, prove the recorded process and all its Git children stopped, save the private state for review, then remove only the proven-stale lock. Locks are never stolen automatically. Corruption or changed mapping fails closed. The queue has a 10,000-delivery cap; stop/review retention before it fills. Storage/lock/capacity errors return retryable 503, not a durable acknowledgement; no automatic GitHub redelivery is assumed.

## Local proof and remaining gates

`node --test tests/mirror.test.mjs tests/ci-contracts.test.mjs tests/buildx-pipeline.test.mjs tests/atlassian.test.mjs tests/domain-activation-review.test.mjs` uses disposable local Git repos and a loopback signed webhook. It covers startup/event processing, responsive concurrent enqueue, lost-ack restart replay, late delivery, non-ancestor rejection, exact reviewed retry, fixed credential-error output, mapping/runner refusal and unchanged source history. It never contacts GitHub/Bitbucket and does not count as CI/Docker proof.

Still blocked: verified private destination mapping; approved service/ingress and credential custody; Actions trigger retirement; webhook registration and external event/readback; owner custom dispatch; real Bitbucket Docker result. Source tests do not complete those gates.
