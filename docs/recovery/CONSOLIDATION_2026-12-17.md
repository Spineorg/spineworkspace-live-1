# Consolidation handoff — 2026-12-17

Canonical integration branch: `integrate/consolidated-codebase-20261217`, based on GitHub `main` at `b70d650`. The [build sequence](../planning/BUILD_SEQUENCE.md) defines engineering gates; the [user journey](../planning/USER_JOURNEY.md) defines customer-facing acceptance.

Follow-up imports from the original GitHub repository are recorded in [Base repository gaps and imports](BASE_SOURCE_GAPS_2026-12-17.md).

## Merge order

1. **December 13 — original source recovery** (`987e5ec`, merge `639b8f3`): recovered 26 services and 29 packages, restored portable Workbench source and Docs assets, and retained infrastructure declarations. The recovered schema includes the adaptive manager, canonical object inventory, KPI coverage and evaluator; Schema AI includes the original normalizer and organization schema versioning.
2. **December 14 — Admin and founder requirements** (`4e69d64`, merge `94be0e4`): integrated the read-only Admin overview, Decision Center traceability and bundled preview startup. Kept the December 17 product navigation and its server-reported scope. Admin uses the existing Platform surface and API.
3. **December 13 decisions reconciled after source integration** (`f89fc59`, merge `a8db0a5`): preserved the Twin, domain and specialized agent decisions, while retaining the newer Marketing → Platform / Workspace topology. Renumbered the Twin ADR because the previously merged portable Workbench ADR used the same number.

The baseline already contains the December 15–17 Marketing, Platform and Workspace work, including Ice Blue, deep links, preview recovery and service-worker isolation. The source-recovery checkout's parallel UI edits overlap that baseline; the resulting Platform `App.tsx` and shell carry the newer behavior plus the recovered Admin route.

## Local evidence

- Frozen workspace install and full build passed on Node 22.24.0 and pnpm 9.15.9.
- Passed 739 focused tests: 224 Spine Schema, 13 Schema AI, 328 capability, and 174 projection engine.
- Release manifest, deployment dry-run, skill synchronization and infrastructure estate checks passed. A local request through the bundled Platform returned 52 inventory entries, including 47 service directories, and 36 declared Worker bindings. It returned no inferred health observations. Probes are enabled only where a health path is declared.

## First schema integration check

The recovered Schema AI version store now preserves namespace ownership, mapping metadata and provenance between writes. It reuses the existing `schema_versions` table and reads older rows without inventing namespace ownership. A local test through the Worker routes and the existing SQLite migration observed Base v1, concurrent CRM and billing extensions converging at v3, and the later member reading v3 in the same workspace. It also checked cross-tenant isolation and missing-token denial.

This verifies the version store and its route contract. It does not verify Platform organization provisioning, cross-workspace organization schema resolution, a live provider connection, or KPI activation through the Bridge.

## Other source lines

- `release/github-final` at `9c28e00`: historic alternate release branch. The current GitHub baseline already has the moderate audit gate, clean Radix dependencies and conformance `esbuild`; the retired Bitbucket delivery path is not the canonical source for CI.
- Standalone Service Management (`b6279e7` on the `codex/platform-auth-runtime-1212` source line): preserved in Git for parity review. The integration branch extends the accepted Platform surface with the canonical estate and Worker runner declarations rather than adding a second registry or backend.
- `spine-platform-clean` at `541d80f`: separate tar-derived repository, with committed prototypes and local Knowledge/Workbench changes. Compare its specific behavior and tests against the recovered owners before importing. Its independently implemented auth, Bridge, execution and MCP services are not automatically substituted for existing owners.
- `revival-cloud-workbench` at `5cb721b`: separate Lovable implementation with a migration ledger. Preserve it as a source for Workbench parity; its workspace CRUD and provider cutover remain branch-specific until checked against canonical Platform authority.
- Kimi tar exports, local chat exports and other working trees remain source references. Local account data and conversation archives are not part of the code merge.

## Open evidence

- Verify schema bootstrap and later-member version resolution through real onboarding; reconcile any overlapping schema definitions at their existing callers.
- Verify one normalized canonical revision through the shared Bridge, then CRM and billing KPI eligibility and two authorized role projections.
- Verify one approved cross-host action with independent readback and revocation. No provider operation or deployment is implied by recovered code.

## Unified monorepo layout merge (`integrate/unified-monorepo-layout-20261217`)

Branched off `integrate/consolidated-codebase-20261217` (`f4f636c`) to incorporate the unified workspace layout while preserving all 47 services, 64 packages, and the Dec 15–17 Platform/Marketing/Docs baseline:

- **`apps/service-management`** (`@spineworkspace/service-management-app`, 10 screens), **`packages/service-management`** (`0001_control_plane.sql` + Postgres/pglite stores + Cloudflare/models.dev/Infisical), **`services/service-management-api`** (16-route Cloudflare Worker + Hyperdrive), **`contracts/service-management-endpoints.json`**, **`docs/RUNTIME_AUTH.md`**, and **`docs/WORKBENCH_LOOP.md`**: imported from `c39a6bb3` (Atlas Stage 01), aligned to the 48-service estate and tenant-scoped `GovernedExecutionStore` (`claimExecution`, scoped `putReceipt`/`getReceipt`), with Infisical Universal Auth helpers added to `packages/secrets`.
- **Atlas `#marketplace` Public Catalogue & `#workbench/0`–`#workbench/6` BFF**: wired `/api/marketplace-catalog` (1,083 listings · 0 installable, 11 kinds, profile/search/availability filters, item detail, JSON export), upgraded `apps/platform/src/flow/MarketplacePage.tsx`, and added `/api/session` + `/api/workbench` (`bootstrap`, `canvas`, `connections`, `execution`, `ask`, `propose`, `decide`) delegating to existing Platform stores with fail-closed auth and zero credential leakage (`apps/platform/api/atlas-wiring.test.ts`).
- **`apps/workbench`** (`@spineworkspace/workbench`): integrated as a standalone compatibility app synced with the Dec 17 service-worker base-URL scoping fix from `packages/workbench-ui`. `packages/workbench-ui` remains the canonical portable Workspace surface.
- **`apps/marketing-prototype`** (`@spineworkspace/marketing-prototype`) and **`apps/product-prototype-backup`** (`@spineworkspace/product-prototype-backup`): integrated as workspace prototype members with vulnerable `postcss` / `zod` / `@hono/node-server` pins upgraded to satisfy `tests/security.test.mjs`.
- **`apps/admin`** and **`apps/agentic-home`**: wired as active pnpm workspace members after importing `@spineworkspace/design-system` and `@spineworkspace/app-shell` from base `SpineInnovTech/spineworkspace-live` (`85430ae24`), alongside `@spineworkspace/operator-auth` and `@spineworkspace/config` already in `packages/`.
- **`agents/README.md`**: points to the canonical, repository-relative Python Google ADK agent at `services/spine-guide/` (avoiding duplicate diverging copies).
- **`ops/gtm-work/`**, **`docker/Dockerfile.cursor-agent`**, **`docs/merge-archive/`** (including `AGENTS.SpineWorkspace-Live.md` and `README.SpineWorkspace-Live.md`), **`CLAUDE.md`**, **`GEMINI.md`**, **`ROADMAP.md`**, **`SECURITY.md`**, and **`agentsmd/`**: merged as reference/ops zones while preserving the Dec 17 Architecture Decision Center `AGENTS.md` at repo root.
