# SpineWorkspace Live

[Full project knowledge](docs/PROJECT_KNOWLEDGE.md) — architecture, journeys, runtime contracts, data model, deployment, secrets, release evidence, and production checklist.

Three independently releasable customer applications and their supporting microservices.

## Applications

- `apps/marketing` — Public Marketing site with Home, Platform, Workbench, Solutions, and Company experiences.
- `apps/platform` — Full dynamic Platform Console: onboarding, connections, compile-time and runtime bindings, context, Twin, governance, execution, readback, observability, and administration.
- `apps/workbench` — Independent role-aware Human Workbench with authorized domain projections and Application/Canvas modes.

The frontends do not share an application shell or own duplicate identity, integration, memory, MCP, or execution backends. Human Workbench is opened as a separate destination. Platform can be consumed independently, headlessly, through Workspace, supported AI hosts, or customer-built clients. Its Develop & Consume workflow includes SDK Manager, Schema Registry, Entity360, and searchable customer Documentation.

Spine is living memory: an organization profile plus append-only connector events. Every event receives a new revision and deterministic plan hash. Platform derives the role-aware Workbench projection from that history, including objectives, authorized domains, connector states, recent events, and source coverage. Host-authorized connectors feed a deduplicated ingestion pipeline with provenance, while governed actions use frozen plans, provider execution, independent readback, and projection refresh. Replit setup is included through `.replit`, `replit.nix`, `replit.md`, and the `spine-workspace` project Skill, with separate MySQL and Replit PostgreSQL adapters.

## Runtime and infrastructure packages

- `packages/runtime-profiles` — Development, Customer Zero, and External Customer runtime contracts, release channels, evidence requirements, and deployment manifests.
- `packages/database` — Development and production MySQL schemas, idempotent migration and seed scripts, tenant/workspace/principal/binding/evidence/onboarding/execution/audit/model-route/agent-run records.
- `packages/models.dev` — Admitted provider catalog, model routing, budgets, fallbacks, and explicit unconfigured states.
- `packages/agents` — Twelve scoped agents bound to the ratified 29-tool MCP contract, explicit Platform routes and governed operations, read-only runs, autonomy/tool-scope enforcement, and full-hash frozen proposals. No agent can self-approve.
- `packages/integrations` — Expanded connector registry, independent installation/binding/health/authorization/readback gates, and explicit Customer Zero fixture adapters that cannot contact or mutate providers.
- `packages/mapping-studio` — Category contracts, reusable traits, provider bindings, canonical schemas, typed mapping previews, KPI evaluation, and tenant-scoped mapping plans.
- `packages/spine-fabric` — Multimodal context and evidence plane: canonical identity links, entity relationships, memory layers, evidence planes, trust/drift states, revision history, SQL/JSONB/object-storage/graph/projection planes, and document/file/image/media/JSON manifests.
- `packages/observability` — Declared, observed, executed, reconciled, unavailable, and stale evidence states with correlation traces.
- `packages/secrets` — Least-privilege Infisical retrieval and runtime bindings for One Auth, database, GitHub, DigitalOcean, Composio, Cloudflare, and model providers. Secret values remain outside source control.

Deployment and release infrastructure is included for Docker development, production Docker, Cloudflare, AWS Fargate/RDS, DigitalOcean App Platform/Droplets, Composio-managed integrations, and self-hosted Caddy routing. CI verifies the stack, runtime contracts, and release drift. `release/` contains profile-specific release manifests and a CycloneDX SBOM. See `DEPLOYMENT.md` for runtime setup and publication steps.

## Microservices

- `services/gateway` — Public catalog observation and service readiness.
- `services/one-auth` — Identity discovery and unauthenticated session boundary.
- `services/marketplace` — Compiled profile-binding projections.
- `services/mcp-pool` — Tenant MCP Pool lifecycle and execution boundary.
- `services/mcp-connector` — Authenticated Spine Network JSON-RPC/HTTP runtime with the ratified 29 public tools, scoped receipts, cancellation, and governed action proposals. Internal skills and the Continuity Bridge are not publicly exposed.
- `services/spine-fabric` — Shared multimodal Fabric projection for canonical records, relationships, memory/evidence planes, revision history, and manifest-only synthetic artifact references. It is not a SQL-only ledger.
- `services/execution` — Frozen-plan approval, execution, independent readback, and reconciliation.
- `services/payment-gateway` — Provider-neutral billing proxy on port 4108, forwarding authenticated workspace operations and raw signed Razorpay/Stripe webhooks to Platform without local payment state.

Every service distinguishes declared configuration from observed runtime health. No service treats a declaration, catalog listing, installation, approval, or provider response as a verified business outcome.

## Shared contracts

- `contracts/role-domains.ts` — Existing domain views and role-to-domain authorization mapping used by Platform handoff and the independent Workbench.
- `contracts/customer-zero.ts` and `contracts/customer-zero-blueprint.ts` — Reusable Customer Zero profile, 19-family Universal Base Schema, connector/domain traceability, workflows, syncs, automations, skills, acceptance, and handover contracts.
- `contracts/customer-zero-fixtures.ts` — Deterministic, relationship-validated synthetic organization with 25 accounts, 100 contacts, 40 opportunities, 15 projects, 150 tasks, 50 tickets, 30 invoices, 200 communications, 100 documents, 25 objectives, 50 KPIs, and 30 signals.
- `contracts/spine-fabric.ts` — Fabric memory, evidence, identity, artifact, storage-plane, trust, drift, and hard-boundary types.
- `apps/platform/contracts/billing.ts` — Provider-neutral customer, subscription, invoice, collection, entitlement, event-evidence, and reconciliation contracts. Razorpay is the default hosted-subscription route; Stripe is optional. No public price is inferred.
- `apps/platform/contracts/platform.ts` — Binding, observation, and onboarding types.
- `apps/platform/contracts/marketplace-bindings/` — Revision-pinned compile-time artifacts and shared runtime evaluator.

## Role-to-domain mapping

- Founder / Executive: all 18 domain registries.
- CTO / Integration Architect: engineering, technical-account-success, operations, business-intelligence, ops.
- Platform Administrator: ops, knowledge-management, book-of-records, business-intelligence.
- Customer Success Manager: account-success, cs, support, sales.
- Developer: engineering, product, operations, business-intelligence.
- Team Member: ops, cs.

Application and Canvas modes render the same records and onboarding objectives. Onboarding follows Organization → Business → Connect → Activate. Product, service, and hybrid organizations produce different KPI projections.

## Customer Zero activation

`apps/workbench` exposes `#/customer-zero`, a Founder Workspace and Agentic Home for Spine InnovTech Private Limited. It consumes the shared Platform activation contract rather than maintaining a separate organization runtime.

- All 18 domains have schema, data, UI, Twin, workflow, and sync coverage: 108 fixture-verified checks out of 126 total checks.
- The remaining 18 live-provider proof checks stay `not_observed`; `productionReady` remains false.
- Agentic Home registers 14 workflows, 10 sync plans, 14 automations, and 18 domain skills through the existing agent/Twin boundaries. Read-only runs complete only as fixture verification; proposals freeze for human approval.
- Acme Technologies links CRM, delivery, communications, support, finance, knowledge, engineering, and KPI records through one canonical Account 360.
- Spine Fabric exposes SQL, JSONB, object-storage, graph, revision-log, and projection-index planes. Artifact manifests are synthetic and `manifest_only`; no real provider upload or binary readback is claimed.
- Customer Zero organization profile/events remain isolated in the in-memory preview and explicit fixture activation path. Shared MySQL and PostgreSQL migrations do not install synthetic Customer Zero memory events or tenant authorization grants.

Local fixture API:

```bash
CUSTOMER_ZERO_PREVIEW=1 pnpm --filter @spineworkspace/platform dev
pnpm --filter @spineworkspace/workbench dev
```

Then open `http://localhost:3001/#/customer-zero`. API routes include `GET /api/customer-zero/activation`, `GET /api/customer-zero/fabric`, `GET /api/customer-zero/records`, `POST /api/customer-zero/runs`, `POST /api/customer-zero/objective`, and `GET /api/customer-zero/handover.csv`. Fixture access is refused in Replit deployment mode and when `CUSTOMER_ZERO_PREVIEW` is not enabled.

## Development

Requires Node.js 22+ and pnpm 9+.

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

Application-specific commands can also run from each app or service directory. Environment files and `node_modules` are excluded. Do not commit secrets, raw provider credentials, build outputs, or live tenant data.

## Authority boundaries

- One Auth and Platform own identity, membership, installation, authorization, activation, effective capability, execution, and verification.
- The marketplace owns discovery and distribution metadata, not installation or execution grants.
- Development, Customer Zero, and External Customer have separate compile-time discovery projections and runtime evidence requirements.
- AI and Triage never write directly to canonical truth. Consequential action requires a frozen plan, human approval, execution, independent readback, and reconciliation.
