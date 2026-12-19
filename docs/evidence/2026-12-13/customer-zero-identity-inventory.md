# Customer Zero identity inventory

Reviewed 2026-12-13 in `Spineorg/spineworkspace-live-1`, `main` at `201e18cc2859ebc087c0131ffc6d3e8eab069844`, with the heads of open PRs #21 (`claude/keen-dirac-amyutk`) and #22 (`claude/quirky-cannon-h59uru`).

**What was called:** repository search only, plus read-only queries against two production D1 databases through the Cloudflare API connector. Those queries read the schema (`sqlite_master`), counted rows matching exactly three tenant ids, and read the `id` of the Customer Zero row in `workspaces`. No row content, no other tenant's id, and no write was read or made. `changes: 0` and `rows_written: 0` were reported for every query.

**What was not called:** Neon, Clerk, the MySQL database and any deployment. Their state below is declared in source, not observed.

This record supports the proposal [ADR-2026-12-13-05](../../canonical/adr/ADR-2026-12-13-05-customer-zero-canonical-identity.md). It is a dated snapshot. Do not edit it to match a later decision; supersede it.

## Kinds of use

| Kind | Meaning |
|---|---|
| **Live** | Admits, refuses, scopes or routes a real request or principal at runtime. |
| **Fixture** | Synthetic data, or a scope used only by the preview, a demo or a test. |
| **Denylist** | The id is listed so that it can never be substituted or exposed. |
| **Declaration** | Configuration that names the tenant for a profile or a service but does not grant anything itself. |
| **Historical** | A frozen, generated or dated record that stays as history. |

## 1. The ids in use

| Id | Shape | Planes |
|---|---|---|
| `iw-customer-zero` | tenant | Identity, production storage, configuration, denylists |
| `ws-iw-customer-zero` | workspace | Production storage only (D1, both databases sampled). Seeded by `services/tenants/migrations/0004_customer_zero.sql`, which exists only on PR #21's branch. **Not used anywhere in `main`.** |
| `tenant-customer-zero` | tenant | Fixture and runtime-profile plane, frozen MySQL seed |
| `workspace-customer-zero` | workspace | Fixture and runtime-profile plane, frozen MySQL seed |
| `tenant-iw-101` | tenant | Legacy alias, `packages/types` only |
| any UUID | tenant | `CUSTOMER_ZERO_TENANT_ID` in `packages/config/src/env.ts` is typed `z.string().uuid()`. It would reject every id above. It has no consumer. |

## 2. Production observation (D1, read-only, 2026-12-13)

Both databases answered from `served_by: v3-prod`. D1 refused `pragma_table_info` (`SQLITE_AUTH`) and compound SELECTs of more than a few terms, so five tables per database were counted rather than every table that has a `tenant_id` column (82 and 81 tables).

| Database | Table | `iw-customer-zero` | `tenant-customer-zero` | `tenant-iw-101` |
|---|---|---:|---:|---:|
| `spineworkspace-spine-cache` | `tenant_users` | 1 | 0 | 0 |
| | `tenant_spine_config` | 1 | 0 | 0 |
| | `workspaces` | 1 | 0 | 0 |
| | `spine_entities` | 0 | 0 | 0 |
| | `tenant_connections` | 1 | 0 | 0 |
| `spineworkspace-canonical-spine` | `tenant_users` | 2 | 0 | 0 |
| | `tenant_spine_config` | 1 | 0 | 0 |
| | `workspaces` | 1 | 0 | 0 |
| | `spine_entities` | 11 | 0 | 0 |
| | `canonical_entities` | 0 | 0 | 0 |

| Database | Customer Zero workspace `id` | Rows with `id = 'workspace-customer-zero'` |
|---|---|---:|
| `spineworkspace-spine-cache` | `ws-iw-customer-zero` (type `production`) | 0 |
| `spineworkspace-canonical-spine` | `ws-iw-customer-zero` | 0 |

**Reported, not reproduced here:** commit `4af8b2a` on PR #21 states that "every Customer Zero row in production D1 uses `iw-customer-zero`" and finds none under `tenant-customer-zero` or `tenant-iw-101`. Commit `ecb3160` counts 299 rows across 25 D1 tables. The sample above agrees with that claim but does not cover every table.

## 3. Identity plane — `iw-customer-zero`

| Location | Use | Kind |
|---|---|---|
| `packages/types/src/customer-zero.ts:8` | `CUSTOMER_ZERO_TENANT_ID`, the owner constant. Its doc comment says: "Keep the id for denylist / fixtures. Do not branch live grants on it." | Declaration |
| `packages/types/src/customer-zero.ts:11` | `CUSTOMER_ZERO_LEGACY_TENANT_ID = "tenant-iw-101"`. 0 production rows in the sample. | Declaration (alias) |
| `packages/types/src/customer-zero.ts:47–55` | `isCustomerZeroTenant`, `resolveCustomerZeroTenantId`. Neither knows `tenant-customer-zero`. **No runtime consumer on `main`.** | Declaration (unused) |
| `packages/types/src/tenant-authority.ts:23–28` | `FORBIDDEN_TENANT_FALLBACKS`. Lacks `tenant-customer-zero` and `tenant-iw-101`. Its only caller on `main` is its own test. | Denylist |
| `packages/config/src/client-env.ts:127–131` | `FORBIDDEN_PUBLIC_TENANTS`, a second copy of the same list. `getTenantId()` returns `""` for it. | Denylist |
| `packages/config/src/resolve-providers.ts:78–86` | `hostTenant` refuses the same four values, a third copy. | Denylist |
| `packages/config/src/env.ts:31` | `CUSTOMER_ZERO_TENANT_ID: z.string().uuid().optional()`. Setting it to the canonical id would make `validateServerEnv` throw. | Declaration (incompatible, unused) |
| `packages/contracts/src/mcp-project-config.ts:256–257` | The `customer-zero` project profile maps `iw-customer-zero` to its `-cz` D1, KV and R2 resources. | Declaration |
| `packages/connectors/src/mcp-pool.ts:87–89, 450` | The Customer Zero MCP pool manifest. The bridge sends `SPINEWORKSPACE_TENANT_ID` and `SPINEWORKSPACE_CLIENT_ID` to `mcp.spineworkspace.com`. | Live (routing) |
| `services/intelligence/migrations/0001_create_tenant_config.sql:16` | Seeds `tenant_config.tenant_class = 'customer_zero'` for the bypass guard. Any other tenant defaults to `external` (deny native execution). The grant is held in data, not compared in code. | Live (data-driven grant) |
| `sql-migrations/081_neon_workbench_spine_v1_seed.sql` (43), `083_spine_lifecycle_seed.sql` (15) | Neon fortress seeds for the tenant, its connections and category activations. Not observed in Neon. | Declaration |
| `config/capabilities/mcp-global.json` (4) | Bridge and OpenAPI server entries, `state: deprecated`, `activation: dormant`. | Declaration |
| `config/capabilities/ecosystem-graph.json` (427 lines) | Generated 2026-09-20: top-level `tenant_id` plus 388 `auth_bindings[].tenant_id`. | Historical |
| `sql-migrations/legacy/postgres/036_…`, `legacy/supabase/20260723000001_…`, `…000002_…` | Legacy seeds. | Historical |
| `packages/types/src/platform-owner.ts:4` | Comment separating the platform tenant from Customer Zero. | Documentation |
| `packages/types/src/tenant-authority.test.ts`, `packages/connectors/src/__tests__/mcp-pool.parity.test.ts`, `packages/projection-engine/src/assemblers/entity-assembler.test.ts`, `services/mcp-connector/src/handlers/discovery-tools.test.ts`, `services/mcp-connector/src/providers/descope/descope-adapter.test.ts` | Tests. | Test |

## 4. Fixture and runtime-profile plane — `tenant-customer-zero` / `workspace-customer-zero`

| Location | Use | Kind |
|---|---|---|
| `contracts/customer-zero-blueprint.ts:3–9` | `customerZeroTenantId`, `customerZeroWorkspaceId`, and `customerZeroProfile` (`dataCategory: synthetic_fixture`). Owns the fixture pair. | Fixture |
| `contracts/customer-zero-fixtures.ts:28–29, 182` | Every synthetic record, plus an `active_fixture` entitlement. | Fixture |
| `contracts/organization-memory-seed.ts:71` | `customerZeroOrganizationProfile = customerZeroProfile`. | Fixture (indirect) |
| `packages/integrations/src/customer-zero.ts:24–25` | The fixture adapter's scope guard throws `fixture_scope_mismatch`. It keeps its own copy of both literals. | Fixture |
| `services/spine-fabric/src/index.ts:40–41, 127, 151` | Preview projection scope, indirect through `customerZeroProfile`. Gated by `CUSTOMER_ZERO_PREVIEW` and refused in production. | Fixture |
| `apps/platform/api/services/customer-zero.ts:26` | Dataset validation, indirect through `customerZeroProfile`. | Fixture |
| `apps/platform/api/services/onboarding-store.ts:24, 28–29` | The default in-memory onboarding store resolves "Spine InnovTech Private Limited" to the fixture pair. | Live (scope resolution) |
| `config/environments/registry.json:68–77` | The `customer_zero` runtime profile is `deploymentEnvironment: "prod"`, but its tenancy declares the fixture pair with `dataClassification: "synthetic_fixture"`. It is read only by `EnvironmentConfigurationPage.tsx:53–58` (display) and a test. Nothing mints a token or a session from it. | Declaration |
| `packages/database/migrations/0002_seed.sql:3, 8, 13` | MySQL seed, frozen by `tests/migrations.test.mjs:11`. | Historical (frozen) |
| `tools/ci/docker-smoke-probe.mjs:13–14`, `tools/ci/docker-smoke-validation.mjs:18–21` | CI smoke tests read the frozen MySQL seed. | Fixture (CI) |
| `docs/PROJECT_KNOWLEDGE.md:566` (§18) | "Customer Zero uses the existing `tenant-customer-zero` / `workspace-customer-zero` scope." | Documentation (dated knowledge) |
| `apps/docs/src/generated/docs.json` | Generated from `PROJECT_KNOWLEDGE.md`. | Documentation (generated) |
| `release/*.json` | `evidence.customerZeroSchema` is a digest of the blueprint file (`tools/release.mjs:34`). | Historical (regenerated by tool) |
| `apps/platform/api/customer-zero.test.ts:34`, `environment-configuration.test.ts:37–38`, `onboarding-store.test.ts:36`, `organization-memory.test.ts:42`, `organization-memory-provenance.test.ts:137`, `packages/agents/test/agents.test.mjs:8`, `packages/spine-fabric/test/spine-fabric.test.mjs:6, 88` | Tests that pin the fixture pair. | Test |
| `packages/database/test/database.test.mjs:19, 48`, `tests/ci-contracts.test.mjs:11, 21` | Tests of the frozen MySQL seed. | Test (frozen) |

## 5. In flight on open pull requests

| PR | Change | Effect on the ids |
|---|---|---|
| [#21](https://github.com/Spineorg/spineworkspace-live-1/pull/21) (`4af8b2a`, `ecb3160`) | The blueprint re-exports `CUSTOMER_ZERO_TENANT_ID`. The registry and the onboarding resolver move to `iw-customer-zero`, and the resolver accepts `tenant-customer-zero` as input. `PROJECT_KNOWLEDGE.md` §18 is rewritten in place. `services/tenants/migrations/0004_customer_zero.sql` is imported and seeds `ws-iw-customer-zero`. The register test is widened to accept `proposed`. | The tenant moves to the identity plane, but `workspace-customer-zero` stays. The pair becomes `iw-customer-zero` + `workspace-customer-zero`. |
| [#22](https://github.com/Spineorg/spineworkspace-live-1/pull/22) (`76ea5cd`) | `originlessReadPermitted` admits an origin-less preview GET only when `principal.tenantId === CUSTOMER_ZERO_TENANT_ID && principal.workspaceId === customerZeroWorkspaceId`. Its test pins the refusal of `tenant-customer-zero` and `tenant-iw-101`. | This is the first grant on `main`'s lineage that compares a principal with a Customer Zero literal. It admits only the hybrid pair. |

**Correction to the brief:** the tenant check in `apps/platform/api/routes/customer-zero.ts` exists only on PR #22. On `main`, the route checks only `previewAvailable()` and refuses origin-less POSTs.

## 6. Findings

| Finding | Status | Evidence |
|---|---|---|
| Production holds one Customer Zero scope: `iw-customer-zero` / `ws-iw-customer-zero` | VERIFIED (sample) | Section 2. Five tables per database, 2026-12-13. |
| No production row in the sample uses `tenant-customer-zero`, `workspace-customer-zero` or `tenant-iw-101` | VERIFIED (sample) | Section 2. |
| The hybrid pair that PR #22 admits (`iw-customer-zero` + `workspace-customer-zero`) exists in no store sampled | VERIFIED (sample) | Section 2 and section 5. |
| `ws-iw-customer-zero` is absent from `main` | VERIFIED | Repository search; present only on PR #21 and the closed PR #1's branch. |
| The identity helpers have no runtime consumer on `main` | VERIFIED | Repository search for `isCustomerZeroTenant`, `resolveCustomerZeroTenantId` and `CUSTOMER_ZERO_TENANT_ID`. |
| The fallback denylist misses the retired ids, and exists in three copies | VERIFIED | `tenant-authority.ts:23`, `client-env.ts:127`, `resolve-providers.ts:80`. |
| The production runtime profile declares a fixture tenant | VERIFIED | `config/environments/registry.json:68–77`. |
| Clerk / One Auth claims for Customer Zero principals | NOT OBSERVED | `apps/platform/api/services/one-auth.ts:26–32` takes `tenant_id` and `workspace_id` from token claims. Clerk was not queried. |
| Neon rows for Customer Zero | NOT OBSERVED | Seeds declare `iw-customer-zero`. Neon was not queried. |
| Every D1 table counted | BLOCKED | D1 refuses `pragma_table_info` and large compound SELECTs. The full sweep remains pending evidence. |
| Three open PRs (#19, #20, #21) each add a different `ADR-2026-12-13-03` | VERIFIED | `git diff --name-status origin/main...<branch> -- docs/canonical/adr`. |
| ADR-2026-12-13-01 "keeps" `ADR-2026-12-02-04-one-auth-clerk-canonical.md`, which is not in `docs/canonical/adr/` | VERIFIED | Directory listing. |

## 7. Re-check — 17 December 2026

Re-read on 2026-12-17 against `main` at `8b01e9f`, after PRs #19, #20, #24 and #27 merged. Repository search only; production was not queried again. Sections 1–6 above remain the 2026-12-13 record.

| Finding | Status | Evidence |
|---|---|---|
| The fixture plane is unchanged | VERIFIED | `tenant-customer-zero` (22 occurrences) and `workspace-customer-zero` (19) appear in the same files as on 2026-12-13. Of the files in sections 3 and 4, only three changed:<br>• `environment-configuration.test.ts`, where the Customer Zero assertions are unchanged at lines 37–38;<br>• the `release/*.json` manifests, where `customerZeroSchema` is unchanged;<br>• `PROJECT_KNOWLEDGE.md`, which gained an amendment unrelated to Customer Zero. |
| `ws-iw-customer-zero` is still absent from `main` | VERIFIED | Repository search. |
| A further workspace spelling, `ws-customer-zero` | VERIFIED | `packages/spine-network/src/harness.ts:206–207` defaults to `iw-customer-zero` / `ws-customer-zero`. Only `harness.test.ts` uses it. Kind: fixture. |
| A production D1 migration normalizes rows toward `iw-customer-zero` | VERIFIED (source) | `services/context-fetch/migrations/0003_customer_zero_tenant_and_views.sql:3–12` is written for production `spineworkspace-spine-cache`. It sets `tenant_id = 'iw-customer-zero'` where `tenant_slug` matches. Whether it ran is not observed. Kind: declaration. |
| The production MCP gateway maps an identity-provider tenant to `iw-customer-zero` | VERIFIED (source) | `services/mcp-gateway/wrangler.toml:258`, `TENANT_OVERRIDES`. It maps the tenant only; no workspace. Kind: live (routing). |
| The other new `iw-customer-zero` uses are archived documents | VERIFIED | Most of the growth from 528 to 799 occurrences is under `apps/docs/_archive/`, plus `packages/kernel/src/index.test.ts`. `tenant-iw-101` grew from 1 to 9, all in `_archive` except `packages/types`. Kind: historical. |
| The register test still rejects `proposed` | VERIFIED | `apps/platform/api/architecture-decisions.test.ts:30`. An accepted decision now also needs `requirementIds` linked from `config/architecture/requirement-register.json`. |
| `ADR-2026-12-13-03` and `-04` are taken on `main` | VERIFIED | `ADR-2026-12-13-03-portable-workbench-source.md`, `ADR-2026-12-13-04-twin-domain-specialized-agents.md`. The proposal was renumbered `-05`. PR #21's `-03` now collides with `main`. |
| PR #22 still compares the principal with the hybrid pair | VERIFIED | Head `30944ee`, `apps/platform/api/routes/customer-zero.ts:34`. |

## 8. Re-check — 18 December 2026

Re-read on 2026-12-18 against `main` at `b42581e`, after PRs #32, #33 and #34 merged. Repository search only; production was not queried again. Sections 1–7 above remain as recorded.

| Finding | Status | Evidence |
|---|---|---|
| Every Customer Zero id count is unchanged | VERIFIED | Counts excluding `dist` and `apps/docs/_archive`, the same as on 2026-12-17: `iw-customer-zero` 561, `tenant-customer-zero` 22, `workspace-customer-zero` 19, `ws-customer-zero` 3, `tenant-iw-101` 1. `ws-iw-customer-zero` is still 0. |
| The onboarding resolver still returns the fixture pair | VERIFIED | `apps/platform/api/services/onboarding-store.ts:34, 38–39`. The lines moved from 24 and 28–29 with no change in content. |
| The register test now accepts `proposed` | VERIFIED | `apps/platform/api/architecture-decisions.test.ts:30`. The proposal's entry moves from the ADR into `config/architecture/decision-register.json`. |
| A related proposal leaves the organization-to-tenant mapping open | VERIFIED | Register entry `clerk-organization-authority` (proposed, ADR-2026-12-18-01), OQ-2. |
