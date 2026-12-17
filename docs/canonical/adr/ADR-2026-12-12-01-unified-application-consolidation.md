# ADR-2026-12-12-01: One canonical operations application with compatibility projections

> **Amended 2026-12-13:** Workbench moved to `packages/workbench-ui` as a portable package under [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md). `apps/workbench` paths below are historical. The portable artifact's source is the standalone application; the thin-wrapper clause of decision 2 is superseded for that artifact by [ADR-2026-12-13-03](ADR-2026-12-13-03-portable-workbench-source.md).

**Status:** Accepted; source architecture only. Production publication and live-provider activation remain separately gated.
**Amended by:** [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) for application topology: Marketing, Platform, and Docs are the three applications, and Workbench is a portable surface.
**Date:** 2026-12-12

## Context

Multiple coding sessions produced separate repositories, worktrees, standalone applications, recovered services, QA evidence, and generated artifacts. Copying them into one directory would create framework conflicts and duplicate implementations rather than a working platform.

## Decision

1. `apps/platform` is the single operations application. Workbench and Customer Zero are embedded implementations owned by `apps/platform/src/workbench`.
2. `apps/workbench` is a thin compatibility wrapper with re-exports, not a second implementation or backend.
3. `apps/platform/src/work-dashboard/data.ts` is the single business/work dashboard data source. Platform and Marketing render independent projections of that source.
4. Recovered Node and Cloudflare Worker services remain in the monorepo. The Python `spine-guide` runs only as a declared Python/container service and is not forced into the JavaScript frontend build.
5. Architecture decisions are preserved in `config/architecture/decision-register.json` with evidence paths and invariants. They are not inferred from transient conversations.
6. Superseded worktrees and generated artifacts are preserved in a structured archive, never included in the runtime bundle.

## Consequences

- One build and one operations entry point can be tested without abandoning existing contracts.
- Compatibility destinations do not create another canonical memory, identity, integration, or execution backend.
- The 29-tool public MCP contract and the Four Hard Walls remain unchanged.
- Host-first capability reuse, organization-wide Base Spine Schema, governed execution, and multimodal Fabric remain mandatory.
- Source verification does not prove production deployment, live OAuth, provider execution, payment collection, or canonical reconciliation.

## Evidence

- `apps/platform/src/App.tsx`
- `apps/platform/src/workbench`
- `apps/platform/src/work-dashboard`
- `apps/workbench/src/App.tsx`
- `config/architecture/decision-register.json`
- `docs/PLATFORM_INTEGRATION.md`
- `tests/consolidation.test.mjs`
