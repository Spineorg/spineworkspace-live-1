# SpineWorkspace / SpineWorkspace — Agent Operating Guide

**Last updated:** 2026-09-15
**Purpose:** Give every coding agent immediate context about the project, architecture, and current state. This file is the runtime orientation and safety contract for every implementation agent — not generic coding instructions.

---

## What this project is

Canonical identity (ADR-2026-09-28-01): **SpineWorkspace** is the single
identity — company-facing brand, product, and platform (compact form is
canonical everywhere; "Spine Workspace" is informal prose only).
**Spine InnovTech Private Limited** (display: **Spine InnovTech**) is the
parent company / org name — the entity layer above SpineWorkspace
(ADR-2026-10-16-01, superseding the earlier "Spine InnovLabs" name).
Code identifiers keep `@spineworkspace/*`, repo/service names, and the
`spineworkspace` tenant slug. Leftover `integratewise-*` Cloudflare resource
names are inventory IDs, not product DNS. `integratewise.ai` is not a live host.

**Agent declaration (mandatory):** "I have read the Spine InnovTech constitutional documents"
Parent = Spine InnovTech Private Limited. Product = SpineWorkspace (`spineworkspace.com`).

> **SpineWorkspace:** the self-organizing shared workspace where humans and AI work from the same governed business context, each with its own continuity memory — the workspace around continuously assembled business context is the product.
>
> **Spine / Spine Fabric:** the governed contextual operating layer underneath the workspace — the living, adaptive data fabric that is the single source of truth for business context and connection state — through which every tool, host, human, and agent connects once and continues forever.
>
> **Spine Workbench · Spine Twin · Spine Marketplace · Spine Runtime:** the human work surface; the context-aware AI counterpart; the MCP/plugin/connector capability surface; and the governance-orchestration-execution plane.
>
> **Important:** The "Spine" is a data spine — a data fabric and governance substrate. It is NOT a biological spine, anatomy metaphor, or visual skeleton. When representing Spine in UI, documentation, or diagrams, use data-store imagery (fabric, graph, store, network) — never vertebrae, bones, or skeletal forms.

**Core thesis:** Business Context is the core Spine — the authoritative model of what exists, what happened, and what matters. KPIs are first-class Business Context — the decision layer that turns the model into attention. Signals turn KPI movement into attention; Work turns attention into accountable action; Capabilities make approved action possible; Verification turns action into trusted outcomes; Continuity preserves the story. Account is the commercial/customer anchor — the first core slice. Business data, events, and actions reach Spine through authorized capabilities — not through IW-owned connectors. Discovery is subordinate to Business Context and KPIs: it answers which permitted sources can supply the context this work needs. See Capability-First Connectivity Canon below.

---

## Continuity first: no agent starts as a silo (mandatory)

Every agent working in this repository (local or cloud: Kiro, Codex, Claude Code, Cursor, Antigravity, Copilot, Devin, Jules, opencode, Windsurf) reads the shared session state before doing anything else, and continues from it.

1. **Read the state first.**
   - On the founder's machine: `$SPINE_VAULT/iw-spine-memory/LATEST.md` (all agents, all repos), then `STATUS.md`.
   - In any checkout, including cloud sandboxes:

     ```bash
     git fetch -q origin continuity/sessions && git show origin/continuity/sessions:LATEST.md
     ```

2. **Continue; don't restart.** Pick up from the most recent relevant session. Do not redo work, re-open settled decisions, or create a parallel branch for the same problem. If you diverge, state why.
3. **Check before touching shared files.** If a recent session touched the same files, branch or problem, read its summary first.
4. **Leave a trace.**
   - Local sessions are summarized automatically every 30 minutes by `session-harvest.py`. It reads each tool's own history, read-only and redacted.
   - Cloud agents write the same content into their PR description: goal, decisions, files, commits and open items.
   - Summaries never contain secrets, tokens or customer data.

`continuity/sessions` is a data branch. Never merge it, branch from it, or edit it by hand.

---

## E2E-first delivery priority (founder directive — 2026-10-09)

**Founder batch delivery correction — 2026-10-28:** Finish the remaining release
repairs as one local batch, review the combined changes and run combined
validation before the final integration into `dev` and a single push. Do not
push each small fix or create a CircleCI run for each subtask. For this current
release repair, this consolidated local integration supersedes per-subtask
feature-PR pushes. Preserve the existing `dev → staging → main` promotion train,
source history, release evidence and publication approval boundary.

**Production-only verification sequence — 2026-10-28:** A source candidate must
pass affected local checks and its final CI gate before promotion. Under the
founder's production-only direction, `main` identifies the reviewed source
candidate; merging it does not establish a live release. Publication remains a
separate approved action with exact production schema/binding checks and captured
rollback versions/routes. Verify the published entry surfaces and the real
Descope/host/action/readback/return journey after the bounded rollout. Fixture
tests and public health checks do not replace authenticated live acceptance.
This sequence supersedes the older pre-main `live-verification` workflow gate;
that workflow contained obsolete/no-op checks and is not historical proof of
production readiness.

**Founder release timing correction — 2026-10-28:** Production publishing is on demand, not midnight-only. CI validates pushes and promotion branches; publication remains a separate protected action. Marketing owns every solution door across all 13 domains and existing aliases; Web owns workspace entry. See [current release policy](docs/operations/circleci-daily-release-policy.md).

**Founder deployment correction — 2026-10-28:** Development and production are
the active deployment environments. The separate TEST Worker fleet was removed
deliberately to avoid duplicate Workers; do not recreate it or treat its absence
as a release blocker. Continue through the existing production services after
local/dev and CI validation, exact production schema/binding checks and recorded
rollback preparation. Verify the live journey after each bounded rollout. Retain
Strict SSL, tenant isolation, governed execution and protected publishing. Local
test fixtures and historical TEST configuration are not deployment requirements.
Customer Zero is a tenant/profile, not a required separate Worker fleet. This
direction supersedes older instructions requiring a remote TEST release first.
The founder subsequently directed this release effort to production only:
validate changes locally, then update and verify existing production Workers.
Do not create another remote fleet or spend the release effort building out dev.

**Founder scope correction — 2026-10-27:** Complete the product end to end across
all 13 canonical domain solutions using the existing shared codebases. No domain,
including Account Success, is fixed as the first/final proving ground or YC demo.
The founder may choose any of the 13. Marketing, solution subdomains, signup/login,
onboarding and Workbench development must cover all domains; preserve existing
additional doors/aliases. A known solution entry must retain its context, and
generic entry must not silently default to Account Success. Use standard SaaS
product language, not example-workspace framing. See the current
[marketing delivery plan](docs/plans/2026-10-27-marketing-magic-ui-plan.md).

**Founder dev/main correction — 2026-11-03 (latest):** Active delivery is `dev → main`.
v0 may work directly on `dev` or pull current `dev`; do not automatically create
another v0/feature branch. No new feature branch or unrelated feature work while
any PR is open: continue that PR instead. Synchronize main back into dev after
every production-source promotion and before each new work session. Only dev and
main may trigger automatic Vercel Git deployments (dev = Preview, main = Production).
This supersedes the earlier V1 main-first exception and staging-required lane
rules for new work. Preserve staging/history; do not force-push or delete it.
See `docs/operations/dev-main-branch-policy.md`.

**Founder frontend-hosting direction — 2026-11-16:** The Spine Intelligence Platform stays
central, headless and authoritative in this repository. Lovable, Figma, Replit and comparable
tools may develop and host Workbenches; hosting confers no Platform authority. One Auth and One
Access remain the only identity and authorization authorities, and a tool's own sign-in is at most
an identity handoff the Gateway validates. Every frontend pairs through
[`contracts/frontend-pairing/`](contracts/frontend-pairing/README.md) (discovery → public ACK →
One Auth → One Access → connection manifest; discovery grants nothing) and keeps no user, tenant,
connector-binding or business-record authority of its own. Existing Lovable databases are
preserved until an approved, readback-verified migration. No production DNS change, publication,
service shutdown or database migration without separate approval. See
[ADR-2026-11-16-01](docs/canonical/adr/ADR-2026-11-16-01-headless-platform-externally-hosted-workbenches.md).
Workbenches are portable, extensible and customer-customizable at personal, workspace and
developer level, and teams may use, modify or replace frontends as they are comfortable: the
Platform publishes the Workbench definition and frontends render and extend it, and no
customization changes authorization, creates competing business truth or bypasses governance
(decision 9). **Founder priority — 2026-11-16:** the Discovery Agent path, which finds a
customer's existing applications through the ecosystem and carries them through consent, binding
and activation to verified use, comes first
([ADR-2026-11-16-04](docs/canonical/adr/ADR-2026-11-16-04-discovery-agent-first-for-existing-applications.md)).
That single first priority is superseded by the parallel tracks of ADR-2026-11-16-06; the Discovery
Agent lifecycle itself is unchanged.
Every Workbench, wherever it is hosted, uses the one Spine AI Model Control Plane: Models.dev
supplies metadata, and BYOK credentials, model selection, routing, metering and governed execution
stay in the Platform. No frontend holds provider keys or model policy
([ADR-2026-11-16-05](docs/canonical/adr/ADR-2026-11-16-05-one-spine-ai-model-control-plane.md)).

**Founder production-launch direction — 2026-11-16:** one company, one product ecosystem, one
Platform. Spine InnovTech's `spineinnovtech.com` is deployed from `SpineInnovTech/spinemarketing`
as the Worker `spineinnovtech-marketing`; SpineWorkspace's `spineworkspace.com` is `apps/marketing`,
which must never claim the company hosts. The Spine Intelligence Platform stays the only authority
and can be consumed without the first-party Workbench. Seven customer-facing solution compositions
sit on the Solution Entry Contract and the 13-domain ontology
(`packages/workbench-config/src/solution-compositions.ts`) and add no backend, identity system or
Twin. No frontend environment is the master: Figma Make, Lovable, Replit, v0/Vercel and custom
frontends proceed in parallel against one pairing contract, and an environment is ready only when
its deployed runtime passes the acceptance tests. Razorpay is the initial billing provider behind a
provider-neutral adapter
([ADR-2026-11-16-06](docs/canonical/adr/ADR-2026-11-16-06-one-company-one-product-ecosystem-one-platform.md)).

Read and follow [`docs/canon/E2E-FIRST-DELIVERY-DOCTRINE.md`](docs/canon/E2E-FIRST-DELIVERY-DOCTRINE.md) before delivery, testing, deployment or credentials work. One complete, demonstrably working user journey has priority over **routine secret rotation, API-key churn and optional vault/infrastructure cleanup**. Only a verified compromised credential, a credential directly blocking that journey, or an immediate material security requirement justifies a minimal repair. Do not turn these exceptions into broad key-rotation projects. Preserve authorization and secret-safety boundaries.

---

## Required reading order

Before proposing or implementing anything that touches product behavior,
schemas, projections, connectors, memory, governance, or execution:

1. `docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md` — constitutional product rule (SpineWorkspace / Spine InnovTech)
2. `docs/canonical/07-FULL-ARCHITECTURE-ASCII-MAP-AND-FLOWS.md` — **full architecture ASCII map** (YAML boot-first, flows A–D, linking, entry, execution; mandatory after `00`)
3. `docs/canonical/CONTEXT-FIRST-MASTER-IMPLEMENTATION-PLAN.md` — execution plan after `07` (Context Assembly is the product mechanism; ADR-2026-10-08-01). A merged PR is not product completion.
4. `docs/canonical/UI-UX-REFERENCE-GUIDE.md` — **canonical UI/UX reference guide** (UI Bakery, Coda, Linear, Superhuman — interaction quality for Workbench; ice-blue/blue/navy/white system; One Workbench → Authorized Domain → Application/Canvas → One Twin → Governed Execution)
4a. `docs/canonical/40-THREE-CORE-EXPERIENCES.md` — **V1 product structure**: Human Workbench · Twin Workbench · Platform Console on one platform (ADR-2026-11-13-01)
5. `docs/canon/README.md` — agent-ready operating pack index (step-by-step companions to `07`)
5. `docs/canon/ECOSYSTEM_MAP.md` — what exists, what each layer owns
6. `docs/canon/RUNTIME_FLOWS.md` — product loop, missing-context flow, dev-agent flow
7. `docs/canon/ACCESS_AND_PROFILES.md` — four profiles, environments, One Access claims
8. `docs/canon/SERVICE_AND_CAPABILITY_CATALOG.md` — service ownership, boundaries, real status
9. `docs/agent-context/AGENT-OPERATING-CONTRACT.md` — binding behavioral rules
10. `docs/canonical/` — 01 operating model, 18 glossary, ADRs (`ADR-2026-10-06-03` adopts `07`; `ADR-2026-10-08-01` adopts the execution plan), 17 gap register
11. `.devin/memory/BRAIN.md` — curated current-state brain; daily logs in `.devin/memory/YYYY-MM-DD.md`
12. Repository-local README, contracts, and tests for the area being changed
13. Public marketing copy: `docs/marketing/README.md` and `apps/marketing/lib/marketing-positioning.ts` before editing `apps/marketing`

### Source-of-truth order

When sources conflict, higher wins:

```text
Founder Canon / founder decisions
> docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md + ADRs
> docs/canonical/01 operating model + downstream canonical specs
> docs/canon/ operating pack + frozen contracts / Book of Record
> repository docs and ADRs
> implementation code
> generated audits / reports / inventories
```

Generated reports are evidence, never architecture authority. The superseded
`docs/architecture/SPINEWORKSPACE_CANONICAL_PRODUCT_MANUAL.md` is lineage
only — do not cite it as canon.

### Founder Platform Write-up use

Read `docs/canonical/FOUNDER-PLATFORM-WRITEUP-2026-09-16.md` before
working across services or making architecture-level changes.

It provides the product and ecosystem orientation for: SpineWorkspace,
SpineWorkspace Platform, Human Workbench, AI Workbench, Spine, Work,
One Access, connectors, MCP, governance, execution, verification,
continuity, and evidence.

It is explanatory founder canon, not a replacement for frozen contracts.

If it conflicts with a binding canonical contract or ADR:

1. stop;
2. identify the exact conflict;
3. follow the stated precedence rule;
4. update the gap/decision record before implementing a reinterpretation.

---

## Access profiles and environments

Every actor — human or agent — resolves through One Access to one of four
profiles. Full matrix: `docs/canon/ACCESS_AND_PROFILES.md`.

| Profile                 | Environments           | Rule of thumb                                     |
| ----------------------- | ---------------------- | ------------------------------------------------- |
| Base / Platform Owner   | local, dev, test, prod | Platform administration, not customer content     |
| Development Environment | local, dev, test       | Bounded changes + evidence; never production data |
| Customer Zero           | customer-zero env      | Full product loop inside one tenant boundary      |
| External Customer       | production             | Tenant-scoped, entitlement-scoped product loop    |

If the active profile cannot be determined, assume the narrowest and ask.
Tenant scoping (R20) is mandatory on every query. Deployment status is always
reported separately from code status.

---

## Repository structure

```text
spineworkspace-live/
├── apps/                    # Frontend applications
│   ├── web/                 # Main Next.js app (workbench, projections, views)
│   ├── platform/            # Platform console
│   ├── auth/                # Auth service
│   ├── workspace/           # Workspace app
│   ├── marketing/           # Marketing site
│   └── ...
├── services/                # Cloudflare Workers (backend)
│   ├── spine/               # CANONICAL SPINE — entity store, workbench discovery
│   ├── connector/           # Connector service — OAuth, sync routing
│   ├── pipeline/            # Normalizer, canonical writer, memory promoter
│   ├── gateway/             # API gateway, auth, routing
│   ├── hermes/              # Execution runtime
│   ├── govern/              # Governance runtime
│   ├── twin-orchestrator/   # Twin reasoning, proposals, coordination
│   ├── intelligence/        # AI agents, triage, synthesis
│   ├── projection/          # Projection engine
│   ├── loader/              # Data loader from connectors
│   ├── normalizer/          # Data normalization
│   ├── signals/             # Signal engine
│   ├── knowledge/           # Knowledge base
│   ├── continuity/          # Continuity assembler
│   ├── task-management/     # Task scheduling, cron
│   └── ...
├── packages/                # Shared packages
│   ├── spine-schema/        # CANONICAL SCHEMA — types, KPIs, field definitions
│   ├── spine-entities/      # Entity type definitions
│   ├── projection-engine/   # Projection composition
│   ├── context-contracts/   # Context assembly contracts
│   ├── contracts/           # Shared contracts
│   ├── types/               # Shared TypeScript types
│   ├── connectors/          # Connector implementations
│   ├── workbenches/         # Workbench configurations
│   └── ...
├── sql-migrations/          # ALL database migrations (Neon Postgres + D1)
├── docs/                    # Documentation
├── scripts/                 # Build, deploy, verification scripts
└── tests/                   # E2E, functional, edge tests
```

---

### Repository boundary (ADR-2026-11-12-03)

This repository is the **Spine Intelligence Platform**. `apps/web` (the Workbench) and `apps/marketing`
(the public site) are product apps: customers of the platform. They stay in this repository, one of five
frontend applications (`apps/platform`, `apps/web`, `apps/admin`, `apps/marketing`, `apps/docs`), per
[ADR-2026-11-25-01](docs/canonical/adr/ADR-2026-11-25-01-five-application-canonical-monorepo.md), which
supersedes only the extraction decision in ADR-2026-11-12-03. The boundary below still applies.

- A product app reaches the platform only through the published surface (`@spineworkspace/sdk`,
  `@spineworkspace/contracts`, `@spineworkspace/design-system`), HTTPS APIs and MCP.
- Platform code (`services/`, `packages/`, other `apps/`, `scripts/`, `tests/`, `tools/`) never imports a product app.
- Platform logic and platform credentials do not go into a product app. Put them behind a platform API.
- Architecture rule R25 enforces the import side against `config/governance/repository-boundary-ledger.txt`.
  New coupling fails the gate; when you remove coupling, delete its ledger line
  (`pnpm run report:repository-boundary -- --prune`). Do not add ledger lines.

**Platform surfaces and Console wiring ([ADR-2026-11-12-04](docs/canonical/adr/ADR-2026-11-12-04-platform-surfaces-hosts-and-console-wiring.md)).**

- **Two boards.** `apps/platform` is the customer Platform Board on `platform.*`. The Control Board is
  operator-only, and operator authority is checked on the server. Hiding navigation is not authorization.
- **Seven hosts** (`auth`, `onboarding`, `connector`, `platform`, `mcp`, `marketplace`, `admin`) have
  fixed responsibilities. The ADR records them as the target, not as deployed. Change no DNS or route until
  that host has been verified.
- **Access contract.** A Console's server side calls authenticated platform APIs only, never a database
  with privileged credentials.
- **Proof.** A view is wired only when its runtime path is proven. A 200 response or a stored credential is
  not proof.
- **Burn-down.** Track the work in the
  [Console wiring matrix](docs/operations/platform-console-wiring-matrix.md). Raise a row only with evidence.

---

## Two databases, two purposes

**Storage authority:** The Business Context Spine is the canonical **logical** authority — physical placement is an implementation/deployment decision, not product semantics (Founder Canon §5.3; see `docs/canonical/adr/ADR-2026-09-15-01-physical-storage-authority.md` for the current record-to-store map). No single database "is" the Spine.

### Neon Postgres (Business Context Spine — department tables)

Account-centric operational spine. All department tables reference `spine.account(account_id)`. Tenant-scoped access is mandatory on every query (architecture rule R20).

Key migration: `sql-migrations/055_adaptive_spine_12x11_full.sql`

```text
spine.account (ROOT ANCHOR)
  ├── spine.contact, spine.goal, spine.metric, spine.signal
  ├── sales.deal, sales.opportunity
  ├── marketing.campaign, marketing.interaction_event
  ├── revops.quota, revops.forecast, revops.kpi
  ├── cs.account_health, cs.renewal, cs.outcome, cs.risk_register
  ├── support.ticket, support.csat
  ├── eng.sprint, eng.incident, eng.deploy
  ├── product.feature, product.usage_metric
  ├── finance.invoice, finance.payment, finance.rev_rec_schedule
  ├── legal.contract, legal.clause, legal.obligation
  ├── hr.employee, hr.comp_band, hr.engagement, hr.attrition_risk
  └── industry_saas.*, industry_ps.*, industry_hc.*, industry_edu.*, industry_mfg.*
```

### D1/SQLite (edge entity store + operational state)

Edge-resident entity store (generic records with JSONB payload), promoted organizational memory, personal memory, AI continuity stores, connector catalog, sync/jobs/webhooks state, and tenant config. `org_memory` is the **authoritative organizational-memory plane** (ADR-2026-09-16-01): all org-memory writes land under its governed lifecycle (`staging`/`approved`), including consolidator output; the Neon `spine.memory_*` family is a reserved future placement, not a live authority. True rebuildable cache lives in KV namespaces — do not treat these D1 planes as disposable cache.

Key migration: `sql-migrations/080_canonical_spine_entities.sql`

```text
spine_entities, spine_relationships, spine_timeline
spine_entity_resolution, spine_tenant_config, spine_root_concepts
connections, connectors, sync-jobs, webhooks, schemas, capabilities
```

---

## Canonical schema package (`packages/spine-schema/`)

This is the TypeScript schema layer. Key files:

### Core architecture

| File                       | What it is                                                                   |
| -------------------------- | ---------------------------------------------------------------------------- |
| `spine-database-schema.ts` | Maps 1:1 to actual Neon + D1 tables (60+ interfaces)                         |
| `account-anchor.ts`        | Universal Account Anchor, BridgeKeys, ActivityCounters, Connector governance |
| `universal-envelope.ts`    | Universal Spine Record Envelope (26 fields)                                  |
| `entities.ts`              | Root concepts (Organization, Person, Team, etc.)                             |

### Domain schemas

| File                                       | Domains covered                              |
| ------------------------------------------ | -------------------------------------------- |
| `account-intelligence.ts`                  | Account Intelligence (14 tables, 233 fields) |
| `domain-schemas/account-success-domain.ts` | Account Success + Technical Account Success  |
| `domain-schemas/revenue-domain.ts`         | Sales + Marketing + Content                  |
| `domain-schemas/operations-domain.ts`      | Finance/RevOps + Business Ops + Ops          |
| `domain-schemas/product-service-domain.ts` | Product Engineering + Service + Support      |
| `domain-schemas/internal-domain.ts`        | Personal + HR + Legal + Founder Ops          |

### KPI and signal layer

| File              | What it is                                        |
| ----------------- | ------------------------------------------------- |
| `kpi.ts`          | 71 KPIs with 12 business context fields each      |
| `kpi-families.ts` | 13 KPI families with signal→work chains           |
| `signal.ts`       | Signal contract (26 fields) + createSignalFromKPI |
| `work.ts`         | Work contract (32 fields)                         |

### Business context

| File                            | What it is                                               |
| ------------------------------- | -------------------------------------------------------- |
| `business-context.ts`           | 10 Universal Field Groups + 13 Domain Context interfaces |
| `business-domain-coverage.ts`   | 13 domain coverage registrations                         |
| `canonical-object-inventory.ts` | Full field definitions for 32 canonical objects          |

---

## The governing principles

1. **Account is the root anchor.** Every meaningful event must resolve to an `account_id`.
2. **Bridge keys connect everything.** `linked_initiative_id`, `linked_feature_id`, `linked_ticket_id`, etc.
3. **Count everything that happens across an account.** Activity counters track the pulse.
4. **Capabilities resolve through Spine; connections stay with their owning environment.** Spine records capability references, evidence, and health — not provider credentials.
5. **Prefer Spine for contextual reads; source systems remain authoritative.** Reconciliation and freshness checks may require direct source observation.
6. **Progressive data maturation.** Stage1 (visibility) → Stage2 (diagnosis) → Stage3 (optimization).
7. **Traceability first, context second.** Bridge keys on Day 1. Rich fields grow with adoption.

### The fixed sidebar — locked statement

> **The SpineWorkspace sidebar is fixed.**
>
> Home, My Work, Communications, and Personal are common workspace surfaces
> for every authorized user.
>
> Work is the sole dynamic primary area. It is rendered through
> `apps/web/components/l1` as an authorized, Spine-derived domain projection
> resolved by Role × Department × Industry × Workspace Policy and current
> work/entity context.
>
> Platform is a shared capability layer supplied by `apps/platform`.
> Connected Ecosystem is a Platform subsection.
>
> Administration is permission-aware organization and workspace control.
> Plan & Usage is an Administration subsection.
>
> The sidebar does not change its primary structure by domain. Only the Work
> projection changes.

Personal belongs to the user's separate personal-context and continuity
boundary. It must not silently become Business Context. The browser renders
only authorized projections — never Business Context, credentials, raw
connections, KPI computation, signal generation, governance decisions, or
external execution authority.

Canonical sidebar, ownership, and the `l1/` ↔ `apps/platform` dependency
direction live in `docs/canonical/UI-DOCTRINE.md`. "Fixed" = fixed navigation
grammar, not universal visibility — visibility is permission- and
entitlement-aware.

### Temporary rule — generated artifacts vs spreadsheet importer drift

The spreadsheet importer (`tools/scripts/spreadsheet-importer`) is currently
unable to reproduce the committed generated artifacts safely. The committed
generated files (e.g. `packages/workbench-config/src/generated/navigation.ts`)
are the **active operational input** — the consumed, tested working truth —
but they are NOT the canonical source. The intended canonical source remains
the spreadsheet/importer system; it is currently drifted.
`check:generated-spreadsheets` is red and is a known tooling integrity gap
(tracked in `docs/TRACEABILITY.md`).

Until importer reconciliation is complete:

1. Do not run full generated-artifact regeneration on the working branch.
2. Do not use `git checkout HEAD -- <generated-file>` while unrelated WIP exists.
3. Treat generated navigation changes as L2 changes: preserve a patch or
   commit before mutation, run narrow tests, and record importer drift
   explicitly.
4. Reconcile importer and all affected generated artifacts in a dedicated
   branch — source data, importer logic, output artifacts, and tests in one
   atomic change.
5. Do not mix importer reconciliation with Customer Zero runtime work —
   generation reconciliation produces large noisy diffs across four artifacts
   and must not sit beside signal, Work, Account UI, or governed-execution
   changes.

### Visual QA gate rules

- Use the repository's ESLint and TypeScript commands as the authoritative
  validation; IDE diagnostics are not automatically repository defects
  (e.g. TS 6/7 forward-migration warnings against the repo's pinned TS).
- Do not use `as any` to access QA browser globals. Add or update the typed
  declarations in `tests/visual/qa-window.d.ts`.
- A visual/vision gate must validate both that the current runner completed
  successfully AND that the current review passed. Never accept stale
  artifacts, cached review JSON, or prior-run evidence as proof of the
  current run.
- Classify a test failure before modifying product code: assertion failure,
  environment failure, startup race, stale artifact, dependency failure, or
  parallelization flake.
- A flake is not fixed merely because an isolated rerun passes. Record its
  trigger, evidence, current disposition, and planned mitigation (see
  "Known test-runtime risk" in `tests/visual/README.md`).

### Autonomous Editing Policy

Only one autonomous code-writing agent may have repository write access
during a bounded Development Work session.

Before editing:

1. Read the assigned Development Work record.
2. Confirm branch, allowed paths, and required validation commands.
3. Record the baseline Git status and commit SHA.
4. Do not modify files outside approved scope.

After editing:

1. Run the required lint, typecheck, test, and/or release-gate commands.
2. Run `git diff --check`.
3. Report every changed file.
4. Record validation evidence and unresolved risks.
5. Write a Continuity Bridge checkpoint.

IDE diagnostics are not automatically repository defects.
Repository validation commands and frozen contracts are authoritative.

Do not use `as any` to bypass uncertain payload shapes.
Validate or narrow unknown data at the boundary.

Do not apply unrelated lint cleanup, TypeScript migration work, code
formatting, dependency updates, or deployment changes in a focused task
unless explicitly authorized.

### Temporary rule — external file-mutation guard

A parallel AI agent with a root-scoped filesystem MCP writer was observed
mutating source files mid-session on 2026-09-15 (stray tokens prepended to
first-line imports). Until it is eliminated or rescoped:

1. Run `git diff --check` before staging.
2. Scan first lines of modified source files for injected tokens
   (`.githooks/pre-commit` does this when `core.hooksPath` is set).
3. Verify the diff matches intent — never commit a line you did not write.
   Tracked in `docs/TRACEABILITY.md` (tooling integrity, item 2).

---

## Branching discipline — main only

Current policy: [ADR-2026-11-26-01](docs/canonical/adr/ADR-2026-11-26-01-consolidation-and-final-state.md),
decision 1. It supersedes the [dev/main branch rules](docs/operations/dev-main-branch-policy.md) of 2026-11-03.

1. **main only:** `main` is the only long-lived branch. `dev` and `staging` are retired.
   `continuity/sessions` holds session memory, has its own history and never merges.
2. **One branch per agent:** every agent (Claude, Cursor, Grok, Replit, v0, Lovable output) starts its branch
   from current `main`, pushes only to that branch and lands through a pull request into `main`.
3. **Harvest, never dump:** a tool's workspace export is harvested by asset type; it is never pushed wholesale.
4. **Preserve history:** never force-push `main` or rewrite another author's branch. Delete a branch once its
   pull request merges or closes; keep superseded work as an `archive/<date>/<branch>` tag before deleting.
5. **Separate code and release:** source merge is not live acceptance. Keep Neon Auth, tenant isolation,
   deployment provenance, release gates and rollback proof. CircleCI releases from `main` only.

`scripts/branch-guard.sh` still encodes the retired dev-first flow; do not use its `pre-branch` or `work-dev`
commands until it is updated for main-only.

Local preflight checks cannot prevent arbitrary local `git branch` commands or
configure GitHub/v0 server settings. Required server rules and v0's selected Git
branch must be independently verified. The current setup PR may finish on its
existing branch rather than violating this rule by creating another branch.

---

## Commit convention — every commit must prove it

This repo's standard: **a commit message is not a claim, it is evidence.** Every
commit must carry proof, and every meaningful commit must produce or update a
`docs/CHANGELOG.md` entry stating what changed, why it matters, what proves it,
what remains unproven, and which product path it advances.

Footer format (block or inline `Proof:` lines both accepted):

```text
feat(signals): wire KPI evaluation trigger to canonical write

<why the change exists — the "why", not the "what">

Proof: pnpm --filter ./services/signals exec tsc --noEmit — clean
Proof: vitest src/kpi-evaluator.test.ts — 23/23 pass
Proof: node scripts/validate/check-architecture-boundaries.mjs — 22/22 pass

Boundary: work instantiation consumer pending; no deployment performed.
Trace: SPINE-KPI → SPINE-SIG
Evidence: docs/evidence/2026-09-15/kpi-signal-foundation.md
```

Proof burden scales with blast radius:

| Level               | Examples                                                                  | Required                                            |
| ------------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| L0 Mechanical       | Typo, formatting, comment, docs-only                                      | `Proof: n/a — <reason>`; Boundary/Trace recommended |
| L1 Local behavior   | Pure function, schema type, mapper, UI component, test fix                | Real `Proof` + `Boundary` + `Trace`                 |
| L2 Product/runtime  | DB write, auth, queue/event, signal, Work, UI projection, external action | L1 + changelog entry + evidence artifact            |
| L3 Release/security | Deploy, auth change, migration, provider, data change, policy             | L2 + release evidence + rollout/rollback notes      |

Rules:

- Each `Proof` names a check actually run, with its real result. Do not claim
  "tests pass" you did not run. Pre-existing failures are honest proof too:
  `0 new errors (N pre-existing)` is valid; hiding the baseline is not.
- `Proof: n/a` is accepted only for L0 mechanical/docs-only changes — the
  checker enforces this.
- Emergency exception: an L2/L3 incident/rollback/hotfix may ship with
  `Evidence: n/a — incident reference: INC-<id>`. The incident ID is required
  (enforced). This creates a **pending evidence obligation**: the associated
  traceability row stays `In progress`/`Blocked`, a follow-up evidence commit
  is required, and the row may not reach `Release-ready` until the evidence
  is attached.
- `Boundary:` states what the change does NOT prove. `Trace:` names the product
  path (`SPINE-CTX`, `SPINE-KPI`, `SPINE-SIG`, `SPINE-WORK`, `SPINE-PROJ`,
  `SPINE-UI`, `SPINE-TWIN`, `SPINE-ECO`, `SPINE-CAP`, `SPINE-GOV`,
  `SPINE-EXEC`, `SPINE-VERIFY`, `SPINE-AUTH`, `SPINE-MEM`, `SPINE-OPS`,
  `SPINE-SEC`, `SPINE-DOC` — see `docs/CHANGELOG.md` header). `Evidence:` links
  the artifact under `docs/evidence/YYYY-MM-DD/`.
- Docs-only commits still carry proof — `Proof: docs-only change; no runtime
behavior affected`.
- Evidence is redaction-first: no tokens, customer identifiers, unredacted
  screenshots, or raw infra config — see `docs/evidence/README.md`.
- Enforcement: `scripts/validate/check-commit-proof.mjs` validates HEAD or any ref
  (`node scripts/validate/check-commit-proof.mjs <ref>`). A `commit-msg` hook ships in
  `.githooks/` — enable once per clone with
  `git config core.hooksPath .githooks`.
- History: `scripts/inventory/audit-commit-proof.mjs` audits previous commits for the
  evidence they actually carry and writes a ledger to `docs/canonical/`.
  Previous commits are classified, not rewritten — a commit cannot
  retroactively claim checks that were never recorded.
- **Dependency-order rule (frozen): a consumer must not land before the
  contract/type it requires.** Required order: (1) shared type or contract,
  (2) shared resolver/configuration, (3) consumer/UI, (4) tests and evidence.
  For a multi-commit series, each commit should either be independently valid
  or be clearly marked as part of a protected, non-bisectable stack — prefer
  independent validity. Do not rewrite published history to repair older
  intermediate commits; record the sequencing debt in `docs/TRACEABILITY.md`.
- The release decision lives in `docs/TRACEABILITY.md`: a release is declared
  when the trace map shows the required user journey proven end to end —
  not by commit count or passing builds. Status vocabulary is strict
  (Proven / Proven locally / Integrated / Demonstrated / Release-ready /
  In progress / Pending / Blocked / Historical / Superseded) — never "done"
  or "live" without one of these.
- CI validation: `scripts/validate/check-evidence.mjs` scans `docs/evidence/` for
  forbidden secret patterns, enforces the traceability status vocabulary, and
  verifies referenced evidence files exist.
- Boundary: Git records intent and implementation proof. Runtime observability
  (execution traces, tenant audit events, provider outcomes, metrics, deploy
  logs) records what the deployed system actually did — the changelog never
  replaces it.

---

## Key services and what they do

### `services/spine/` — The Canonical Spine

- `schema.sql.ts` — D1 schema (connections, connectors, sync-jobs, webhooks)
- `canonical-store.ts` — Entity CRUD, relationships, timeline, entity resolution
- `entity-store.ts` — Generic entity store backed by D1
- `neon-workbench.ts` — Neon Postgres routes for discovery, activities, entities, knowledge, memories

### `services/connector/` — Connector Service

- Routes to loader, MCP, store via service bindings
- OAuth via Nango
- Capability dispatch through governed path

### `services/pipeline/` — Normalization Pipeline

- `normalizer/normalize.ts` — Validation, dedup, trust scoring, version management
- `canonical/canonical-writer.ts` — Canonical promotion
- `memory-promoter.ts` — Memory promotion through triage→governance→publish

### `services/workbench/` — Workbench Edge BFF (ADR-2026-10-03-01)

- Cloudflare Workers + Static Assets + thin Edge BFF for the human Workbench
- Browser → Workbench Edge → Service Binding → Gateway (never a second backend)
- Work host aliases (`sales`, `finance`, …) share this Worker; hostname is projection hint only
- `apps/web` UI build attaches as Static Assets (OpenNext/vinext or Vite — Next.js today)

### `services/gateway/` — API Gateway

- Auth, routing, tenant resolution
- Public API surface

### `services/hermes/` — Execution Runtime

- Orchestrates approved execution
- Retries, tool coordination, outcome collection

### `services/govern/` — Governance Runtime

- Authority, risk, approval evaluation
- Policy enforcement

### `services/twin-orchestrator/` — Twin Runtime

- Reasoning, proposals, proactive monitoring
- OODA loop (Observe, Orient, Decide, Act)

---

## SQL migrations

All migrations live in `sql-migrations/`. Key ones:

| Migration                                            | What it does                                         |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `055_adaptive_spine_12x11_full.sql`                  | Complete Neon schema: 12 departments × 11 industries |
| `080_canonical_spine_entities.sql`                   | D1 entity store, relationships, timeline, resolution |
| `033_spine_accounts_intelligence.sql`                | Account intelligence tables                          |
| `051_tenant_spine_config.sql`                        | Tenant configuration                                 |
| `085_spine_mapping_plane.sql`                        | Versioned field mapping                              |
| `086_spine_operational_business_expected_fields.sql` | Expected fields per entity type                      |
| `087_neon_operational_business_views.sql`            | Neon views for operational data                      |

---

## What was built in the last session (2026-09-05)

### Commits:

- `cbe82d8c` — Canonical object inventory, 13-domain coverage, role workbooks, KPI enrichment
- `7d8cc4fb` — Account-centric architecture, domain schemas, real DB schema mapping

### What was added:

1. **`spine-database-schema.ts`** — 60+ interfaces mapping 1:1 to actual database tables
2. **`account-anchor.ts`** — Universal Account Anchor, BridgeKeys, ActivityCounters, Connector governance, CrossDomainTrace, DomainMaturation
3. **`domain-schemas/`** (5 files) — All 15 domains with 77 interfaces and 1,373 fields
4. **`canonical-object-inventory.ts`** — 32 canonical objects with full field definitions
5. **`kpi-families.ts`** — 13 KPI families with signal→work chains
6. **`business-domain-coverage.ts`** — 13 domain coverage registrations
7. **`kpi.ts` enrichment** — 71 KPIs with 12 new business context fields each
8. **`account-intelligence.ts`** — 14 tables, 233 fields matching the Accounts Intelligence reference

---

## What the next agent should know

### The schema is now comprehensive but not yet wired

The TypeScript types exist but they're not yet connected to:

- The actual Neon Postgres queries in `neon-workbench.ts`
- The projection engine
- The workbench UI
- The normalizer's entity type resolution

### The connective tissue is defined but not enforced

`BridgeKeys` (20 foreign keys) and `AccountActivityCounters` (45 counters) are defined in `account-anchor.ts` but not yet:

- Populated by the normalizer
- Queried by the projection engine
- Displayed in the workbench

### The connector governance model is defined but not implemented

`ConnectorConnection` with `connected_by_host` and `is_primary_for_category` is defined but the actual duplicate-connection-blocking logic needs to be implemented in the connector service.

### The KPI enrichment is complete but not surfaced

71 KPIs have `business_question`, `decision_impact`, `data_sources`, `good_looks_like`, `bad_looks_like` etc. but these aren't yet:

- Used by the Twin for context assembly
- Shown in the workbench
- Used for signal generation

### Priority next steps

1. Wire `spine-database-schema.ts` types to actual Neon queries
2. Wire Capability Resolver into connector service dispatch path
3. Populate `AccountActivityCounters` from real event data
4. Surface KPI business context in the workbench
5. Implement `CrossDomainTrace` following bridge keys

---

### Capability-First Connectivity Canon

SpineWorkspace does **not** own provider connectors or provider connections as its primary integration model.

SpineWorkspace operates above the connector layer.

Business data, events, observations, and actions reach Spine through authorized capabilities supplied by:

1. **Host-controlled capabilities** — host MCP servers, host plugins, host APIs, host-connected tools, customer-controlled execution environments.
2. **Managed capability providers** — Pipedream, Composio, or equivalent managed providers.
3. **IW-native adapters** — SpineWorkspace-maintained provider adapters used only when the required capability cannot be supplied through the preferred paths.

The canonical precedence is: **Host-controlled → Managed provider → IW-native**

`packages/capability/` is the architectural boundary for external execution.

Work, Twin, Spine, Business Context, and other upstream systems express semantic capability intents such as `crm.account.update`. They must not request `SalesforceConnector.updateAccount` or `Pipedream.runAction`. Provider, transport, authentication, token handling, endpoint selection, SDK implementation, and execution mechanism are resolved behind the Capability Plane.

#### Connection ownership

The system that owns the connection retains responsibility for that connection.

- A ChatGPT-hosted Salesforce connection remains host controlled.
- A customer-operated Salesforce MCP remains customer controlled.
- A Pipedream-managed connection remains managed-provider controlled.
- An IW-native Salesforce adapter may use SpineWorkspace-owned connection infrastructure.

Spine retains connection references, capability metadata, provenance, authority information, health state, execution evidence, and reconciliation state **without taking custody** of the underlying provider credential.

#### Resolution

Every external execution begins as a `CapabilityIntent`. The Capability Resolver determines whether an authorized execution capability exists.

Resolution order:

1. Resolve an eligible host-controlled capability.
2. If none exists, resolve an eligible managed-provider capability.
3. If none exists, resolve an eligible IW-native adapter.
4. Otherwise return an explicit unresolved capability result.

An authorization failure is not equivalent to capability absence. If a host capability exists but the actor is unauthorized to use it, resolution returns `authorization_denied`. The resolver must not bypass that denial by falling through to another transport.

#### Connector boundary

A connector is an execution adapter. It is **not** the architectural center of SpineWorkspace, the canonical representation of a business capability, the owner of all provider connections, or the universal execution plane.

`services/connector/` and `packages/connectors/` serve only execution paths that require SpineWorkspace-controlled adapters. Host-controlled capabilities may execute without passing through the Connector service.

#### Source-system authority

Source applications remain operational systems of record for the domains they own. Spine maintains normalized Business Context, continuity, relationships, Work, evidence, memory, and reconciled state. The Workspace normally reads from Spine, but the runtime may read or observe authoritative source systems for capability execution, freshness checks, evidence collection, reconciliation, conflict detection, or provider-authoritative verification.

#### Canonical execution path

```text
Business Need / Signal / Work / Twin / Host
                  |
                  v
           CapabilityIntent
                  |
                  v
        Capability Resolver
                  |
       +----------+-----------+
       v          v           v
     Host      Managed     IW-native
   capability   provider      adapter
       |          |           |
       +----------+-----------+
                  v
          Bound Capability
                  |
                  v
             Governance
                  |
                  v
             Execution
                  |
                  v
         Source Application
                  |
                  v
         Observe / Evidence
                  |
                  v
           Reconciliation
                  |
                  v
                Spine
```

#### Governing rules

1. **Business intent is transport-independent.**
2. **Spine requests capabilities, never connectors.**
3. **Host-controlled execution is preferred.**
4. **Managed capability providers are fallback execution infrastructure.**
5. **IW-native adapters are exceptional compatibility paths.**
6. **Connection ownership remains with the environment that created and controls the connection.**
7. **Authorization failure is terminal and must never be bypassed through resolver fallback.**
8. **Provider implementation details must not leak into Work, Twin, Spine, or Business Context contracts.**
9. **All consequential execution remains subject to governance, authority, evidence, and reconciliation.**
10. **Source applications remain authoritative for the operational domains they own; Spine maintains the shared Business Context and continuity across them.**

### MCP estate — frozen config architecture (2026-09-18)

The agent-facing MCP surface is governed by three config layers. **Persist broadly, discover dynamically, resolve semantically, activate minimally, govern execution.**

1. **L1 — `config/capabilities/mcp-global.json`** is the canonical registry: every MCP/plugin/API SpineWorkspace knows (~77 entries). Each carries `state` (registered/configured/authenticated/available/degraded/disabled/revoked/unreachable/deprecated), `activation` (dormant/eligible/active), `owner_plane`, and semantic `capabilities`. Persisted ≠ loaded: `disabled`/`deprecated` entries stay for audit.
2. **L2 — tenant catalog**: what this org has connected/licensed/authorized (tenant bindings, health, scopes — runtime data, not this file).
3. **L3 — `config/profiles/<profile>.json`**: per-workload projections. `always_loaded` is the only static surface; everything else resolves through `iw-spine` via `CapabilityIntent` → discovery → binding → govern → execute.

**Hard rules:**

- **One public agent gateway**: `https://mcp.spineworkspace.com/mcp` (`iw-spine`). `mcp.spineworkspace.com`, `spine.spineworkspace.com/mcp`, and `spineworkspace-mcp-bridge.mjs` are legacy/internal — never expose them as agent surfaces. `api.spineworkspace.com` is the platform API, not an MCP authority.
- **Two planes stay separate**: OmniRoute is the model gateway (IntelligenceIntent → Model Router → `iw-*` combo → provider/model). Spine MCP is the capability gateway (CapabilityIntent → resolver → tool/provider). Neither absorbs the other; agents never see provider/model topology.
- **Generated IDE configs are projections, not sources.** The four project files committed here (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, the `mcp` section of `opencode.json`) are rendered by `pnpm mcp:agents` (`scripts/mcp/render-agent-configs.mjs`): the engineering profile's `always_loaded` servers plus each client's extras in `config/capabilities/agent-clients.json`, with connection details from `mcp-global.json`. `pnpm mcp:agents:check` fails on drift (part of `validate:config`); `pnpm mcp:agents:probe` contacts every server. User-level configs (`~/.cursor/mcp.json`, `~/.claude.json`) stay with **Perplexity Command Center** (local developer control plane). Do not hand-edit either — update `mcp-global.json` / profiles / `agent-clients.json` and regenerate. Do not build a third IDE-sync path.
- **Semantic names only.** Agents and skills reference capabilities (`crm.account.update`, `email.send`), never servers (`hubspot`, `salesforce-mcp`). Capability contracts live in `packages/capability` + `config/capabilities/capability-registry.json`.
- **Secrets stay referenced.** Configs carry `${VAR}`/`${input:VAR}` only; values resolve via Infisical `iw-providers` or the client env. A literal secret in any config is a P0 defect — see Commit convention.
- **New MCPs/plugins are registered, not added to configs.** Add to `mcp-global.json` with correct lifecycle state; they become discoverable through the gateway automatically.

---

## Agent session protocol

### Start protocol — before writing any code

1. Identify repository, branch, environment, and assigned Work ID.
2. Read this file and follow the Required reading order above.
3. Read the relevant catalog entries and contracts for the services touched
   (`docs/canon/SERVICE_AND_CAPABILITY_CATALOG.md`).
4. Determine the active profile (platform owner | development | customer
   zero | external customer) and permitted environment (local | development
   | test | production).
5. Verify actual service status and bindings — a deployed Worker with zero
   bindings is a stub that fails at runtime, not an available service.
6. State the smallest safe change and the ownership boundary it stays inside.
7. Implement only within that boundary.
8. Run the contract and behavior verification the change requires.
9. Record evidence under `docs/evidence/YYYY-MM-DD/` (redaction-first).
10. Do not claim completion without the proof burden for the change's
    blast-radius level (see Commit convention).

### End protocol — before reporting done

1. State files changed.
2. State the ownership boundary preserved.
3. State contracts affected.
4. State validations actually run and their real result (including
   pre-existing failures — never hide the baseline).
5. State unresolved blockers.
6. State deployment status separately from code status.
7. Attach trace/evidence references.
8. Write the next-agent handoff (Continuity Bridge checkpoint where the
   path exists; otherwise a `docs/` note linked from the commit).

---

## Planned and stub files — the three-state rule

Every file/service in this platform is in exactly one of three states:
**Implemented** (code + contract + tests + status + proof path),
**Planned** (explicit stub manifest), or **Deprecated** (deprecation notice +
replacement + "do not extend" instruction).

An empty file is a defect, not a neutral placeholder — it manufactures
hallucinated architecture. Never create one; if you find one, either
implement it, give it a Planned manifest, or mark it Deprecated. Manifest
template and known zero-binding Workers:
`docs/canon/SERVICE_AND_CAPABILITY_CATALOG.md` § File/service state law.

---

## Known incomplete infrastructure

Before assuming a capability exists, check
`docs/canonical/PHASE-1-RUNTIME-INVENTORY-EVIDENCE-2026-09-11.md` and the
`17-` gap register. Material implementation exists but runtime conformance is
unproven: of 49 tracked Wrangler configs only 24 have a valid root
entrypoint, several deployed Workers (incl. MCP Pool and MCP Connector)
declare zero bindings, the audited Intelligence Twin path bypasses the
Twin→Governance→Hermes boundary (P0 — do not extend it), and no surface is
Runtime verified or Production certified. Current posture: **Customer Zero /
Controlled Beta**.

---

## Agent rules

1. **Read before you write.** The codebase is large. Understand what exists before adding.
2. **Account is the center.** Every new table must carry `account_id`.
3. **Bridge keys are mandatory.** New tables must link to other domains via foreign keys.
4. **Capabilities resolve through Spine.** The Capability Resolver selects an authorized execution path; do not bypass it.
5. **Connection ownership stays with the environment that controls it.** IW-native duplicate blocking applies only to IW-owned connections.
6. **Progressive maturation.** Start with bridge keys + core metrics. Rich fields grow with adoption.
7. **Follow the existing patterns.** Look at `canonical-store.ts`, `neon-workbench.ts`, `normalize.ts` for patterns.
8. **Test everything.** Run `vitest` before committing.
9. **Don't break the spine.** The spine is the source of truth. Everything else is a projection.
10. **Visual inspection is a release gate.** Vision models are a formal part of the UI QA workflow. Every important Workbench surface must pass the visual quality loop before release: projection contract → UI implementation → render real and fixture states → capture screenshots at target breakpoints → vision-model critique → fix issues → accessibility + visual regression checks → human review → release. Run `node tests/visual/release-gate.mjs`. See `tests/visual/README.md` and `packages/contracts/src/projections/visual-contract.ts` for the Workbench Visual Contract.
11. **Generated state is not source.** Tool caches, hook/session state, baselines, build output, coverage, and exports must not be committed unless required for a reproducible build, test fixture, deployment, or canonical doc. Verify regeneration, add the ignore rule, keep inputs not outputs. (`.mimosa/` was accidentally tracked — removed 2026-09-15; see `.gitignore` "Agent/Local Tool Caches".)
12. **Respect the fixed sidebar.** The sidebar is fixed: Home, My Work, Communications, Personal are common; `Work` is the only dynamic area and renders through `apps/web/components/l1` via the authorized projection pipeline (`loadProjectionRoute` → `DomainViewShell`). Platform capabilities come from `apps/platform`; Personal stays inside the user's personal-context boundary. Do not add new surfaces that bypass the routed projection path or make direct table/component API calls. The browser renders only authorized projections — never raw tables, credentials, or ungoverned data.

---

## Cursor Cloud Agent environment

Repo-managed Cloud Agent setup lives in `.cursor/environment.json`:

| Phase | Command | Purpose |
| --- | --- | --- |
| install | `bash .cursor/cloud-agent-install.sh` | `pnpm install --frozen-lockfile` + build contracts/projection-engine/design-system/workbench-config |
| start | `bash .cursor/cloud-agent-start.sh` | Mock gateway on `:8786` for projection routes |
| terminals | `bash .cursor/cloud-agent-web-dev.sh` | Next.js dev server on `:3000` with gateway env vars |

`/workspace` and `/workspace/work/*` require a valid `iw_onboarding` cookie. Mint one via `POST /api/onboarding/state` (see `.agents/skills/testing-apps-web/SKILL.md`). Work routes need `IW_GATEWAY_URL` / `NEXT_PUBLIC_IW_API_URL` pointing at the mock gateway — the web terminal script sets these automatically.

Representative hello-world: mint cookie → open `/workspace/work/tickets` → Tickets projection loads via mock gateway (empty/degraded data is expected without real Spine services).

**MCP servers** (`.cursor/mcp.json`, rendered by `pnpm mcp:agents`): Spine Network (`iw-spine`, One Auth OAuth sign-in), Cloudflare API and product servers, Neon, Lovable, **Infisical** (secrets vault `iw-providers`) and the docs servers. Set `INFISICAL_TOKEN` as a Cursor environment secret so the Infisical MCP can resolve `${env:VAR}` references (e.g. `CLOUDFLARE_API_TOKEN` for prod deploys). Remote servers that answer 401 sign in with OAuth on first connect. Descope is `disabled` in the registry (superseded by One Auth) and is no longer loaded.

**Full-stack wiring live probes:** Mock gateway `:8786` proves Workbench UI contracts only. To run Neon readback tests in `pnpm run check:customer-zero-local-proofs`, set Cursor environment secrets `DATABASE_URL` (Customer Zero dev branch) and optionally `FULL_STACK_WIRING_TENANT_ID` (default `tenant-a`). See `docs/evidence/2026-10-04/live-neon-full-stack-probes.md`.

---

## Key files to read first

1. `packages/spine-schema/src/spine-database-schema.ts` — The real schema
2. `packages/spine-schema/src/account-anchor.ts` — The connective tissue
3. `sql-migrations/055_adaptive_spine_12x11_full.sql` — The Neon department-schema migration
4. `services/spine/src/neon-workbench.ts` — How the spine serves data
5. `services/pipeline/src/normalizer/normalize.ts` — How data enters the spine
6. `packages/spine-schema/src/kpi.ts` — The KPI catalog with business context

<!-- PERPLEXITY-MCP-START -->

# Perplexity MCP Server

## Available Tools

- **perplexity_search** — Fast web search with source citations. Use for quick factual lookups. Works with or without authentication.
- **perplexity_reason** — Step-by-step reasoning with web context. Requires Pro account.
- **perplexity_research** — Deep multi-section research reports (30-120s). Requires Pro account.
- **perplexity_ask** — Flexible queries with explicit model/mode/follow-up control.
- **perplexity_compute** — ASI/Computer mode for complex multi-step tasks. Requires Max account.
- **perplexity_models** — List available models, account tier, and rate limits.
- **perplexity_retrieve** — Poll results from pending research/compute tasks.
- **perplexity_export** — Export a saved history entry as PDF, markdown, or DOCX. Uses Perplexity's native export when available.
- **perplexity_sync_cloud** — Sync Perplexity cloud history into the local history store.
- **perplexity_hydrate_cloud_entry** — Hydrate a single cloud-backed history entry by id.
- **perplexity_list_researches** — List saved research history with status.
- **perplexity_get_research** — Fetch full content of a saved research.
- **perplexity_login** — Open browser for Perplexity authentication.
- **perplexity_doctor** — Run diagnostic checks against your Perplexity MCP install. Returns a Markdown report; pass probe:true for a live search probe.

## Usage Guidelines

1. **Start with perplexity_search** for quick questions. Only escalate to research or reason when depth is needed.
2. **Check rate limits** with perplexity_models before batch operations.
3. **Always cite sources** from search results in your responses.
4. **For multi-turn conversations**, pass the follow_up_context JSON from perplexity_ask responses back in subsequent calls.
5. **Long-running research**: perplexity_compute may time out. Use perplexity_retrieve with the returned research_id to poll for results.
6. **Language parameter**: Defaults to en-US. Set explicitly for non-English queries.

## Model Selection

| Tool                | Default Model          | Best For                 |
| ------------------- | ---------------------- | ------------------------ |
| perplexity_search   | pplx_pro               | General web search       |
| perplexity_reason   | claude46sonnetthinking | Step-by-step analysis    |
| perplexity_research | pplx_alpha             | Deep research reports    |
| perplexity_compute  | pplx_asi               | Complex multi-step tasks |

<!-- PERPLEXITY-MCP-END -->

<!-- BEGIN AWS Agent Toolkit rules -->

# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- Before starting a task, check whether a relevant AWS skill is available. Load the skill with retrieve_skill and prefer its guidance over general knowledge.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion

<!-- END AWS Agent Toolkit rules -->

## Secrets Management — Infisical via MCP

All secrets, environment variables, API keys, and tokens MUST be read/written through the **Infisical MCP server** (`infisical`), not the CLI or direct API calls.

- **Vault**: project `iw-providers` (`6b21acb7-79c9-48bf-82e7-bf1a4dc9c031`), envs `prod`/`dev`/`staging`, path `/`
- **Tools**: `list-secrets`, `get-secret`, `create-secret`, `update-secret`, `delete-secret`
- **Never** print secret values in responses or logs — verify by key name/metadata only
- If the Infisical MCP is unreachable, fall back to `infisical` CLI and flag the MCP outage

### Vault workflow (enforcement)

Runs on the `spine-mcp-gateway-staging` worker — GitHub Actions is unusable
(org minutes exhausted), so enforcement lives on Cloudflare:

- **GitHub webhook** → `POST /webhooks/github` (HMAC `GITHUB_WEBHOOK_SECRET`) —
  every `push`/`pull_request` diffs are scanned for secret-shaped keys
  (`*_SECRET`, `*_KEY`, `*_TOKEN`, …); missing keys are logged to the audit
  trail and commented back on the PR
- **Register a secret** → `POST /vault/register` (bearer = gateway connector
  secret or a valid gateway JWT) `{name, value, path?, comment?}` — value is
  never echoed
- **Manual check** → `POST /vault/check` `{diff}` or `{keys: []}`
- **Audit trail** → `GET /vault/audit` (KV-backed, last 200 entries)

Local equivalent before pushing: `node scripts/vault-check.mjs`
(needs `INFISICAL_TOKEN`). New MCP servers still register in
`spine-desk/config/mcp-global.json` + `sync-mcp-global.py` with `${VAR}`
references — the vault holds the values.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
