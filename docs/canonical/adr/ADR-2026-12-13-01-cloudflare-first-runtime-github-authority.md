# ADR-2026-12-13-01: Cloudflare-first runtime, GitHub release authority, and three-application topology

**Status:** Accepted as target architecture; source and declaration only. No provisioning, migration, deployment, host move, or publication is performed by this record.
**Date:** 2026-12-13
**Decider:** Founder direction (2026-12-13): Cloudflare first for the Platform and services; frontends deployable in any development or hosting environment (Netlify, Lovable, Replit, local); Neon PostgreSQL as the fortress database and Cloudflare as the operational database; Clerk as authentication; GitHub as the only release authority; three applications (Marketing, Platform, Docs) with Workbench as a portable surface; Founder Ops as the first journey.
**Supersedes:** the runtime-allocation, edge-role, and release-authority clauses of [ADR-2026-12-11-01](ADR-2026-12-11-01-google-cloud-execution-runtime.md) (decisions 1, 2, and 8).
**Amends:** the application-topology clauses of [ADR-2026-12-12-01](ADR-2026-12-12-01-unified-application-consolidation.md) (adds Docs as a first-class application and treats Workbench as a portable surface).
**Keeps:** [ADR-2026-12-02-04](ADR-2026-12-02-04-one-auth-clerk-canonical.md) (Clerk is the canonical customer-facing identity provider); Neon PostgreSQL as canonical business truth; One Auth / One Access; the 29-tool public MCP contract; the Four Hard Walls; governed execution with approval, readback, reconciliation, and audit.

## Context

The repository's accepted decisions currently allocate execution to Google Cloud and release authority to Bitbucket Pipelines:

- `ADR-2026-12-11-01` makes Google Cloud the primary execution runtime and keeps Cloudflare at the edge and control plane.
- The same ADR keeps Bitbucket Pipelines as canonical CI/CD.
- `config/architecture/decision-register.json` records that allocation as accepted.
- The 4 December 2026 Spine Marketplace go-live plan repeats Bitbucket as sole CI/CD authority and Google Cloud as execution runtime.

The 13 December direction changes both allocations, and changes the application topology that earlier decisions assumed. A single superseding record is needed so configuration, release evidence, and planning documents stop pointing at a retired authority.

## Decision

1. **Cloudflare is the primary target runtime for the Platform and backend services.** Workers, D1, KV, R2, Queues, and Durable Objects are the first deployment target for the Platform, Gateway, MCP connector, Connector, Loader, Pipeline, Normalizer, Continuity, Knowledge, Intelligence, Hermes, Govern, Execution, Marketplace, and Payment services as each is made portable. Google Cloud remains a dormant, opt-in foundation; it is not the primary execution plan and its Terraform root provisions nothing by default.

2. **Frontends are host-neutral artifacts.** Marketing, Platform, and Workbench builds consume the same contracts and are deployable to Cloudflare, Netlify, Lovable, Replit, or a local development host. A single build artifact per surface is configured at deploy time with a Platform API base URL, a Clerk publishable key, and an origin allow-list. Host-specific forking is not permitted.

3. **The repository carries three applications.** Marketing, Platform, and Docs are the three application surfaces. Workbench is a portable surface produced from the Platform Workbench implementation and the thin compatibility wrapper; it is not a fourth product application. Docs is built and released independently and versions its API, SDK, and MCP guides against the released Platform contract.

4. **Data planes are explicit.** Neon PostgreSQL is the fortress database and remains canonical business truth for durable records, evidence, receipts, and organization memory. Cloudflare D1, Durable Objects, KV, R2, and Queues own operational state, session continuity, caches, and execution coordination. MySQL migrations in `packages/database/migrations` are legacy and frozen; new schema work targets PostgreSQL unless a separate data decision says otherwise.

5. **Identity is Clerk.** Clerk is the canonical customer-facing identity provider and the One Auth issuer. The runtime contract remains `ONE_AUTH_ISSUER`, `ONE_AUTH_AUDIENCE`, and `ONE_AUTH_JWKS_URL`, with `CLERK_ISSUER` and `CLERK_JWKS_URL` accepted as source aliases. `neon-auth-session` is not a target boundary label. One Access remains authoritative for tenant, workspace, role, and capability authorization.

6. **GitHub is the only release authority.** `Spineorg/spineworkspace-live-1` and GitHub Actions are canonical source and CI/CD. Bitbucket Pipelines and CircleCI are not release authorities. A Bitbucket repository may exist only as a read-only backup or mirror until formally retired; it does not gate, approve, or publish a release. The 4 December 2026 marketplace plan's Bitbucket-authority clause is superseded.

7. **The exact toolchain is named in evidence.** The canonical baseline is Node 22 and `pnpm@9.15.9` as pinned in `package.json`. Exact-commit evidence must name the package manager version it used; a different version requires an explicit upgrade decision.

8. **Founder Ops is the first journey.** Customer Zero and the first end-to-end proof start from Founder Ops. Account Success, role domains, and specialized workbenches remain available but do not gate the first release.

## Consequences

**Positive**

- One runtime target and one release authority remove the dual-authority ambiguity in the current ADRs, release evidence, and marketplace plan.
- Host-neutral frontends let the same artifact run in the environments customers already use.
- The fortress/operational split gives durable truth and edge state separate owners.

**Costs and limits**

- Services still carry Workers APIs and bindings that must be verified per service; this ADR does not make any service portable.
- The MySQL schema cannot be treated as the fortress schema; a PostgreSQL path and migration decision are still required.
- Portability requires removing host-specific assumptions from each frontend build, including absolute API origins and Clerk configuration.
- Docs does not yet exist as an application; creating it is implementation work, not a consequence of this record.
- The Google Cloud foundation, its Bitbucket OIDC binding, and its evidence remain in the tree as dormant history and must be re-pointed to GitHub if revived.

## Non-goals

No Cloudflare resource is provisioned or reconfigured; no service is deployed or retired; no database is migrated; no DNS or host is moved; no application is submitted to an external marketplace; no secret is copied; and no production readiness is claimed.

## Evidence

- `config/architecture/decision-register.json`
- `config/runtime-ownership.json`
- `infra/cloudflare/wrangler.toml`
- `services/continuity/wrangler.toml`
- `packages/database/migrations`
- `apps/marketing/netlify.toml`
- `apps/platform/netlify.toml`
- `packages/workbench-ui/netlify.toml`
- `.github/workflows/ci.yml`
- `bitbucket-pipelines.yml`
- `packages/secrets/src/index.ts`
