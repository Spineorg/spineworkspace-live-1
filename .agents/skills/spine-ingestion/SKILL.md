---
name: spine-ingestion
description: Build, audit, and troubleshoot Spine connector ingestion, provider mappings, normalization routes, synchronization evidence, and data-quality checks. Use for connector activation, sync pipelines, schema mapping, deduplication, replay, provenance, or connector readback.
---

# Spine ingestion

## Boundaries

- Keep available, installed, bound, enabled, healthy, authorized, and executable states separate.
- Treat provider data as source evidence until validation and governed normalization complete.
- Preserve the Four Hard Walls and tenant/workspace isolation. Never let model output write canonical records directly.

## Workflow

1. Verify the authenticated tenant, workspace, connection, and runtime binding before reading provider data.
2. Trace the route through Analyze, Classify, Filter, Refine, Extract, Validate, Sanity, and Normalize.
3. Require idempotency keys, source cursors, schema versions, provenance, and deterministic replay behavior.
4. Quarantine invalid or conflicting records with explicit reasons; do not silently coerce or discard them.
5. Compare normalized output with independent source readback before reporting reconciliation.
6. Stage mapping or lifecycle changes as hash-bound proposals when approval is required.

## Evidence

Report source revision, sync cursor, normalized record count, rejected count, correlation ID, dispatch state, and readback state. Distinguish sample, observed, executed, and reconciled data.
