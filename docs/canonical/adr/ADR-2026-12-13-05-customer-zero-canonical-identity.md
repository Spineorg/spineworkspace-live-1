# ADR-2026-12-13-05: One canonical Customer Zero identity

**Status:** Proposed. Awaiting the founder's decision. No runtime code, test, data, token, or configuration changes until this is accepted.
**Date:** 2026-12-13
**Decider:** Founder (pending)
**Supersedes:** No accepted decision in the register names a Customer Zero tenant or workspace id, so no register entry is superseded. If accepted, it supersedes, as a dated record, the scope stated in `docs/PROJECT_KNOWLEDGE.md` §18. That is done with a dated amendment, not by rewriting §18.
**Relates to:**
- [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md):
  - decision 5: Clerk is the One Auth issuer, and One Access owns tenant and workspace authorization.
  - decision 8: Founder Ops starts from Customer Zero.
- Register entries: `data-plane-split`, `four-hard-walls` and `evidence-before-production-claims`.
- [Build sequence](../../planning/BUILD_SEQUENCE.md): phase 1 ("Tenant A cannot reach Tenant B by ID, token, host or projection") and phase 11 ("Customer Zero completes the full operating loop").

**Inventory:** [docs/evidence/2026-12-13/customer-zero-identity-inventory.md](../../evidence/2026-12-13/customer-zero-identity-inventory.md)

## Context

Customer Zero is Spine InnovTech Private Limited, the founder's company, using the product as a customer. It is currently known by two scopes.

| Plane | Tenant | Workspace | Where |
|---|---|---|---|
| Identity and production storage | `iw-customer-zero` | `ws-iw-customer-zero` | Production D1 (observed 2026-12-13), `packages/types`, Neon seeds, D1 `tenant_config`, the MCP pool, the three denylists |
| Fixture and runtime profile | `tenant-customer-zero` | `workspace-customer-zero` | `contracts/customer-zero-blueprint.ts`, the fixtures, the `customer_zero` profile in `config/environments/registry.json`, the onboarding resolver, the frozen MySQL seed, `PROJECT_KNOWLEDGE.md` §18 |

There are also four more shapes:
- `tenant-iw-101`, a legacy alias in `packages/types` with no production rows in the sample.
- An unused `CUSTOMER_ZERO_TENANT_ID` environment variable that is typed as a UUID.
- `ws-customer-zero`, a test-harness default in `packages/spine-network/src/harness.ts`. It arrived on `main` after 2026-12-13.
- `iw-customer-zero` + `workspace-customer-zero`, a hybrid pair produced by two open pull requests:
  - PR #21 moves the fixture tenant to `iw-customer-zero` and keeps `workspace-customer-zero`.
  - PR #22 adds a preview grant that admits only that pair.

Read-only counts on 2026-12-13 found Customer Zero rows in both production D1 databases sampled. Every row was under `iw-customer-zero`, and the one workspace per database is `ws-iw-customer-zero`. No sampled row uses `tenant-customer-zero`, `workspace-customer-zero` or `tenant-iw-101`. The hybrid pair exists in no sampled store.

Re-checked against `main` on 2026-12-17 (inventory section 7). Since then, `main` has gained two source-level signals that point the same way. Neither was observed running:
- A production D1 migration that normalizes rows to `iw-customer-zero` (`services/context-fetch/migrations/0003`).
- A production MCP gateway override that maps an identity-provider tenant to `iw-customer-zero` (`services/mcp-gateway/wrangler.toml:258`).

So a principal whose claims match production storage would fail PR #22's gate on the workspace. One whose claims match the registry would fail on the tenant. Only a token minted for the hybrid pair passes.

### Why the drift happened

The id mismatch is a symptom. Three rules were missing:

1. **No owner.** Two planes each define the id, and nothing checks that they agree. `ws-iw-customer-zero` is not in `main` at all.
2. **Evidence state was encoded as identity.** The fixture plane made its own tenant to mean "this is synthetic". The architecture already has an axis for that: `dataCategory: synthetic_fixture`, `evidence: synthetic_fixture`, the `CUSTOMER_ZERO_PREVIEW` gate, and the declared, observed, executed, read back and reconciled states. A tenant id should answer "whose data is this?", not "is it real?".
3. **A grant was compared with a literal.** `packages/types/src/customer-zero.ts` says "Do not branch live grants on it". `tenant-authority.ts` says "Customer Zero is an ordinary tenant when it is a verified membership". PR #22's gate compares the principal with constants. The intelligence service already does this correctly: `tenant_config.tenant_class = 'customer_zero'` holds the grant as data, and every other tenant defaults to `external`.

## Decision (proposed)

1. **One scope.** Customer Zero is tenant `iw-customer-zero`, workspace `ws-iw-customer-zero`. These are the ids production already stores.
2. **The identity plane owns it.** `packages/types/src/customer-zero.ts` defines both constants. Every other plane derives them:
   - The blueprint re-exports them.
   - The registry's `customer_zero` tenancy and the MCP project and pool configuration are checked for equality by a test.
   - A test fails on any second literal outside three places: the owner, the denylist, and frozen or dated records.
3. **Synthetic is an evidence state, not a tenant.**
   - Fixtures use the canonical scope and keep their `synthetic_fixture` labels.
   - They stay in memory behind the preview gate.
   - They are never persisted into a shared or production store under the canonical scope.
4. **No grant compares a principal with a Customer Zero literal.** Authorization finds Customer Zero in one of two ways:
   - from a verified One Auth membership and the `runtime_profile` / `profile_verified` claims, matched against the resolved `customer_zero` profile tenancy;
   - from a data classification such as `tenant_config.tenant_class`.

   One resolver performs that comparison.
5. **Retired ids are aliases on input only.** `tenant-customer-zero`, `workspace-customer-zero` and `tenant-iw-101` follow these rules:
   - They are normalized at one ingress function.
   - They are never emitted.
   - They are never accepted at an authorization check.
   - They are added to the fallback denylist.
   - They are removed once evidence shows that no caller sends them.
6. **One denylist.** The three copies in `tenant-authority.ts`, `client-env.ts` and `resolve-providers.ts` become one exported list.
7. **History stays.** These records keep their ids:
   - the frozen MySQL seed and the CI smoke test that reads it;
   - `ecosystem-graph.json`;
   - the legacy migrations;
   - this ADR's inventory.

   Release manifests are regenerated by `tools/release.mjs`, never edited by hand. `PROJECT_KNOWLEDGE.md` §18 receives a dated amendment.

## Options considered

| | A. Identity scope everywhere (recommended) | B. Hybrid (PR #21 + PR #22 as they stand) | C. Fixture scope everywhere | D. Identity scope plus a separately named fixture tenant |
|---|---|---|---|---|
| Tenant / workspace | `iw-customer-zero` / `ws-iw-customer-zero` | `iw-customer-zero` / `workspace-customer-zero` | `tenant-customer-zero` / `workspace-customer-zero` | `iw-customer-zero` / `ws-iw-customer-zero`; fixtures under a new fixture tenant |
| Production identifiers changed | None | None, but the code no longer matches production | Every production row, the Neon seeds, `tenant_config`, the MCP pool and Clerk metadata | None |
| Ids for Customer Zero | One | One tenant, two workspaces | One, re-keyed | One for Customer Zero, plus a fixture tenant |
| Fixture proof exercises the real membership, RLS and `tenant_config` path | Yes | Partly | Only after the re-key | No: a fixture tenant falls to `tenant_class = external` |
| Fixture rows distinguishable from real ones by tenant | No; by evidence labels and the preview gate | No | No | Yes |
| Main risk | A fixture persisted by mistake would be indistinguishable by tenant | Real principals refused; the drift continues | A data migration on live rows, for no gain | Two identities persist; the fixture tenant must be renamed so it no longer claims to be Customer Zero |

**Recommendation: A.**

- It changes no production identifier. Only code, configuration and fixtures move to match what production already holds, so it has the smallest blast radius.
- It treats Customer Zero as the ordinary tenant the identity plane says it is.
- It makes the fixture preview exercise the same scope that phase 11 must later prove with real data.
- Its risk is fixture leakage. Today that is contained because fixtures are in memory, refused in production and labelled, and decision 3 makes the containment a rule.

**Reverse to D if** synthetic fixtures ever need to persist in a shared store, such as a demo environment backed by real D1 or Neon. At that point, separation by tenant is worth a second identity.

B is rejected because it encodes a pair that no store holds. C is rejected because it rewrites production to match a fixture.

## Consequences

**Positive**

- One answer to "who is Customer Zero" across identity, storage, configuration and fixtures.
- PR #22's refusal of `tenant-customer-zero` and `tenant-iw-101` becomes intended behaviour. The defect is the workspace literal and the comparison with literals, not the refusal.
- The fallback denylist covers every retired id and is enforced from one place.

**Costs**

- Seven test files that pin the fixture pair change, and one equality test is added.
- Release manifests and the generated docs must be regenerated in the same change that touches the blueprint.
- PRs #21 and #22 need to be reconciled with whichever option is accepted.

**Limits**

- This decision does not prove what Clerk issues. Until Customer Zero claims are observed carrying the canonical pair, the identity path is declared, not observed.

## Migration impact (on acceptance, in a separate change)

| Step | Area | Files | Change |
|---|---|---|---|
| 1 | Owner | `packages/types/src/customer-zero.ts` | Add `CUSTOMER_ZERO_WORKSPACE_ID = "ws-iw-customer-zero"`. Extend the alias resolver to the retired tenant and workspace ids. |
| 2 | Equality test | new test beside the owner | Fail when the blueprint, the registry tenancy, `mcp-project-config.ts` or `mcp-pool.ts` differ from the owner, or when a retired id appears outside the allowed records. |
| 3 | Fixture plane | `contracts/customer-zero-blueprint.ts`, `packages/integrations/src/customer-zero.ts`, `apps/platform/api/services/onboarding-store.ts`, `packages/spine-network/src/harness.ts` | Derive both ids from the owner, and remove the local literals, including the harness default `ws-customer-zero`. The onboarding resolver accepts retired ids as input and returns the canonical pair. |
| 4 | Configuration | `config/environments/registry.json`, `packages/config/src/env.ts` | Set the `customer_zero` tenancy to the canonical pair. Remove the unused UUID-typed `CUSTOMER_ZERO_TENANT_ID`, which would reject the canonical id. |
| 5 | Grant | `apps/platform/api/routes/customer-zero.ts` (PR #22) | Compare the principal with the resolved `customer_zero` profile tenancy through one resolver, not with constants. |
| 6 | Denylist | `tenant-authority.ts`, `client-env.ts`, `resolve-providers.ts` | Collapse to one exported list that includes the retired ids. |
| 7 | Tests | `customer-zero.test.ts`, `environment-configuration.test.ts`, `onboarding-store.test.ts`, `organization-memory.test.ts`, `organization-memory-provenance.test.ts`, `packages/agents/test/agents.test.mjs`, `packages/spine-fabric/test/spine-fabric.test.mjs` | Pin the canonical pair. The tests of the frozen MySQL seed (`database.test.mjs`, `tests/ci-contracts.test.mjs`, the docker smoke probe) stay unchanged. |
| 8 | Evidence | `release/*.json`, `apps/docs/src/generated/docs.json` | Regenerate with the repository tools. `customerZeroSchema` changes because the blueprint changes. |
| 9 | Dated records | `docs/PROJECT_KNOWLEDGE.md` | Add a dated amendment to §18 that points to this ADR. Keep the original sentence. |
| 10 | Data | D1, Neon, MySQL | D1: none expected, because the sample found 0 rows under retired ids; confirm with a full sweep. Neon: the seeds are already canonical; observe them. MySQL: frozen, untouched. |
| 11 | Issuer | Clerk / One Auth | Observe a Customer Zero token carrying `tenant_id = iw-customer-zero` and `workspace_id = ws-iw-customer-zero`. |

Order: steps 1–2 first, so every later step is checked by the equality test; steps 10–11 are observations, recorded as evidence rather than asserted.

## Non-goals

This ADR changes no code, test, configuration, token, Clerk metadata or database row. It does not merge, close or rebase PRs #21 and #22. It does not decide whether Customer Zero may hold more than one workspace later; it fixes today's one.

## Evidence

- [Inventory and production observation](../../evidence/2026-12-13/customer-zero-identity-inventory.md)
- `packages/types/src/customer-zero.ts`
- `packages/types/src/tenant-authority.ts`
- `contracts/customer-zero-blueprint.ts`
- `config/environments/registry.json`
- `apps/platform/api/services/one-auth.ts`
- `services/intelligence/migrations/0001_create_tenant_config.sql`

## Pending evidence

- The founder's choice between option A and option D.
- A full read-only sweep of production D1 for the retired ids (the 2026-12-13 sample counted five tables per database).
- Whether `services/context-fetch/migrations/0003` has run on production `spineworkspace-spine-cache`.
- Neon fortress rows for Customer Zero, observed at an exact commit.
- A Customer Zero One Auth token observed carrying the canonical pair.
- PRs #21 and #22 reconciled with the accepted option.

## Proposed register entry

On `main`, `apps/platform/api/architecture-decisions.test.ts` accepts only `accepted` and `superseded`, so a `proposed` entry in `config/architecture/decision-register.json` fails the suite. This was observed on 2026-12-13 at line 27, and the rule is still there on 2026-12-17 at line 30. PR #21 widens that check. Until that change lands, the entry is kept here for review.

When the test accepts `proposed`, insert the entry verbatim.

If the founder accepts the proposal, the rules on `main` since 2026-12-17 apply:
1. Set `status` to `accepted`.
2. Add `requirementIds`.
3. Add or extend a requirement in `config/architecture/requirement-register.json` whose `linkedDecisions` names `customer-zero-canonical-identity`.

```json
{
  "id": "customer-zero-canonical-identity",
  "date": "2026-12-13",
  "status": "proposed",
  "title": "Customer Zero has one tenant id and one workspace id: iw-customer-zero and ws-iw-customer-zero",
  "decision": "Proposed (awaiting the founder): the identity plane owns one Customer Zero scope, tenant iw-customer-zero and workspace ws-iw-customer-zero, which production D1 already holds. Every other plane derives it. Synthetic fixtures use the same scope and are marked by evidence state, not by a separate tenant. No authorization compares a principal with a Customer Zero literal; it resolves the customer_zero runtime profile or a tenant classification. tenant-customer-zero, workspace-customer-zero and tenant-iw-101 become input-only, denylisted aliases. Alternative D keeps a separately named fixture tenant.",
  "evidence": [
    "docs/canonical/adr/ADR-2026-12-13-05-customer-zero-canonical-identity.md",
    "docs/evidence/2026-12-13/customer-zero-identity-inventory.md",
    "packages/types/src/customer-zero.ts",
    "packages/types/src/tenant-authority.ts",
    "contracts/customer-zero-blueprint.ts",
    "config/environments/registry.json",
    "apps/platform/api/services/one-auth.ts"
  ],
  "invariants": [
    "Customer Zero has one tenant id and one workspace id, owned by the identity plane",
    "Every other plane derives the pair; a test fails on a second literal",
    "A tenant id never encodes evidence state; synthetic is a label, not a tenant",
    "No authorization decision compares a principal with a Customer Zero literal",
    "Retired ids are accepted only at ingress, never emitted, and denylisted from fallback"
  ],
  "implementationStatus": "declared",
  "pendingEvidence": [
    "The founder's choice between option A and option D",
    "A full read-only sweep of production D1 for the retired ids",
    "Whether services/context-fetch/migrations/0003 has run on production spineworkspace-spine-cache",
    "Neon fortress rows for Customer Zero observed at an exact commit",
    "A Customer Zero One Auth token observed carrying the canonical pair",
    "PRs #21 and #22 reconciled with the accepted option"
  ]
}
```
