# ADR-2026-12-18-03: Access through API, MCP, the MCP registry, host capabilities and Spine

**Status:** Accepted. Founder rule of 18 December 2026. This record declares the rule and lists where the code does not yet follow it. It changes no runtime code, registry entry or public tool.
**Date:** 2026-12-18
**Decider:** Founder: "One important fundamental: we won't be using only API calls. We should use API, MCP, the MCP registry, and also the capabilities of the host." Follow-up the same day: "also from the spine call". Point 5 records the interpretation of that follow-up as stated on 18 December 2026. The founder did not choose among alternative readings, so point 5 may be amended without changing points 1 to 4.
**Builds on:** `host-first-capability-reuse` and `cross-host-capability-federation`. Neither is superseded.
**Related:** [ADR-2026-12-18-02](ADR-2026-12-18-02-one-home-per-record.md) (rule 4 reads a record through its owning service's API or MCP tools); [ADR-2026-12-18-01](ADR-2026-12-18-01-spine-fabric-storage-identity-agent-runtime.md) (proposed; applies this rule to retrieval, Composio and agents).

## Decision

1. **No capability is reachable through API calls only.** Every Spine capability is offered both as an API and as MCP tools, and is discoverable through the MCP registry: `config/mcp/registry.json` and the registries it references (`config/capabilities/mcp-global.json`, `packages/capability/src/unified-mcp-registry.ts`, `config/capabilities/agent-clients.json` and `plugins/registry.json`).
2. **Resolution keeps the accepted host-first order.**
   1. First, the capability the AI host already has connected: its own connectors, apps and MCP servers.
   2. Then MCP servers found through the MCP registry: the Spine MCP pool, provider MCP servers, and managed providers such as Composio reached through the pool.
   3. Then a native adapter that calls the provider API.
3. **Discovery is not eligibility.** The registry invariant `discoveryIsNotEligibility` stands. Policy, current membership and the ConnectionBinding decide what may run.
4. **Capability reuse is not credential reuse.** The host keeps its OAuth grants and connections. Spine copies no credential.
5. **Capabilities are also reachable through Spine itself.** A host or agent may call Spine through:
   - the Spine Network MCP's public tools (`services/mcp-connector/contracts/public-tools.json`, for example `get_relevant_knowledge`, `ask_twin`, `prepare_action`, `approve_action` and `store_in_spine`);
   - the Spine API;
   - the Spine Network MCP stdio package for terminals and scripts (registry entry `iw-spine-network-stdio`, `packages/spine-network`).

   Spine resolves such a request in the same host-first order: a capability the organization already holds through a host, then MCP servers from the registry, then a native API adapter. The same policy, membership and ConnectionBinding checks apply. A call through Spine never bypasses governed execution: a write still needs the frozen approval, execution, independent readback and receipt.

This record does not make call recordings or transcripts a data source.

## How this fits the accepted decisions

- `host-first-capability-reuse` orders host-controlled, managed provider, native adapter. Point 2 names registry MCP servers as the second rung, and managed providers sit inside that rung.
- `cross-host-capability-federation` keeps the 29-tool public MCP contract unchanged. This record reads point 1 as satisfied by MCP servers listed in the registry: internal, engineering and tenant-pool servers as well as the public edge. It does not add tools to the public contract. Changing the public 29 still needs its own decision. This reading is open item AQ-1 below.
- `packages/capability/src/resolver.ts` already orders host, Spine-canonical, managed provider, native and Spine-cache sources, and treats an authorization denial as terminal. The Spine-canonical and Spine-cache rungs match point 5 (Spine answering from its own context). The cache rung is subject to ADR-2026-12-18-02 rule 3.

## Open items

- **AQ-1.** Confirm that point 1 is met through registry-listed MCP servers without changing the 29-tool public contract.
- **AQ-2.** Some operations are deliberately limited to an interactive human session. KPI mapping is admin-only under `admin-only-kpi-mapping`. Point 5 does not open such an operation to hosts or agents. Confirm whether these operations are exempt from point 1 or are exposed as MCP tools that require an interactive session.
- **AQ-3.** The registry carries no resolution order of its own. Whether the order is declared in `config/mcp/registry.json` or only in `packages/capability/src/resolver.ts` and `services/mcp-pool/src/registrations.ts` (which names the stages `host_native`, `spine_canonical`, `managed_live` and `spine_cache`) is not decided.

## Where the code does not yet follow the rule

These are recorded as pending evidence on `access-through-api-mcp-registry-and-host`.

- **Capabilities with no MCP tool found.** The following have no tool among the 29 public tools or among the tool names declared by `services/mcp-gateway`, `services/dev-mcp` and `services/provider-management-mcp`:
  - Mapping Studio catalog and preview (`/api/v1/mapping-studio/*`);
  - Service Management inventory and environment configuration (`trpc.platform.serviceManagement.inventory`, `trpc.platform.environment.configuration`);
  - onboarding plan freeze and first-owner provisioning;
  - organization-memory connector proposals (`POST /api/organization-memory/connectors`);
  - model delegation runs;
  - the Composio Connect Link flow (`/internal/composio/managed/:action`, reached only through the Gateway);
  - the Architecture Decision Center reads (`trpc.platform.architecture.*`).

  `services/integration-management-mcp`, `services/deployment-mcp` and `services/ai-provider-mcp` were not inventoried.
- **Capabilities a host cannot reach through Spine's public tools.** File and media reference ingestion, Composio binding and revocation, Mapping Studio, Service Management, onboarding provisioning and model delegation have no route through the 29 public tools.
- **Endpoints hardcoded instead of supplied by the registry:**
  - `services/mcp-pool/src/registrations.ts` (literal public MCP URL and One Auth issuer types);
  - `packages/connectors/src/mcp-pool.ts` (`SPINEWORKSPACE_MCP_URL`, `API_BASE_URL` literals);
  - `packages/spine-network/src/index.ts` (literal `authUrl`);
  - `apps/platform/src/flow/ConnectPages.tsx` (literal host configuration URL);
  - `services/gateway/src/lib/jwt.ts` (default issuer and audience literals);
  - `packages/config/src/client-env.ts` (default API URLs).

  Each repeats the registry's `publicEndpoint` or the One Auth issuer rather than reading them.

## Evidence

- `config/mcp/registry.json` declares the first-party servers, the public endpoint and the `discoveryIsNotEligibility` invariant.
- `config/hosts/host-adapters.json` lists the host adapters used to discover host capabilities.
- `plugins/registry.json` declares one Spine plugin per host.
- `packages/capability/src/resolver.ts` applies host-first precedence and treats authorization denial as terminal.
- `services/mcp-pool/src/registrations.ts` holds the tenant MCP pool registrations and resolution stages.
- `services/mcp-connector/contracts/public-tools.json` is the 29-tool public contract.
- `packages/spine-network` is the Spine Network MCP stdio package.

## Pending evidence

1. Every Platform capability is listed with its API route and its MCP tool, and each MCP tool is discoverable through the registry.
2. One request is observed resolving through each rung (host capability, registry MCP server, native adapter), and a denial on one rung is shown not to fall through.
3. One host request is observed reaching a capability through Spine's public tools under policy, membership and ConnectionBinding checks, with a governed write still requiring approval, readback and receipt.
4. Clients read endpoints from the registry or generated configuration instead of literals.
