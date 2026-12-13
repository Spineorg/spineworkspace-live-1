# Implementation acceptance and review matrix

Last verified: 2026-12-13

This matrix maps the supplied HTML/Claude analysis to the current implementation. It distinguishes implemented source, preview evidence, and acceptance still requiring a live environment.

## P0/P1 findings

| Review finding | Current disposition | Evidence and remaining gate |
| --- | --- | --- |
| Browser session lacked verified identity | **Implemented in source.** Clerk session tokens are forwarded as Bearer tokens through tRPC, and One Auth verifies issuer, audience, profile, tenant, and workspace claims. The standalone One Auth service remains discovery metadata, not the session authority. | Production acceptance still requires a real user and authoritative membership projection. |
| Onboarding used display names where foreign keys require IDs | **Fixed.** Plans resolve display names into canonical `tenantId` and `workspaceId` before hashing and persistence. Legacy plans that predate those fields resolve the same scope before principal comparison and provisioning without mutating the frozen plan hash. MySQL resolves existing scopes by slug/name; unknown production scopes fail closed instead of being written under invalid foreign keys. Development previews use deterministic IDs only. | A real MySQL provisioning/readback acceptance is still required. |
| Production startup could crash before health checks | **Fixed.** Onboarding storage and environment configuration now initialize lazily. Missing production configuration no longer crashes module import; liveness responds and readiness returns HTTP 503 `configuration_required` while protected data paths continue to fail closed. | Production boot regression verified over real HTTP startup. |
| Execution could claim reconciliation without provider evidence | **Implemented with an explicit real transport path.** Preview transport remains development-only and labeled as such. Governed execution now requires frozen plan → approval → provider execution → independent readback → reconciliation. | A live provider execution and independent readback remain unverified. |
| CI fixtures and deployment proof were incomplete | **Fixed.** Sandbox fixture files are tracked. Clean builds and the full Node 22 regression pass. Cloudflare zero/blank D1 and KV IDs now fail closed before deployment. | Real resource IDs and deployed acceptance are still required. No deployment is inferred from dry-run or preview state. |
| Marketplace compile and activation were limited | **Preserved as an honest boundary.** Current compiled catalogs report zero installable listings. Connector cards remain preview fixtures rather than a live tenant catalog. | Production connector activation and tenant-owned OAuth remain acceptance work. |

## 37-module reference matrix

All 37 reference modules now have a mapped product surface. Four modules previously reported absent—SDK Manager, Schema Registry, Entity360, and Documentation—have dedicated implementations. The Platform now has 76 registered modules and 42 explicit named route cases, with the Profile Toolkit consolidated inside the existing Fabric / Book of Records flow. Remaining operations views use shared evidence screens rather than invented runtime claims.

| Module group | Disposition |
| --- | --- |
| Overview, integrations, activation, bindings, MCP/capabilities | Implemented with preview evidence and explicit lifecycle boundaries. |
| Context, Fabric, memory, knowledge, continuity | Implemented with declared/sample/pending states; no fabricated canonical data. The Profile Toolkit separates User from Organization/Workspace memory and exposes books, lifecycle hooks, and sync evidence through tRPC and REST. |
| Governance, approvals, execution, audit, observability | Implemented with real contract and transport boundaries. Live provider evidence is still a separate acceptance gate. |
| Deployment, organization, roles, administration | Implemented with environment/deployment bindings and tenant-scoped authority. Production deployment is not claimed. |
| Usage, billing, developer portal, documentation | Implemented as contracts and screens. Payment collection and live metering are not claimed. |
| SDK Manager, Schema Registry, Entity360, Documentation | Implemented after the earlier absence findings. |

## Environment and deployment bindings

`config/environments/registry.json` now binds each profile to:

- Tenancy and frontend surfaces, including Customer Zero as `first_tenant` with no separate application.
- Deployment targets, approval requirements, and public/private boundaries.
- Persistence requirements and preview policy.
- Headless tRPC, REST, MCP, SDK, and host-observation routes.
- Liveness/readiness endpoints and an optional real gateway health probe.
- Vercel, v0, Lovable, Mintlify, Figma Make, Replit, and custom frontend-tool contracts. These tools consume the published headless contract rather than a hidden backend.
- GCP as an explicitly gated target: validate → plan → separately approved apply. The hook exports its declared project, region, and Bitbucket inputs to Terraform; no implicit apply is allowed.

## Customer Zero tenancy

Customer Zero is the first tenant of the unified Platform, embedded at `#/platform/customer-zero`. It is not a standalone application or a separate runtime. `apps/workbench` is only a compatibility wrapper. Preview fixtures remain disabled in production.

## Health and readiness

`/api/health` and `/api/health/ready` now report process and configuration evidence. Production readiness requires persistence and One Auth configuration. A configured `GATEWAY_HEALTH_URL` enables a real gateway probe with timeout, sanitized errors, and HTTP 503 on failure. Invalid or credential-bearing health URLs are rejected. Existing `/health` and `/health/ready` contracts remain available for compatibility.

## Final verification evidence

- Complete monorepo build from clean outputs: passed.
- Complete Node 22 `npm test`: passed, including 130 Platform API tests across 18 files, plus two Book of Records schema tests.
- Google Cloud: 31 source assertions and 6 repository tests passed.
- Python agent: 10 unit tests passed.
- Release manifests, skill index, deployment contracts, security suite, and consolidation suite: passed.
- CI correction (2026-12-12): main at `b653eb6` did not contain the described Docker smoke job or CI-contract file. Its lockfile also mismatched the dependency overrides. The follow-up review adds a dedicated smoke harness and supplies the missing workflow as an owner-applied patch; see [the runbook](ci/GITHUB_DOCKER_SMOKE.md). GitHub Actions is the only authorized runner for this separate environment. No container-free check counts as Docker execution.
- Browser checks: unified Work Dashboard, Workbench, Customer Zero, Service Management, Kimi observation, and responsive layouts passed with no browser errors or horizontal overflow. Profile Toolkit Organization/Personal switching, Books/Hooks/Sync tabs, book inspection, Personal empty state, and approval navigation also passed at desktop and 375px widths with zero console errors.

No production deployment, live tenant OAuth, payment collection, Terraform apply, Google ADK integration, canonical reconciliation, or successful GitHub-hosted/Bitbucket runner execution is claimed by this acceptance record.
