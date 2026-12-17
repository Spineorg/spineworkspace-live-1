# Build sequence — bottom to top

**Status:** Binding. Approved 2026-12-13.
**Rules:** Contracts first. Control plane second. Memory third. Intelligence fourth. Experiences last.
**Authority:** [ADR-2026-12-13-02](../canonical/adr/ADR-2026-12-13-02-continuity-bridge-runtime-flow.md) and the [decision register](../../config/architecture/decision-register.json).

A phase starts only when the previous phase's proof passes. An interface existing is not proof.

## Phases

| Phase | Build | Proven before moving up |
|---|---|---|
| **0. Architecture and contracts** | Repository boundaries, Base Spine Schema, universal envelope, evidence states, tenant scope, API/event/MCP contracts, capability registry | Two apps cannot describe the same service, record, model or execution differently |
| **1. Identity and control plane** | One Auth, tenant/workspace/principal resolution, deny-wins policy, service and runner registries | Tenant A cannot reach Tenant B by ID, token, host or projection |
| **2. Service Management surface** | Services, Workers, runners, topology, health, Cloudflare inventory, plan/receipt history | Independent preview with real inventory, probes and API readback |
| **3. Connectivity and capabilities** | Host discovery of already-connected tools, host connectors, managed providers, native fallbacks, capability resolver, connection projections | The host's existing tool is discovered and reused without a new integration or credential copy |
| **4. Continuity Bridge and Schema AI** | Discovery, Schema AI, automatic mapping, sync/webhooks, change capture, normalization, hydration, provenance | Host data becomes a validated canonical revision without manual field mapping |
| **5. Memory and runtime fabric** | D1/Postgres, R2, Durable Objects, KV, Queues, Workflows, Vectorize, retention and revisions | A record, artifact and memory item persist and are retrievable with exact revision and evidence |
| **6. Business context and projections** | Entity360, relationships, KPI dependencies, deterministic evaluation, role projections | New valid coverage activates applicable KPIs automatically; no user KPI mapping |
| **7. models.dev and agent runtime** | Model catalog, routes, gateway, Twin coordinator, domain and specialized agents, skill registry, real agent runs | A Twin run delegates to a domain and a specialized agent; the run is scoped, retrievable, and an agent cannot approve its own act |
| **8. Agentic Home surface** | Twin, domain and specialized agents, models, skills, workflows, memory, tools, evaluations, artifacts, shared sessions | It consumes the one agent registry and runtime without duplicating them |
| **9. Integrations and MCP federation** | Spine Network MCP, IW Continuity MCP, host-to-host routing, approved execution and reconciliation | Host A uses Host B's capability without credential transfer, followed by readback |
| **10. Workbench and solutions** | Adaptive Workbench, Account Success, Business Ops, Personal Ops, role/domain projections | The same canonical entity and KPI appear correctly for two different roles |
| **11. Commercial and production readiness** | Onboarding, billing, entitlements, migrations, observability, RLS, security, recovery, release gates | Customer Zero completes the full operating loop before external production activation |

Service Management and Agentic Home are distinct Platform surfaces. The three customer product apps are Marketing, Platform, and Workspace; Workspace currently runs from the portable Workbench UI package. Docs remains a separate supporting site. See [ADR-2026-12-15-01](../canonical/adr/ADR-2026-12-15-01-marketing-first-three-app-journey.md). Whether Service Management or Agentic Home become independently deployable is a separate decision.

## End-to-end acceptance

The platform is coherent only when this path works with evidence at each step:

```text
Discover the host and its already-connected tools
→ Create or resolve the organization
→ Base Spine Schema
→ Consent and bind the existing capability by reference
→ Reuse an existing provider capability
→ AI extracts and aligns automatically
→ Canonical record and revision persist
→ Applicable KPIs activate automatically
→ Agentic task returns a real model response
→ Cross-host action receives human approval
→ Owning host executes
→ Independent provider readback reconciles
→ Workbench projects the outcome by role
→ Continuity preserves the evidence for the next session
```

## Bridge acceptance cycle

```text
Host A uses Host B's existing provider capability
→ Bridge captures and normalizes the result
→ Adaptive Spine gains validated context
→ Applicable KPIs update
→ IW Continuity returns an authorized projection
→ An approved action executes through Host B
→ Independent readback reconciles
→ Bridge refreshes the Spine and projections
→ Eligible memory enters the continuity engine
→ Revocation closes the capability route
```

## Current position

Phase 0 contracts and Phase 1 identity exist in the repository and pass their tests. Phase 4's assets exist under `pipeline`, `continuity`, `normalizer`, `loader`, `gateway`, `spine-schema`, `capability` and the projection registry, but they have not been proven as one Bridge runtime. The next implementation work is the Postgres baseline and the Bridge loop proof, in that order.
