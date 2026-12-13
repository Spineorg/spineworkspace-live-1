# ADR-2026-12-13-03: One Customer Success domain boundary

**Status:** Proposed. Awaiting the founder's decision. No code, routing, data or hostname changes until this is accepted.
**Date:** 2026-12-13
**Decider:** Founder (pending)
**Relates to:** [ADR-2026-12-12-01](ADR-2026-12-12-01-unified-application-consolidation.md) (one implementation owner per surface) and [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) decision 8 (Founder Ops is the first journey; Account Success does not gate the first release).

## Context

Two workbench domains describe the same customers and the same role. Read from the repository on 2026-12-13:

| | `account-success` | `cs` |
|---|---|---|
| Workbench export | `accountSuccessWorkbench`, titled "TAM Workbench" | `csWorkbench`, titled "Customer Success Workbench" |
| Size | 30 views, 17 entities, 6 KPIs, 7 capabilities | 18 views, 4 entities, 3 KPIs, 2 capabilities |
| Manifest hostname | `account-success.spineworkspace.com` | `cs.spineworkspace.com` |
| Work package | `ACCOUNT_SUCCESS_PACKAGE` | aliased: `PACKAGE_ALIASES = { cs: "account-success" }` |
| Hostname routing (`domain-workbenches.ts`) | listed | not listed |
| Role views (`contracts/role-domains.ts`) | Account 360, Renewal risk, Onboarding, Executive briefing | Customer 360, Lifecycle, Success plans |
| Roles granted | Customer Success Manager | Customer Success Manager, Team Member |
| Customer Zero | one of the 18 handed-over domains | one of the 18 handed-over domains |
| Spine Schema workbench id | none | `customer_success` |
| Projection engine | | `cs` → `CUSTOMER_SUCCESS`; `cs.spineworkspace.com` → `cs` |

The two overlap:
- They share colour `#10B981` and the Customer Success Manager role.
- The `cs` views point at `account-success` component paths.
- The `account-success` capabilities carry `cs.*` ids (`cs.account.review`, `cs.renewal.manage`, `cs.engagement.log` …).
- Several KPIs duplicate each other (`health-avg` and `health-score-avg`, `nrr` and `net-retention`).
- The Customer Zero `cs` domain declares the entities `customer`, `success-plan`, `health-score`, `adoption` and `renewal`, which the `cs` workbench does not define.

Production is read-only evidence here. The Cloudflare custom domains read on 2026-12-13 show:
- `cs.spineworkspace.com` is served by the `spineworkspace-account-success` Worker.
- `account-success.spineworkspace.com` is served by `spineworkspace-marketing`, which is a solutions page.

In production, then, the Account Success application already lives at the `cs` hostname.

In the product canon, Account Success is a named solution (`BUILD_SEQUENCE.md` step 10, `MASTER_PLAN.md`, and the commercial wedge). Customer Success is not named separately. Technical Account Success is a distinct, technical domain and is not part of this decision.

## Options

### A. One domain: `account-success` (recommended)

1. `account-success` is the only Customer Success domain id.
2. `cs` remains an accepted *alias*. Work packages, role grants and projection resolution all resolve `cs` to `account-success`. `cs` is never a separate workbench, projection or Customer Zero domain.
3. `csWorkbench` is retired. Its distinct content moves into `account-success`:
   - the Lifecycle and Success plans views;
   - Customer 360 merged into Account 360;
   - the `churn-rate` KPI and the `cs.portfolio.review` capability;
   - the Customer Zero entities `adoption` and `health-score`.
   Duplicates are dropped.
4. The workbench title becomes "Account Success Workbench". "TAM" belongs to Technical Account Success.
5. The Spine Schema id `customer_success` maps to `account-success`.
6. Customer Zero hands over 17 domains instead of 18, and the acceptance checks become 119 instead of 126 (7 per domain). README and project-knowledge counts follow.

**Hostname sub-decision.**

- **A1 (recommended):** the workbench is served at `cs.spineworkspace.com`, as production does today. `account-success.spineworkspace.com` stays the marketing solutions page. No DNS change.
- **A2:** the workbench moves to `account-success.spineworkspace.com`, and `cs.spineworkspace.com` redirects to it. This changes production custom domains.

### B. Two domains with distinct boundaries

1. `cs` covers the post-sale lifecycle for Customer Success Managers: onboarding, adoption, health and success plans.
2. `account-success` covers commercial account management for account owners: Account 360, renewals, expansion and executive briefings.
3. The alias is removed. `cs` gets hostname routing and the Customer Zero entities. The `account-success` capabilities are renamed from `cs.*` to `account-success.*`. The KPIs are split so no metric is defined twice, and both get Spine Schema workbench ids.
4. Customer Zero keeps 18 domains.

B is more work, and it keeps two surfaces whose content overlaps today.

## Recommendation

Choose **A with A1**, for four reasons:
- the alias and the shared package already express the intent to merge;
- `account-success` is the richer and the named product;
- production already serves the Account Success application at the `cs` hostname;
- one implementation owner per surface is an accepted invariant.

Founder Ops is the first journey, so no release depends on splitting Customer Success.

## Consequences if A/A1 is accepted

- `packages/workbenches/src/cs/` is removed after its distinct content moves into `account-success`. `WORKBENCH_DOMAINS` and `DOMAIN_WORKBENCH_MAP` drop `cs`.
- `account-success` routing serves `cs.spineworkspace.com`. Both `packages/workbench-config/src/domain-workbenches.ts` and the projection hostname resolver map that host to `account-success`.
- `contracts/role-domains.ts` folds the `cs` views into `account-success`, and the role grants list `account-success` once.
- `contracts/customer-zero-blueprint.ts` merges the `cs` domain into `account-success`, and the Customer Zero tests and acceptance counts move from 18/126 to 17/119.
- A test asserts that exactly one Customer Success workbench is exported and routed, and that `cs` resolves to it.

## What does not change

- Technical Account Success.
- The Founder Ops first journey.
- No deployment and no production DNS change under A1.
- The Customer Zero data remains synthetic and labelled as such.
