# ADR-2026-12-13-05: One canonical Customer Zero identity

**Status:** Proposed. Recovering this proposal does not authorize a scope change or a data migration.
**Original date:** 2026-12-13
**Related decisions:** `data-plane-split`, `four-hard-walls`, `one-home-per-record`.

## Context

Customer Zero's synthetic preview and operational contexts derive their tenant and workspace from different sources. A preview identifier cannot grant membership in a live workspace. The exact live scope must be confirmed against the verified One Auth issuer and the owning membership store before changing defaults.

## Proposed decision

1. Declare one canonical Customer Zero scope from the verified identity plane. Derive runtime configuration and onboarding from it rather than combining identifiers from different sources.
2. Authorize requests through current workspace membership and policy. Runtime profiles and fixture labels do not grant access; legacy aliases must not satisfy authorization.
3. Keep synthetic fixtures identifiable by evidence state and isolated from shared production writes. Preserve historical migration records.

## Evidence required before implementation

- Verify the issued tenant and workspace claims match membership in the owning database.
- Inventory fixture, profile and connector references, then show that changing the configuration cannot affect another workspace.
- Demonstrate that prior identifiers do not grant access and that synthetic preview data cannot be promoted automatically.
