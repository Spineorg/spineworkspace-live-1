# Runtime, topology and authority decisions

**Date:** 2026-12-13
**Status:** Accepted by the founder. Supersedes the Bitbucket-primary cutover, Neon-auth wording, and the Service Management application assumptions recorded in earlier notes.

> **Amended 2026-12-15:** section 2's application set is superseded by [ADR-2026-12-15-01](../canonical/adr/ADR-2026-12-15-01-marketing-first-three-app-journey.md): the customer apps are Marketing, Platform and Workspace, and Docs is a separate supporting site. The register is authoritative ([decision register](../../config/architecture/decision-register.json)).

## 1. Release authority

GitHub `Spineorg/spineworkspace-live-1` is the only release authority. The repository moved organisations; it stays on GitHub. Bitbucket is not a release authority and no pipeline runs there.

The retained `bitbucket-pipelines.yml`, `tools/mirror/*`, and their tests are historical evidence. They are not part of the release path. Release manifests no longer digest the Bitbucket pipeline.

## 2. Applications

Three deployable applications:

| Application | Responsibility |
| --- | --- |
| `apps/marketing` | Public narrative, platform, services, workbench and company pages |
| `apps/platform` | Onboarding, integrations, context, Twin, governance, execution, administration, API |
| `apps/docs` | Versioned product, API, SDK and MCP documentation |

Workbench is a portable surface, packaged for deployment with Platform or embedded in an external host such as Netlify, Lovable, Replit, or a local development environment. It is not a fourth repository application.

Current state: `apps/workbench` still exists as a repository application and must be packaged; `apps/docs` does not exist yet.

## 3. Runtime

- Platform and services deploy to Cloudflare first.
- Frontends are static builds parameterised by the Platform API base URL, the Clerk publishable key and an allowed-origin list.
- The same frontend artifact is deployable to more than one host; hosting does not change the application contract.

## 4. Data

- **Neon Postgres** is the fortress database and system of record for durable business records, evidence, decisions, receipts and reconciliation.
- **Cloudflare** is the operational data layer: D1 for session and continuity state, KV for edge configuration, Durable Objects for governed coordination, queues for asynchronous work.
- The MySQL migrations in `packages/database/migrations` are legacy. No new schema may be MySQL-only. The migration or freeze decision is tracked as a follow-up.

## 5. Identity

Clerk is the identity provider behind One Auth. `ONE_AUTH_ISSUER`, `ONE_AUTH_JWKS_URL` and `ONE_AUTH_AUDIENCE` resolve Clerk values; `CLERK_ISSUER` and `CLERK_JWKS_URL` remain accepted aliases.

## 6. Journeys and commercial

- Founder Ops is journey 01. Account Success is not the launch journey and no longer leads the domain order.
- Pricing and payment canon still needs a public update. Razorpay is the default hosted path; Stripe is optional.

## Follow-ups

1. Package Workbench as a host-neutral surface and remove it from the repository application list.
2. Create `apps/docs` and move the Platform documentation into it, versioned against the released contract.
3. Define Neon schema ownership and either migrate or freeze the MySQL migrations.
4. Set the public pricing and payment canon.
5. Regenerate the architecture atlas engineering pages from `main`; the current pages cite closed PR #2 and Bitbucket revisions.
