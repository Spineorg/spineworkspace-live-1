# Worker release records

`tools/deploy-worker.mjs` writes one JSON record per deploy or rollback:

```
release/workers/<worker>/<UTC yyyymmddThhmmssZ>-deploy-<commit[0:12]>.json
release/workers/<worker>/<UTC yyyymmddThhmmssZ>-rollback.json
```

The record is written before anything changes, with the deployment being replaced. It is updated after every step.

- These files are the only paths the tool's dirty-tree check ignores.
- Commit the records of a wave afterwards, in a pull request.
- Do not edit a record after its run. A later run writes a new record.

## Format: `spine-worker-release.v1`

| Field | Meaning |
|---|---|
| `kind` | `deploy` or `rollback`. |
| `state` | The last state reached. See the table below. |
| `worker`, `config`, `environment`, `topLevel` | The live Worker name, and the Wrangler block it was built from. |
| `source` | Release-authority repository, remote, branch, full and short commit, remote tip, and how many commits HEAD is behind that tip. |
| `operator` | The operator's message, whether the run was interactive, and the GitHub Actions run when there is one. No personal data. |
| `toolchain` | Node, wrangler version and source, and the pinned package manager. |
| `previous` | The deployment being replaced: deployment id, time, source, message, and `versions: [{ versionId, percentage }]`. |
| `checks` | Routing, bindings, Durable Object migrations, cron triggers and warnings, as observed before the change. |
| `upload` | Version id, tag and message, or the failure. |
| `deployment` | The target traffic, and the read-back of what Cloudflare serves afterwards. |
| `health` | `not_declared`, `observed_passing` or `observed_failing`, with URL, HTTP status and attempts. Bodies are never stored. |
| `rollback` | Why it ran, the versions restored, and their read-back. |
| `timeline` | Each step with its time and evidence state. |
| `deploymentComplete`, `reconciled`, `evidencePolicy` | As in `release/deploy-*.json`. A read-back is not a reconciliation, so `reconciled` stays `false`. |

| `state` | Meaning |
|---|---|
| `previous_recorded` | The run stopped before uploading. |
| `uploaded` | The run stopped after uploading; the new version serves no traffic. |
| `deployed_unverified` | Traffic moved, and the run stopped before the read-back. |
| `read_back` | The API shows the new version at 100%, and no health probe is declared. |
| `healthy` | Read back, and the declared health probe passed. |
| `failed_unchanged` | The run failed, and the recorded deployment was still serving. |
| `rolled_back` | The run failed, and the recorded deployment was restored and read back. |
| `rollback_failed` | The run failed, and the restore was not confirmed. Act manually. |

The tool never writes secret values, tokens, response bodies or email addresses into a record.
