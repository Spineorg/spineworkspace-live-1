---
name: spine-ingestion
description: Build, audit, and troubleshoot current Spine host ingestion, tenant connector bindings, provider mappings, normalization with lineage, synchronization evidence, and data-quality checks. Use for connector activation, host sync, schema mapping, deduplication, replay, provenance, or connector readback.
---

# Spine ingestion

## Boundaries

- Keep available, installed, bound, enabled, healthy, authorized, and executable states separate.
- Resolve every host read through a persisted tenant-owned binding in the authenticated tenant/workspace. Cross-tenant binding resolution must fail closed.
- Treat provider data as source evidence until validation and governed normalization complete.
- Preserve the Four Hard Walls and tenant/workspace isolation. Never let model output write canonical records directly.
- Keep the public explanation outcome-focused; do not expose private normalization or canonicalization mechanisms in public material.

## Current flow

1. Verify the binding lifecycle and transport before reading the provider through the authorized MCP Gateway or development fixture.
2. Validate the host record, retain provider/connection/source-record provenance and observation time, and classify the resulting Fabric record.
3. Suppress duplicate provider events through the sync journal before appending memory or triggering outbound work.
4. Append the source event with evidence, correlation ID, and plan/reference metadata; preserve append-only history.
5. Refresh the organization projection and verify the same connector states, source coverage, Account 360, and revision appear in Workbench.
6. Stage mapping, suspension, or lifecycle changes as hash-bound proposals when approval is required.

## Evidence

Report provider ID, connection ID, source record ID, source revision or cursor where available, normalized and rejected counts, correlation ID, duplicate-prevention state, dispatch state, memory revision, and independent readback state. Distinguish sample, observed, executed, and reconciled data. A successful host read is not proof of an outbound provider write.
