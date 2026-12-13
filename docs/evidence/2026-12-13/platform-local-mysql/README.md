# Local native MySQL evidence

**Verified local integration; not CI or live activation.** Both successful runs used source `503cff28ade3a4232c820a53b532f704cae2fdb9`, following production freeze `d981f06b65405ce3bfaaabd4f43cee2ccbc579c5`. Commit `503cff2` fixes only two test worker callbacks to pass the exact workspace scope. All 26 captured Knowledge source hashes independently matched that commit.

| Run | Result | Evidence |
| --- | --- | --- |
| Knowledge/Workbench `mxl9edpe9c3eed80` | 2 phases passed; 0 failed/skipped | [Summary](knowledge/summary.json), [commands](knowledge/commands.json), [before restart](knowledge/before-restart.tap), [after restart](knowledge/after-restart.tap), [source manifests](knowledge/source-fixtures.json) |
| Receipt regression `mxl9hd4d50bee8ae` | 5 tests passed; 0 failed/skipped | [Summary](receipts/summary.json), [commands](receipts/commands.json), [test output](receipts/api-tests.json) |
| Earlier attempt `mxl9ceto05cd406f` | Failed test constructor scope; cleaned | [Retained summary](failed-attempt/knowledge-summary.json) |

Run from the repository with Node 22:

```sh
node tests/knowledge-mysql.mjs --run
node tests/governed-receipt-mysql.mjs --run --bridge-network
```

The captured execution used installed Node 22.24.0. Raw command records retain that binary path, exact source hashes, worktree observations, immutable image digest, loopback ports and resource identities. [SHA256SUMS](SHA256SUMS) covers the copied evidence artifacts.

Verified boundaries:

- Real MySQL 8.4.13/InnoDB, full migrations 0001–0009 applied/reapplied with 50 statements each. Knowledge rollback after a real INSERT, concurrent replay, lost-COMMIT-acknowledgement re-observation, queue retry/lease fencing, source isolation and denied authority all passed.
- Actual Platform app composition, current-authority checks, public 29-tool MCP SDK and Workbench clients shared the durable read path. Actual Chromium exercised frozen-plan review/approval, independent readback, fresh projection, recovery without redispatch, Knowledge update/Refresh, and revoked-membership/unauthorized-tenant clearing. The synthetic provider map recorded exactly one active-to-suspended mutation and one independent read.
- A signed synthetic GitHub push reached the actual ingress route and durable queue. Invalid signatures were rejected, duplicate overlap deduplicated, revocation/deletion suppressed reads, and a persisted pending job resumed after an orderly MySQL restart and a new Node process. All six Knowledge tables were unchanged across restart before the job resumed. Post-restart parity used the typed Workbench client and MCP SDK; Chromium ran before restart.
- Receipt regression preserved legacy onboarding data/FK, enforced scoped constraints, verified transaction rollback/partial-DDL recovery and old-adapter rollback boundaries, then retained 5 receipts, 11 journal events and 8 memory events across restart.

Limits: JWT issuer/current membership/approval authority, provider and webhook sender were explicit local synthetic fixtures. No live identity, OAuth, provider operation, GitHub-delivered webhook or external CI runner was verified. Backfill covered one allowlisted fixture Markdown path at repository head `073fdfd122323a63e11cc72ef6b08d809e9d6b2b` over 36 first-parent positions, plus five separate synthetic local Git commits. This is not full historical coverage. Failure boundaries were injected and restart was orderly; no HA, power-loss or exactly-once guarantee. Later unrelated frontend/CI/doc changes are outside the captured proof.

Each attempt used a fresh labelled container, network and volume on the existing managed Docker daemon, cached pinned official image with `--pull=never`, generated private fixture credentials and a dynamic `127.0.0.1` port. The bridge had no Docker egress restriction. The server's RSA public key was pinned; public-key retrieval was disabled. No TLS claim. Copied artifacts were reviewed for PEM keys, JWTs, bearer/database credentials and token material; none are present. Public-key SHA256 digests and deleted temporary-file paths are retained as provenance.

All three attempts removed their exact resources and temporary credential directories. The [independent read-only cleanup audit](native-cleanup-audit.json) confirms all nine containers/networks/volumes are absent. No Docker action was needed to package these artifacts.
