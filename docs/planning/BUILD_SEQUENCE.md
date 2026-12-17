# Build sequence — bottom to top

**Status:** Binding. Approved 2026-12-13.
**Rules:** Contracts first. Control plane second. Memory third. Intelligence fourth. Experiences last.
**Authority:** [ADR-2026-12-13-02](../canonical/adr/ADR-2026-12-13-02-continuity-bridge-runtime-flow.md) and the [decision register](../../config/architecture/decision-register.json).

A phase starts only when the previous phase's proof passes. An interface existing is not proof.

This is the engineering dependency order. The [Customer Zero user journey](USER_JOURNEY.md) describes what people do and what they see once those capabilities work.

## Phases

| Phase | Build | Proven before moving up |
|---|---|---|
| **0. Architecture and contracts** | Reconcile recovered schema assets into one canonical registry. Define the organization-wide Base Spine Schema, record envelope, evidence states, tenant scope, API/event/MCP contracts and capability registry. | A newly created organization starts from the invariant base; a member added later resolves the current evolved version. Two apps cannot describe the same record differently. |
| **1. Identity and control plane** | One Auth, tenant/workspace/principal resolution, deny-wins policy, service and runner registries | Tenant A cannot reach Tenant B by ID, token, host or projection |
| **2. Service Management surface** | Services, Workers, runners, topology, health, Cloudflare inventory, plan/receipt history | Independent preview with real inventory, probes and API readback |
| **3. Connectivity and capabilities** | Host discovery of already-connected tools, host connectors, managed providers, native fallbacks, capability resolver, connection projections | The host's existing tool is discovered and reused without a new integration or credential copy |
| **4. Continuity Bridge and Schema AI** | Discovery, extraction, semantic alignment, additive versioning, sync/webhooks, normalization, hydration and provenance. Mapping Studio handles customized integrations and exceptions. | Host data becomes a validated revision without manual field mapping. Protected fields, other namespaces and destructive changes cannot be overwritten by automatic mapping. |
| **5. Memory and runtime fabric** | D1/Postgres, R2, Durable Objects, KV, Queues, Workflows, Vectorize, retention and revisions | A record, artifact and memory item persist and are retrievable with exact revision and evidence |
| **6. Business context and projections** | Entity360, relationships, admin-only KPI mapping, coverage-based KPI eligibility, deterministic evaluation and role projections | Admin configures required mappings. CRM and billing coverage activate eligible KPIs from approved definitions. Missing evidence stays visible as a non-success state. |
| **7. models.dev and agent runtime** | Model catalog, routes, gateway, Twin coordinator, domain and specialized agents, skill registry, real agent runs | A Twin run delegates to a domain and a specialized agent; the run is scoped, retrievable, and an agent cannot approve its own act |
| **8. Agentic Home surface** | Twin, domain and specialized agents, models, skills, workflows, memory, tools, evaluations, artifacts, shared sessions | It consumes the one agent registry and runtime without duplicating them |
| **9. Integrations and MCP federation** | Spine Network MCP, IW Continuity MCP, host-to-host routing, approved execution and reconciliation | Host A uses Host B's capability without credential transfer, followed by readback |
| **10. Workbench and solutions** | Adaptive Workbench, Account Success, Business Ops, Personal Ops, role/domain projections | The same canonical entity and KPI appear correctly for two different roles |
| **11. Commercial and production readiness** | Onboarding, billing, entitlements, migrations, observability, RLS, security, recovery, release gates | Customer Zero completes the full operating loop before external production activation |

Service Management and Agentic Home are distinct Platform surfaces. The three customer product apps are Marketing, Platform, and Workspace; Workspace currently runs from the portable Workbench UI package. Docs remains a separate supporting site. See [ADR-2026-12-15-01](../canonical/adr/ADR-2026-12-15-01-marketing-first-three-app-journey.md). Whether Service Management or Agentic Home become independently deployable is a separate decision.

## Recovery before implementation

The integration branch recovers the original schema and Bridge assets before adding features:

- `packages/spine-schema/src/`: `adaptive-schema-manager.ts` protects the base and additive namespaces; `canonical-object-inventory.ts` defines the canonical objects; `kpi.ts`, `kpi-families.ts`, `business-domain-coverage.ts` and `kpi-evaluator.ts` connect coverage, metrics and deterministic evaluation.
- `services/schema-ai/src/`: `schema-versions.ts` provides organization versioning; `normalizer.ts` carries semantic alignment, bridge keys, confidence and loss warnings. Reconcile these with `services/pipeline`, `services/loader`, `services/normalizer` and `services/continuity` on the shared Bridge path.
- Reuse the canonical definitions in `packages/capability` and `packages/projection-engine` for host resolution and authorized projections. Resolve overlaps with `universalBaseSchema` and Mapping Studio at their existing callers before replacing any definition.

Recovered source and component tests establish what is available to integrate. The [user journey](USER_JOURNEY.md) defines the end-to-end evidence still needed.

## Bridge acceptance cycle

```text
Host A requests Host B's existing provider capability
→ Spine validates the tenant, principal, resource, purpose, grant and policy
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
