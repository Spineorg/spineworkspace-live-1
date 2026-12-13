# Domain activation follow-up at PR #6

Read-only verification of `SpineInnovTech/spineworkspace-live-1` at exact PR #6 head `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`, using `/workspace/spineworkspace-live-1`. The checkout was clean. No domain identity, architecture, resource, provider, or deployment decision was changed. Tests used existing dependencies in the clean same-SHA `/workspace/spine-full-verification` worktree, with Node `v22.24.0`; no installation or build was initiated by this audit.

**Outcome: existing source mappings and 114 selected tests are verified; unified activation evidence remains incomplete.** The count differences below are different abstraction levels and do not by themselves prove a defect. Existing mappings should be preserved and extended through reviewed decisions, not replaced with another parallel taxonomy.

## Current source inventory

| Layer | Count | Evidence |
| --- | ---: | --- |
| Workbench packages | 21 | `packages/workbenches/src/index.ts:43` |
| Platform role-domain views | 18, across 6 roles | `contracts/role-domains.ts:31` and `:126` |
| Domain apps / stable identities | 13 / 13 (D01–D13) | `packages/workbench-config/src/domain-apps.ts:100`, `domain-identity.ts:20` |
| Schema domain keys | 13 | `packages/spine-schema/src/business-domain-coverage.ts:26` |
| Registered projection keys | 27 | `packages/workbench-config/src/projection-registry/registry.ts:78` |
| `getAllProjectionIds()` inventory | 18 | Same file `:57` and `:133` |
| Legacy `WorkbenchId` values | 9 | `packages/spine-schema/src/workbenches.ts:5` |
| Spreadsheet-generated role Workbench IDs | 12 | `packages/spine-schema/src/generated/workbench-schema.ts:14` |
| Runtime agents | 12 | `packages/agents/src/registry.ts:24` |

`DOMAIN_APPS` already partitions all 21 packages into 18 domain-owned packages plus 3 shared framework packages: Business Intelligence, Book of Records and Knowledge Management (`domain-apps.ts:374`). Tests assert complete package and projection ownership (`domain-apps.test.ts:37`, `:44`). All apps retain `delivery: "unified-runtime"`; the corresponding assertion is at `domain-apps.test.ts:87`.

Existing mappings include executive → `Executive` → founder package/projections; customer-success → account-success, cs and technical-account-success; people → humanresources projection + people package; engineering → productengineering/engineering projections (`domain-apps.ts:102`, `:165`, `:284`, `:302`). `resolveDomainApp` already resolves IDs, D-codes, readable slugs, Marketplace pack slugs, and owned solution entries (`domain-identity.ts:44`). It is not a general projection/package resolver: `cs`, for example, is not one of the forms matched by that implementation.

Corrections to earlier review language: Book of Records **does** have a canonical contract and Workbench definition (`packages/spine-schema/src/book-of-records.ts:36`, `:69`). Legacy `WorkbenchId` has nine values, not eight. Existing alias mappings are substantial; owner review should ratify and complete them rather than assume they are absent.

## Confirmed absences and unresolved relationships

- The specifically proposed `config/domains/registry.json`, `packages/workbench-config/src/domain-registry.ts`, `tools/project-domains.mjs`, and `packages/workbenches/test/domain-contracts.test.mjs` are absent. The plan calls for them at `docs/planning/DOCKER_RUNTIME_ACTIVATION_PLAN_2026-12-13.md:185`, `:196`, and `:211`. This means the planned consolidation/drift gate is unfinished, not that the repository has no registry or resolver.
- No `.test.*` or `.spec.*` files exist inside `packages/workbenches`. Its `types.ts:4` describes the packages as declarative contracts, not React components. Existing cross-package tests cover ownership but do not establish every package's renderer, entity references, workflow binding, or live acceptance.
- `cs` and `account-success` have separate role views (`contracts/role-domains.ts:42`, `:72`) and packages, while `PROJECTION_REGISTRY.cs` points at the account-success projection (`projection-registry/registry.ts:83`). Preserve this until the owner confirms whether the projection alias is intentional and how the separate role views relate to it.
- The projection registry has 27 keys but its “all” enumeration comes from an 18-object list. Several direct registrations, including campaigns, knowledge-management, business-intelligence and book-of-records, are outside that list (`registry.ts:57`, `:102`). Document intended alias/subset exclusions or add a separate complete enumeration; do not silently change callers' semantics.
- People, Legal and Platform Administration are packages/domain apps but absent from Platform's 18 role-domain views. Platform Administration intentionally lacks a public entry/projection (`domain-apps.ts:341`, expected gap at `domain-apps.test.ts:96`). Package presence must not automatically activate it or create a public entry.
- Campaigns, Brand Store, Knowledge Management and BI declare empty workflow arrays in their `context.ts` files, while Customer Zero's blueprint has related fixture operations (`contracts/customer-zero-blueprint.ts:234`, `:236`, `:237`). Treat these as declarative until a reviewed workflow mapping exists.
- **Declared approval mismatch to resolve before activation:** People onboarding points to `people.requisition.create` and declares governance `allowed` (`packages/workbenches/src/people/index.ts:115`), while that capability is `approval_required` (`:92`). The trigger/description is onboarding, but the capability creates a requisition. The selected passing tests do not cover this mismatch; runtime enforcement or an actual approval bypass has not been demonstrated. Keep the workflow inactive until its capability and approval contract are reconciled under review.
- Agents expose tool, route, operation and skill lists, without a canonical `domainId` (`packages/agents/src/registry.ts:6`). Domain packages, semantic provider capabilities, and runtime agents require an explicit mapping; matching strings or labels alone cannot grant authority.

## Exact smallest follow-up tasks

1. **Create a review-only crosswalk fixture from existing sources.** Record each of the 21 packages' domain-app/shared owner, role-domain IDs, ontology key, projection key/canonical projection object, legacy/generated Workbench IDs, current renderer reference, and declared workflow/capability/agent bindings. Preserve existing aliases and mark unknowns. Include the three non-Customer-Zero packages and the intentional internal-only Platform Administration entry gap. This needs source access only and can proceed before Docker succeeds.

2. **Add focused structural assertions before generation.** Start with a test that a workflow cannot weaken the referenced capability's approval policy; it should expose the People mismatch above. Add existence checks for role default views, view entities, capability references, and runtime renderer references, explicitly allowing reviewed declarative-only entries. Make the 27-key registry versus 18-item enumeration semantics explicit in tests. Reuse the passing package/projection partition tests rather than duplicate them. Do not claim these tests exist or pass yet.

3. **Request only the unresolved semantic decisions with that crosswalk attached.** Confirm cs/account-success projection alias behavior, supported inputs to domain resolution, projection enumeration exclusions, role exposure for People/Legal/Platform Administration, and the intended People onboarding capability. Do not ask to reopen React/Vite, Hono/tRPC/Zod, Drizzle, Node 22/pnpm, Base Spine Schema, embedded Workbench or Customer Zero first-tenant choices.

4. **Implement the reviewed generation path with no behavior change first.** After the crosswalk is accepted, complete the planned registry/resolver/generator or consolidate through the existing owner files as the reviewer directs; avoid introducing another independent source of truth. Generate mappings deterministically and add `--check` drift enforcement. Spreadsheet-generated files must come from their owning source (`packages/spine-schema/src/generated/workbench-schema.ts:1`), not manual edits. Preserve the 29-tool public MCP contract and keep hostname metadata non-operative. Record acceptance levels explicitly so `declarative_only`, fixture, Docker integration, and live-verified states cannot be conflated.

5. **Activate only a selected Customer Zero slice after runtime gates.** A package passing structural checks is eligible for an activation proposal; it is not live-ready. Require the real GitHub Actions Docker smoke with exact SHA, migrations, dependency readiness and cleanup; then authorized identity/tenant isolation, provider authorization, actual data coverage, governed execution with independent readback and reconciliation, and any required Fabric binary proof. Cross-host behavior needs its own authorized handoff proof. Keep the three extra packages and unresolved workflows inactive until their mappings and runtime evidence exist.

Tasks 1–2 can proceed entirely in source with fixtures. Task 3 gates semantic changes. Task 4 depends on those decisions and structural tests, but not live providers. Task 5 depends on both source gates and separately authorized Docker/live evidence. No task here authorizes Cloudflare, Netlify, DNS, OAuth, external writes or production changes.

## Verification performed

All commands used `/workspace/.cache/npm/_npx/2e6a4a8ac0b42ddf/node_modules/node/bin/node` (Node 22.24.0). All completed with exit 0.

| Directory | Command after the Node executable | Result |
| --- | --- | --- |
| `/workspace/spineworkspace-live-1` | `--test tests/contracts.test.mjs tests/consolidation.test.mjs` | VERIFIED: 16/16 tests |
| `/workspace/spine-full-verification/packages/workbench-config` | `node_modules/vitest/vitest.mjs run src/domain-identity.test.ts src/domain-resolution.test.ts src/domain-apps.test.ts src/domain-estate.test.ts src/domain-access.test.ts src/domain-product-manifest.test.ts src/runtime-ownership.test.ts` | VERIFIED: 7 files, 86/86 tests |
| `/workspace/spine-full-verification/packages/spine-schema` | `node_modules/vitest/vitest.mjs run src/business-context.test.ts src/domain-satellite-schemas.test.ts src/book-of-records.test.ts` | VERIFIED: 3 files, 12/12 tests |

Relevant source paths in the test worktree had no diff from `2bc60e00a6d8eeb44ff1ef3c44ba68bac4e96290`. Customer Zero tests were inspected but not rerun here to avoid duplicating the parent task's Platform regression. Its existing test explicitly expects 18 domains, 108 fixture checks, 18 unobserved live-proof checks, and `productionReady: false` (`apps/platform/api/customer-zero.test.ts:31`). That is an intentional evidence boundary, not live readiness.

Immediate next smallest source action: prepare the crosswalk fixture and the workflow-versus-capability approval assertion for review. Immediate runtime dependency remains the real, isolated GitHub Actions Docker proof; these passing source checks do not substitute for it.
