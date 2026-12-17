# ADR-2026-12-17-01: KPI mapping requires administrator authority

- **Status:** Accepted.
- **Date:** 2026-12-17.
- **Decision:** KPI mapping is an administrator operation.

- Only an interactive user with a current `admin` membership in the active workspace can open the KPI Mapper, edit associated thresholds or run a KPI mapping preview. The API rechecks current authority; client roles, sample sessions and cached UI state do not grant access.
- The KPI catalog and ordinary field mapping remain available through their existing access paths. Users consume authorized KPI results without having to configure KPI mappings during onboarding.
- Schema AI can continue normal connector field alignment and the runtime evaluates eligible KPI definitions deterministically. Automatic extraction and evaluation do not grant authority to create or change a KPI mapping.
- Mapping Studio currently saves local drafts and returns synthetic previews. A future publish endpoint must enforce the same admin gate and the existing governance policy before any canonical change.
