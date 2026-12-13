# ADR-2026-12-13-02: The Continuity Bridge is the Connect & Sync runtime

**Status:** Accepted.
**Date:** 2026-12-13
**Supersedes:** the implicit reading that the two MCP edges are the continuity runtime.
**Related:** [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) for runtime, topology and authority.

## Context

Earlier summaries described the platform as two MCP endpoints connected to a database. That loses the operating model: the product's continuity is produced by an internal runtime that discovers sources, aligns schemas, synchronizes and captures change, normalizes, hydrates canonical records, and refreshes projections. The MCP endpoints are edges on that flow.

The repository already carries the pieces under different names: `services/pipeline` (normalizer + Spine writer), `services/continuity` (memory assembly and continuity scopes), `services/normalizer`, `services/loader`, `services/gateway`, `packages/capability`, `packages/spine-schema`, `packages/projection-engine` and the continuity exchange tools in `services/mcp-connector`. Treated separately, they fragment again.

## Decision

1. **The Continuity Bridge is the platform's internal Connect & Sync runtime.** It joins identity and tenant scope, connector and host capability pools, discovery, Schema AI, sync and webhooks, change capture, normalization, Spine hydration, evidence and lineage, and projection refresh. It is not an MCP endpoint and not another connector.

2. **The MCP edges are edges.**
   - Spine Network MCP is the host-facing semantic capability federation and execution edge.
   - IW Continuity MCP is the host-facing authorized context and continuity projection edge.
   - Neither is the runtime that produces continuity.

3. **The architecture has three loops.**
   - **Inbound understanding:** host data → discovery → Schema AI alignment → sync/change capture → normalization → Adaptive Spine hydration → KPI coverage and context → authorized projections.
   - **Outbound action:** intent → capability resolution → owning host and scoped connection → proposal and plan hash → human approval → host-mediated execution → independent readback → reconciliation → Bridge capture and refresh.
   - **Institutional memory:** observations, decisions and executions → continuity intake → classification → evidence and confidence validation → governed promotion → personal/work/organization/AI boundaries → continuity graph and decay → richer context assembly.

4. **Build dependency is bottom-to-top.**
   ```text
   Base Spine Schema and canonical registries
   → Continuity Bridge contracts and runtime
   → Adaptive Spine and continuity engine
   → Context assembly, KPI evaluation and projection registry
   → Spine Network and IW Continuity MCP edges
   → Governed cross-host execution and reconciliation
   → Workbench, application and host experiences
   ```

5. **The named assets evolve together.** `pipeline`, `continuity`, `normalizer`, Schema AI, `loader`, `gateway`, `capability`, `spine-schema` and the projection registry are one runtime path. A change to one must name its effect on the others; a missing piece is recovered, not reimplemented beside the flow.

6. **Application surfaces do not change the deployable topology.** Service Management, Agentic Home and Workbench are distinct product surfaces that consume platform services. The three deployable applications remain Marketing, Platform and Docs (ADR-01); Service Management and Agentic Home are Platform surfaces until a separate decision makes them independently deployable, and Workbench remains the portable package.

7. **No loop claim without loop evidence.** Declared, observed, executed, read back and reconciled remain distinct. A component existing is not proof that the inbound or outbound loop ran.

## Consequences

- The build order in `docs/planning/BUILD_SEQUENCE.md` is binding. Later phases do not start because an interface exists; they start when the previous phase's proof passes.
- A new connector, normalizer or projection is reviewed against the Bridge path, not as an isolated service.
- Mapping Studio remains reserved for customized integration services; ordinary provider mapping is Schema AI's job.
- Cross-host execution must return through the Bridge so the verified outcome updates canonical context.

## Evidence

- `services/pipeline/src/index.ts` — consolidated normalizer and Spine writer.
- `services/continuity/src/continuity-assembler.ts` — scoped memory assembly.
- `services/mcp-connector/src/continuity-bridge.ts` — continuity exchange surface.
- `services/loader`, `services/normalizer`, `services/gateway`.
- `packages/spine-schema/src/index.ts` — adaptive schema and grounding.
- `packages/capability`, `packages/projection-engine`, `packages/workbench-config/src/projection-registry`.

## Pending evidence

- Recover and verify the pipeline, continuity, normalizer, Schema AI, loader, gateway, capability and projection assets as one runtime at an exact commit.
- Observe the inbound loop: host data becomes a normalized canonical revision with provenance.
- Observe the outbound loop: an approved cross-host action receives independent readback and refreshes a projection.
- Observe the institutional memory loop: governed promotion enters scoped memory and is later assembled.
- Record the end-to-end acceptance cycle in the decision register before any production claim.
