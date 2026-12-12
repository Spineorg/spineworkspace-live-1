# ADR-2026-12-12-02: Kimi host environment and host connector

**Status:** Accepted; bounded host observation verified. Production tenant activation remains separately gated.
**Date:** 2026-12-12

## Decision

Kimi is registered as an AI host and host connector. Its existing tool connections are reused through host-controlled OAuth custody rather than copied into Spine or recreated as new provider integrations.

The observation route is `POST /api/ingestion/kimi-observation`. Each observation carries provider identity, provider object ID, title, body, source revision, deterministic plan hash, evidence references, and readback state. Observations enter pending governed review and never write directly to canonical truth.

## Verification

A synthetic GitHub document was created on branch `kimi-host-observation-ae016851` and independently read back through Kimi's existing GitHub connection.

- Source revision: `kimi-host-observation-ae016851:docs/host-tests/kimi-workbench-fixture.md`
- Observation plan: `sha256:8f8e70368072ebcd1d17ac27bd58cf7830e7543a0bf8e64b563d8035d82a5c80`
- Independent blob readback: `43b0b6df1d0e90f9222e06032c537ff9dfdb8646`
- Commit: `42831dfe4ec40ae140f55ceee4ad445b5254307a`
- Workbench state: `pending_governed_review`
- Workbench revision: 5
- Canonical write: `not_permitted`

The same object was then verified in the Workbench UI with its exact body and readback evidence.

## Boundaries

- Host authorization denial is terminal and cannot trigger fallback to a native or managed-provider credential route.
- No provider credential enters Spine, a URL, a log, or a client response.
- Host evidence is not canonical truth and does not imply production tenant activation.
- The public 29-tool MCP contract is unchanged.
