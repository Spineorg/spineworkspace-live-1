# ADR-2026-12-19-01: Integration Fabric and the first proof, P-SPI-1

**Status:** Proposed. Awaiting founder acceptance. Declared only: nothing in this record is built, deployed, configured in a vendor account or observed.
**Date:** 2026-12-19
**Decider:** Founder. Source: the founder's instruction of 19 December 2026, given as spoken notes followed by a written build plan in the same message.
**Builds on (accepted):** `host-first-capability-reuse`, `cross-host-capability-federation`, `access-through-api-mcp-registry-and-host` ([ADR-2026-12-18-03](ADR-2026-12-18-03-access-through-api-mcp-registry-and-host.md)), `governed-execution-chain`, `continuity-bridge-runtime` and `one-home-per-record` ([ADR-2026-12-18-02](ADR-2026-12-18-02-one-home-per-record.md)).
**Related (proposed):** `composio-connector-adapter` ([ADR-2026-12-18-01](ADR-2026-12-18-01-spine-fabric-storage-identity-agent-runtime.md)).
**Requirement:** REQ-026 in [`config/architecture/requirement-register.json`](../../../config/architecture/requirement-register.json).

## Context

The founder's spoken notes: agents and tools are becoming autonomous, so the Discovery Agent and a configuration manager should form a complete integration fabric. It should discover tools and connections across the environments and platforms Spine has created, set them up, and make them work without manual configuration.

The written plan in the same message:

> The Marketplace is where you manage integrations; the Integration Fabric is what discovers, connects, and keeps them working. IDEs and agents keep one Spine Network connection. They don't get a new configuration every time a tool is added.

It continues with three steps (discover, configure, prove), a first release proof named P-SPI-1, and a scope rule: "automatic discovery and connection of one new capability, not another catalog or a fleet of agents that only recommend integrations."

## Proposed decision

1. **Roles.** The Marketplace is where integrations are managed. The Integration Fabric discovers them, connects them and keeps them working. Each IDE and agent keeps one Spine Network MCP connection (REQ-017) and needs no configuration change when a tool is added.
2. **The Discovery Agent finds what is available.** It checks approved environments, existing host capabilities, registered MCP servers and provider APIs. It identifies what each tool can do and matches the tool to an existing capability before proposing anything new.
3. **The Configuration Manager works out how to connect it.** It proposes the adapter, tenant and workspace, required scopes and data mapping. If a compatible connection is already authorized, it reuses it. If something is missing, it can draft the adapter or configuration and test it in Development. New consent, broader permissions and production activation still need approval.
4. **The Fabric proves a connection before making it available.** It runs one scoped read, validates the result against the source, records the evidence and then publishes the capability through the tenant MCP pool. After activation it monitors health, retries transient failures and stops access when the binding is revoked.
5. **Invariant.** An agent can discover a tool. It cannot grant itself permission to use it.
6. **Scope of the first build.** Automatic discovery and connection of one new capability. It is not another catalog, and not a fleet of agents that only recommend integrations.

## First release proof: P-SPI-1

Give the Discovery Agent one approved Development environment with a read-only tool Spine has not registered. Then:

1. It discovers the tool, proposes the connection and uses an existing authorized account.
2. Two hosts that are already connected read the same record. Neither needs an IDE configuration edit, a reinstall or a second provider consent.
3. When the binding is revoked, both calls fail, even if a host still displays the tool.
4. Customer Zero and External Customer stay untouched.

## How this relates to accepted decisions

| Point | Status |
|---|---|
| Discovery does not grant access (`discoveryIsNotEligibility` in [`config/mcp/registry.json`](../../../config/mcp/registry.json)) | Covered |
| Reuse an existing connection before proposing a new one; capability reuse is not credential reuse (`host-first-capability-reuse`) | Covered |
| One host uses a capability connected through another without a new provider integration (`cross-host-capability-federation`) | Covered |
| Plan, approval, readback and reconciliation (`governed-execution-chain`) | Covered |
| One home for each record, including connection bindings (`one-home-per-record`, item D-02) | Covered; not yet implemented |
| Scanning approved environments, host capabilities and registered MCP servers for unregistered tools | New |
| A Configuration Manager that proposes and reuses connections, and drafts adapters tested in Development | New |
| A proof gate: one validated scoped read and recorded evidence before publication to the tenant MCP pool | New |

## Current state in the repository

Observed in the code at `d4b1c8e`. These are declared implementations, not runtime evidence.

- [`discovery-agent.ts`](../../../services/iw-agent-runtime/src/agents/discovery-agent.ts) discovers the tenant's already-activated integrations (`tenant_integrations` checked against the permit envelope). It uses the catalog only for the "missing" lane. It does not scan environments, host capabilities or registered MCP servers for unregistered tools, and it does not match a tool to an existing capability.
- [`configuration-agent.ts`](../../../services/iw-agent-runtime/src/agents/configuration-agent.ts) compiles the Hermes Twin runtime profile. It does not configure connections.
- [`packages/capability/src/resolver.ts`](../../../packages/capability/src/resolver.ts) resolves a capability host-first, reusing an existing connection before proposing a new one. It is the natural core of the Configuration Manager.
- The tenant MCP pool Durable Object `TenantMcpPool` is named in `infra/cloudflare/wrangler.toml` and `infra/cloudflare/wrangler.sandbox.toml`, but has no implementation in this repository. [`services/mcp-pool/src/registrations.ts`](../../../services/mcp-pool/src/registrations.ts) holds static first-party registrations.
- `get_entity_detail` in [`continuity-bridge.ts`](../../../services/mcp-connector/src/continuity-bridge.ts) reads Spine's continuity store, not the provider.
- Connection bindings still have two homes, D1 and Neon (ADR-2026-12-18-02, item D-02). One revocation cannot yet be shown to close every route.

Runtime observations on 19 December 2026:

- Spine Network MCP sign-in had not completed in OpenCode.
- The last recorded end-to-end sign-in check ended with consent declined or expired.
- Spine held no live provider account. Customer Zero live-provider checks remain not observed.

## Placement in the build order

[`BUILD_SEQUENCE.md`](../../planning/BUILD_SEQUENCE.md) stays binding until the founder accepts or amends this record.

- P-SPI-1 is the phase 3 proof: the host's existing tool is discovered and reused without a new integration or credential copy.
- Its revocation check comes from phase 9 and the Bridge acceptance cycle ("Revocation closes the capability route").
- Under IF-2 option A, it is also the first slice of the Bridge loop proof. The build sequence's "Current position" lists that proof after the PostgreSQL baseline.
- It overlaps step 3 of the proposed order of proof in [`MASTER_PLAN.md` §11](../../planning/MASTER_PLAN.md): one read-only Composio binding.

## Open questions

- **IF-1. Which account counts as the existing authorized account?**
  - **Decided (founder, 2026-12-19): Option A.** An account Spine itself holds, connected once in Development before the test (for example, the read-only Composio binding from ADR-2026-12-18-01, step 3).
  - Option B (not selected for P-SPI-1): an account a host holds. Spine may not copy a host's credential, so every call would have to be routed through that host, which is phase 9 work.
- **IF-2. How do hosts read the record?**
  - **Decided (founder, 2026-12-19): Option A.** Through the existing `get_entity_detail`, after the Fabric stores the record with its source ID, revision, and source binding reference. The 29-tool public contract stays unchanged. Revocation also closes access to the stored copy.
  - Option B (not selected for P-SPI-1): a live read through a new public tool. This changes the 29-tool contract; see ADR-2026-12-18-03, AQ-1.
- **IF-3. Where do agent-drafted adapters and configuration land before they run in Development?** Open. Recommendation: as pull requests that a person reviews and merges.
- **IF-4. Which Development environment is approved?**
  - **Decided (founder, 2026-12-19):** Local Development stack first (fixture and local runtime proof), then publish live once the Cloudflare development Workers / Hyperdrive / deploy credential prerequisites are ready.
- **IF-5. Which read-only tool is the first candidate?** Open for the live publication step (local P-SPI-1 proof runs on a fixture unregistered read-only tool matching an existing semantic capability).

## Consequences

- Hosts stop accumulating per-tool configuration.
- Before P-SPI-1's revocation check can pass, D-02 must give connection bindings one home.
- The private Cloudflare MCP portal (`config/mcp/cloudflare-portal.json`) remains an internal entry point. It does not replace Spine workspace authorization or the tenant MCP pool.
