# Agentic Home Organization Activation Center — Implementation Recommendations & Gaps

## Executive Summary
The codebase already has a well-structured **Agentic Home** surface in the Platform (`apps/platform`) with 13 modules (twin, prompts, tools, skills, knowledge mounts, files, memory, bundles, evaluations, artifacts, shared sessions, functions, settings). However, there is **no unified Organization Activation Center** that consolidates objectives, workflows, syncs, automations, skills, approvals, execution history, and domain handover/acceptance into a single operational dashboard.

---

## 1. Current 18-Domain Views

Defined in **`contracts/role-domains.ts`** (lines 31-123):

| # | Domain ID | Domain Label | Sample Views |
|---|-----------|--------------|--------------|
| 1 | `founder` | Founder | Company pulse, Decision register, Operating plan |
| 2 | `sales` | Sales | Deal room, Pipeline inspection, Stakeholder map |
| 3 | `cs` | Customer Success | Customer 360, Lifecycle, Success plans |
| 4 | `marketing` | Marketing | Campaign command, Content operations, Audience intelligence |
| 5 | `finance` | Finance | Financial overview, Spend control, Close workspace |
| 6 | `operations` | Operations | Operations control, Capacity planning, Process library |
| 7 | `product` | Product | Product portfolio, Discovery evidence, Roadmap |
| 8 | `engineering` | Engineering | Engineering overview, Service catalog, Decision records |
| 9 | `account-success` | Account Success | Account 360, Renewal risk, Onboarding, Executive briefing |
| 10 | `technical-account-success` | Technical Account Success | Technical Account 360, Integration health, Architecture reviews |
| 11 | `business-intelligence` | Business Intelligence | Metric catalog, Analysis library, Operating briefs |
| 12 | `campaigns` | Campaigns | Campaign calendar, Launch readiness, Learning library |
| 13 | `knowledge-management` | Knowledge Management | Knowledge graph, Freshness queue, Source coverage |
| 14 | `revops` | Revenue Operations | Revenue command, Data quality, GTM processes |
| 15 | `support` | Support | Support queue, Escalation room, Resolution knowledge |
| 16 | `brandstore` | Brand Store | Asset library, Guidelines, Review queue |
| 17 | `book-of-records` | Book of Records | Decision register, Commitments, Institutional timeline |
| 18 | `ops` | Ops | Operations queue, Daily control, Request catalog |

**Role-to-domain mapping** (6 roles): `Founder / Executive` (all 18), `CTO / Integration Architect` (5), `Platform Administrator` (4), `Customer Success Manager` (4), `Developer` (4), `Team Member` (2).

---

## 2. Application/Canvas Modes (Workbench)

**Location:** `packages/workbench-ui/src/App.tsx` (lines 20, 107-109)

- **Application Mode**: Grid of domain view cards (`wb-view-grid`) with metrics and sample records. Each card has a "Preview" button that switches to Canvas mode for that view.
- **Canvas Mode**: Document-style editor (`wb-canvas`) with a left sidebar for view navigation, KPI strip, connected records, working note textarea, and action footer.
- **Key behavior**: "Same records in both modes" — the data source is identical; only the presentation changes.

---

## 3. Twin Interactions

**Location:** `apps/workbench/src/TwinActions.tsx`

Current Twin interaction loop (5 actions):
1. **Sync host data** — `POST /api/ingestion/sync` (bindingId)
2. **Store in Spine** — `POST /api/ingestion/store` (title, body) → pending governed review
3. **Ask your Twin** — `GET /api/ingestion/context` → recommendation
4. **Assign your Twin** — `POST /api/ingestion/assign` (objective) → frozen planHash
5. **Approve Twin's Action** — `POST /api/governed-execution/approvals/:planHash` → reconciled or unresolved

**Platform Twin UI:** `apps/platform/src/flow/ContextPages.tsx` (lines 26-45) — Chat thread with simulated responses, mounted context strip, governed proposal staging, and agentic composer.

---

## 4. Where to Add the Organization Activation Center

### 4.1 Recommended Location

Add a new module **`activation-center`** (or rename/repurpose the existing `agentic-settings` module) in the **Agentic Home** flow of the Platform shell.

**Exact files to modify:**

| File | Action |
|------|--------|
| `apps/platform/src/flow/data.ts` | Add `module('activation-center', 'Organization Activation Center', 'Agentic Home', 'context', '...')` to `moduleRegistry` (line ~84) |
| `apps/platform/src/App.tsx` | Add `case 'activation-center': return <ActivationCenterPage />` (line ~163) |
| `apps/platform/src/flow/ActivationCenterPage.tsx` | **New file** — Main component (recommendation below) |
| `apps/platform/src/flow/ui.tsx` | Reuse existing primitives (no changes needed) |
| `apps/platform/src/flow/context.ts` | Add activation-specific state types (optional) |

### 4.2 Recommended Component Structure

```tsx
// apps/platform/src/flow/ActivationCenterPage.tsx
export function ActivationCenterPage() {
  // 1. Objectives Panel — from /api/organization-memory/projection → profile.objectives
  // 2. Workflows & Syncs Panel — from /api/ingestion/sync history + connector states
  // 3. Automations Panel — from /api/governed-execution/plans + receipts
  // 4. Skills Panel — static registry from packages/agents/src/registry.ts
  // 5. Approvals Queue — from /api/governed-execution/plans (Pending)
  // 6. Execution History — from /api/governed-execution/receipts
  // 7. Domain Handover/Acceptance — new UI + API (see gaps)
}
```

**Reuse these existing UI primitives** from `apps/platform/src/flow/ui.tsx`:
- `PageHeader`, `Panel`, `Metric`, `DataTable`, `Pill`, `Evidence`, `Notice`, `DefinitionList`, `Tabs`, `Button`, `SearchField`

**Reuse these CSS classes** from `apps/platform/src/App.css`:
- `.flow-page`, `.flow-page-header`, `.f-panel`, `.f-panel-header`, `.f-panel-body`, `.metric-grid`, `.f-metric`, `.f-table`, `.two-column-grid`, `.workbench-view-grid`, `.workbench-canvas`, `.business-context-strip`, `.business-kpis`

---

## 5. Data Flow from Platform APIs

### 5.1 Existing APIs to Consume

| Data Need | API Endpoint | Contract File |
|-----------|-------------|---------------|
| Organization profile + objectives + KPIs | `GET /api/organization-memory/projection` | `contracts/organization-memory.ts` |
| Connector states + source summary | `GET /api/organization-memory/projection` → `connectors`, `sourceSummary` | `contracts/organization-memory.ts` |
| Recent memory events | `GET /api/organization-memory/projection` → `recentEvents` | `contracts/organization-memory.ts` |
| Pending approvals | `GET /api/governed-execution/plans` | `contracts/governed-execution.ts` |
| Execution receipts | `GET /api/governed-execution/receipts` | `contracts/governed-execution.ts` |
| Twin context/recommendation | `GET /api/ingestion/context` | `contracts/ingestion.ts` |
| Gateway observation | `GET /api/gateway` (via tRPC) | `contracts/platform.ts` |

### 5.2 Authentication Pattern

Both Platform and Workbench use the same pattern:
- Clerk JWT via `getSessionToken()` → `Authorization: Bearer <token>`
- One Auth principal resolution on backend (`resolveOneAuthPrincipal`)
- Preview mode bypass via `*_PREVIEW=1` env vars (development only)

### 5.3 Backend Service Architecture

- **Organization Memory**: `apps/platform/api/services/organization-memory.ts` → `packages/database/src/organization-memory.ts`
- **Governed Execution**: `apps/platform/api/services/governed-execution.ts` → `packages/database/src/governed-execution.ts`
- **Ingestion**: `apps/platform/api/services/ingestion.ts` → `packages/database/src/organization-memory.ts`
- **Database**: Drizzle ORM with MySQL/PostgreSQL adapters, migrations in `packages/database/migrations/`

---

## 6. Gaps Requiring New Work

### 6.1 API Gaps

| Gap | Severity | Recommendation |
|-----|----------|----------------|
| **No workflow history endpoint** | High | Add `GET /api/ingestion/workflows` or extend projection with workflow execution history |
| **No domain handover/acceptance API** | High | Add `POST /api/organization-memory/domains/:domainId/handover` and `POST .../accept` with audit trail |
| **No automation/skill execution metrics** | Medium | Add `GET /api/governed-execution/metrics` aggregating plans by capability, risk, stage, time window |
| **No skills registry API** | Low | Expose `packages/agents/src/registry.ts` via `GET /api/agents/skills` |

### 6.2 UI Gaps

| Gap | Severity | Recommendation |
|-----|----------|----------------|
| **No unified activation dashboard** | High | Create `ActivationCenterPage.tsx` combining 7 panels (see §4.2) |
| **No domain handover UI** | High | Add handover request + acceptance workflow with domain owner assignment |
| **No execution trend charts** | Medium | Add time-series visualization of approvals, executions, readbacks (reuse existing metric grid pattern) |
| **No skill activation UI** | Medium | Toggle skills on/off per workspace with capability scope visualization |

### 6.3 Data Model Gaps

| Gap | Severity | Recommendation |
|-----|----------|----------------|
| **No domain ownership table** | High | Add `domain_assignments` table in `packages/database` with tenant/workspace/domain/owner/acceptedAt |
| **No workflow definition store** | Medium | Add `workflows` table linking objectives to connector bindings and execution plans |
| **No skill-to-workspace binding** | Low | Add `workspace_skills` table with enabled/disabled state and effective capability scope |

---

## 7. Browser Test Strategy

### 7.1 Current State

- **Test runner**: Node.js built-in test runner (`node:test`)
- **Test files**: `tests/*.test.mjs`, `packages/*/test/*.test.mjs`, `apps/platform/api/*.test.ts`
- **Test types**: Contract validation, sandbox environment checks, service metadata, deployment manifest verification
- **No E2E browser tests**: No Playwright, Cypress, or similar found

### 7.2 Recommended Test Strategy for Activation Center

1. **Contract tests** (existing pattern):
   - Add `tests/activation-center.test.mjs` verifying module registration, route wiring, and API contracts

2. **Unit tests** (existing pattern):
   - Add `apps/platform/src/flow/ActivationCenterPage.test.tsx` testing panel rendering and state management

3. **Integration tests** (existing pattern):
   - Add `apps/platform/api/activation-center.test.ts` testing new REST endpoints

4. **E2E tests** (new — recommended):
   - Add Playwright tests in `tests/e2e/activation-center.spec.ts`:
     - Navigate to Activation Center
     - Verify objectives panel loads from `/api/organization-memory/projection`
     - Verify approvals queue loads from `/api/governed-execution/plans`
     - Verify execution history loads from `/api/governed-execution/receipts`
     - Test domain handover flow (request → accept → audit trail)

---

## 8. Reusable Styles & Design System

### 8.1 Platform Design Tokens (`apps/platform/src/index.css`)

```css
/* Primitives */
--color-action: oklch(0.5626 0.1674 251.89);
--color-navy: oklch(0.3041 0.101 256.47);
--color-canvas: oklch(0.9747 0.0051 247.88);
--color-text: oklch(0.209 0 89.88);
--color-healthy: oklch(0.5393 0.1319 155.13);
--color-pending: oklch(0.5365 0.1222 63.17);
--color-denied: oklch(0.5758 0.2088 29.48);

/* Layout */
--sidebar-width: 256px;
--rail-width: 276px;
--topbar-height: 52px;
--statusbar-height: 28px;

/* Typography */
--font-sans: 'IBM Plex Sans', ...;
--font-mono: 'IBM Plex Mono', ...;
```

### 8.2 Key CSS Patterns to Reuse

| Pattern | Class | Location |
|---------|-------|----------|
| Page container | `.flow-page` | `App.css:68` |
| Page header | `.flow-page-header` | `App.css:136` |
| Card panel | `.f-panel` | `App.css:141` |
| Metric tile | `.f-metric` | `App.css:160` |
| Data table | `.f-table` | `App.css:149` |
| Tab switcher | `.f-tabs` | `App.css:169` |
| Status pill | `.f-pill` | `App.css:124` |
| Evidence badge | `.f-evidence` | `App.css:131` |
| Two-column grid | `.two-column-grid` | `App.css:198` |
| Workbench grid | `.workbench-view-grid` | `App.css:806` |

### 8.3 Workbench vs Platform Styling Gap

Workbench (`apps/workbench/src/index.css`) uses a **separate but similar** CSS variable system:
- Workbench: `--primary:#0176D3; --navy:#032D60; --canvas:#F4F7FA`
- Platform: `--color-action: oklch(...); --color-navy: oklch(...); --canvas: oklch(...)`

**Recommendation**: Unify by importing Platform CSS tokens into Workbench, or create a shared `packages/ui` package with the design system.

---

## 9. Implementation Priority

### Phase 1: Foundation (1-2 days)
1. Create `ActivationCenterPage.tsx` with 7 panels using existing UI primitives
2. Wire module registration in `data.ts` and routing in `App.tsx`
3. Consume existing APIs (`/api/organization-memory/projection`, `/api/governed-execution/plans`, `/api/governed-execution/receipts`)

### Phase 2: New APIs (2-3 days)
1. Add `GET /api/ingestion/workflows` endpoint
2. Add domain handover endpoints (`POST /api/organization-memory/domains/:domainId/handover`, `/accept`)
3. Add `domain_assignments` database table and migration

### Phase 3: Polish & Tests (2-3 days)
1. Add execution trend metrics aggregation
2. Add skill activation UI
3. Write contract tests + Playwright E2E tests

---

## 10. Key Files Reference

| Purpose | File Path |
|---------|-----------|
| Domain registry (18 domains) | `contracts/role-domains.ts` |
| Organization memory contract | `contracts/organization-memory.ts` |
| Governed execution contract | `contracts/governed-execution.ts` |
| Platform module registry (63 modules) | `apps/platform/src/flow/data.ts` |
| Platform router | `apps/platform/src/App.tsx` |
| Platform shell (sidebar, topbar, rail) | `apps/platform/src/flow/shell.tsx` |
| Reusable UI primitives | `apps/platform/src/flow/ui.tsx` |
| Platform CSS (all patterns) | `apps/platform/src/App.css` |
| Workbench app | `packages/workbench-ui/src/App.tsx` |
| Workbench Twin actions | `apps/workbench/src/TwinActions.tsx` |
| Workbench data client | `apps/workbench/src/memory.ts` |
| Organization memory API | `apps/platform/api/routes/organization-memory.ts` |
| Governed execution API | `apps/platform/api/routes/governed-execution.ts` |
| Ingestion API | `apps/platform/api/routes/ingestion.ts` |
| Database schema | `packages/database/src/schema.ts` |
| Existing tests | `tests/*.test.mjs`, `apps/platform/api/*.test.ts` |
