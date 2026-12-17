# ADR-2026-12-13-03: The portable Workbench is sourced from the standalone application

**Status:** Accepted; source architecture only. Deployment, live projections and provider execution remain separately gated.
**Date:** 2026-12-13
**Decider:** Founder direction (2026-12-13): the Workbench is taken from the standalone application at `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`, not from the old `spineworkspace-live` UI.
**Amends:** the Workbench clause of [ADR-2026-12-12-01](ADR-2026-12-12-01-unified-application-consolidation.md) and its 2026-12-13 amendment.
**Related:** [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) (three applications; Workbench is a portable surface).

## Context

The consolidation decision made `apps/platform/src/workbench` the single Workbench implementation and `packages/workbench-ui` a thin re-export wrapper. Recovery then established that the maintained standalone Workbench application lives in `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`, while the old `spineworkspace-live` UI is explicitly not to be recovered.

The standalone application and the Platform-embedded implementation share one lineage but have diverged: the Platform copy adds `KnowledgePanel` and projection-scope cancellation; the standalone copy carries its own `TwinActions`, auth, memory and Customer Zero composition.

## Decision

1. `packages/workbench-ui` is the portable Workbench surface and carries the standalone application's source: `App`, `CustomerZeroWorkspace`, `TwinActions`, `auth`, `customer-zero`, `data`, `memory`, `index.css`, `main`.
2. The portable Workbench does not import `apps/platform` source. It is built and deployed as a host-neutral artifact against the Platform Gateway contracts.
3. `apps/platform/src/workbench` remains the console-embedded Workbench route of the Platform application.
4. The "thin compatibility wrapper" clause of ADR-2026-12-12-01 is superseded for the portable artifact. The single-operations-application rule, one identity, one memory, one governance path and one backend remain in force.
5. Until the Platform route delegates to the portable artifact, the two copies must share the same external contracts (Gateway endpoints, organization-memory types, Clerk session shape). Divergence in those contracts is a defect.

## Consequences

- The portable Workbench builds and deploys independently to Cloudflare Pages, Netlify, Replit, Lovable or a local host with only `VITE_PLATFORM_API_URL` and `VITE_CLERK_PUBLISHABLE_KEY`.
- Two UI snapshots exist temporarily. They are not two backends, two identities or two memory stores; parity of contracts is tested.
- `tests/consolidation.test.mjs` asserts the portable Workbench is standalone and that the Platform keeps its embedded implementation.

## Evidence

- `packages/workbench-ui/src/App.tsx`
- `packages/workbench-ui/src/main.tsx`
- `apps/platform/src/workbench/WorkbenchApp.tsx`
- `apps/platform/src/App.tsx`
- `tests/consolidation.test.mjs`
- `config/architecture/decision-register.json`
