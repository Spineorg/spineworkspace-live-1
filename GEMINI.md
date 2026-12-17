> **Continuity first (mandatory):** before any work, read the shared session state — `$SPINE_VAULT/iw-spine-memory/LATEST.md`, or in any checkout `git fetch -q origin continuity/sessions && git show origin/continuity/sessions:LATEST.md` — and continue from it. Full rule: `AGENTS.md` → _Continuity first_.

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

<!-- SPINE-RUNTIME-INVARIANTS-START -->

# Spine Workspace Canonical Runtime & Naming Invariants

@[Spine Workspace Canonical Runtime & Naming Invariants](.agents/rules/spine-workspace-runtime-invariants.md)

### Core Constraints & Invariants Summary
1. **Canonical Hierarchy**: Parent: Spine InnovLabs | Brand/Product: Spine Workspace | Machine namespace: `spineworkspace` | GitHub: `SpineInnovLabs/spineworkspace-live` | Domain: `spineworkspace.com` | Spine InnovLabs: Historic/legal only.
2. **No New SpineWorkspace Namespace**: No new `integratewise`, `@integratewise/*`, or `integratewise-*` names. All new runtime/infra must use `spineworkspace-*`.
3. **No Blind Renames**: Never use repo-wide `sed` against live D1/KV/R2/queues/DO/secrets/tenants. Follow: discover → classify → replacement → rebind → verify → drain → retire.
4. **External Systems Remain Source Authority**: Salesforce/GitHub/Gmail/Stripe remain source truth. Spine = governed operational context; Supermemory = continuity context.
5. **Host Connected Environment Is First-Class**: Host = execution environment (ChatGPT, Claude, Devin, Cursor, Kiro, Copilot). Persist broad capability classes + provenance/authority/health.
6. **Host-First Resolution Precedence**: 1. Host-native capability → 2. Spine canonical context → 3. Managed live capability → 4. Spine cache → 5. `activation_required` → 6. `unavailable`.
7. **Discovery Is Not Eligibility**: `platform.host_environment_inventory` (discovered) vs `spine.connection_binding` (authorized & healthy).
8. **Capability Registry Reflects Connected Reality**: Derive capabilities strictly from confirmed connected state; missing providers resolve as `activation_required`/`unavailable`.
9. **Execution Invariant**: Capability → Governance → Hermes → Provider/Host → Outcome Event → Observation → Verification → Canonical Context Update → Projection Refresh.
10. **Approval Mandatory for Consequential Writes**: Never infer mutating authorization from connectivity alone.
11. **Work Is Durable Coordination Unit**: Execution across actors must carry `work_id`. Twin does not autonomously own consequential work.
12. **Worker Migration Safety**: Leaf workers before ingress; reuse stateful resource IDs initially; verify zero traffic/bindings/crons before legacy retirement.
13. **Queue & Cron Single-Owner Invariant**: Never allow legacy and `spineworkspace` workers to consume the same queue or own the same cron schedule simultaneously.
14. **Stateful Resource Migration Protocol**: D1/KV/R2/queues/DO migrations are separate Phase 2 work with count/checksum verification and rollback copies.
15. **Secrets Management**: Never print secrets; prefer account Secrets Store references; secret changes do not alter reviewed code SHA.
16. **Supermemory Context Rules**: Tag: `spineworkspace`. No raw transcript firehose; ingest curated markdown/session summaries.
17. **Historical Compatibility**: `iw-*`, `IW_*`, `iw_*` are transitional only. Support temporary dual-read/dual-register, then remove.
18. **Repository Identity**: Canonical repo is `SpineInnovLabs/spineworkspace-live` at `~/Github/spineworkspace-live`.
19. **Evidence Over Assumption**: Verify live deployed bindings, routes, queues, and behaviors; repo config alone is not deployment proof.
20. **Do Not Reinvent Architecture Vocabulary**: Extend existing Spine/One Access/Capability/Governance/Work/Context contracts in `docs/canonical/`.
21. **Governed Model Routing Invariant**: Never use raw `fetch()` or unmediated provider SDKs for LLM inference in backend workers; all inference must resolve via `@spineworkspace/model-gateway` (`createTenantModelGateway`).
22. **Direct Edge SQL Write Annotation Invariant**: Direct SQL writes in edge services to edge projection tables must be annotated with `// EDGE_PROJECTION_WRITE` within two lines to satisfy Rule R13.
23. **Parameterized `spinenetworkMCP` Invariant (Rule R27)**: Always expose `"spinenetworkMCP"` with `SPINEWORKSPACE_MCP_URL` (`https://mcp.spineworkspace.com`), `SPINEWORKSPACE_TENANT_ID`, `SPINEWORKSPACE_ORGANIZATION_ID`, `SPINEWORKSPACE_CLIENT_ID`, and optional `SPINEWORKSPACE_ACCOUNT_ID`. Never expose bare `https://mcp-gateway.spineworkspace.com/mcp`.
24. **MCP Pool Convergence & Dynamic Tenant Binding Invariant (Rule R28)**: MCP Pool projects `spinenetworkMCP`, the 29 ratified semantic tools (`SPINE_NETWORK_RATIFIED_TOOLS`), and discovered host environments (`Discovery ≠ Eligibility`); `Spine MCP` in `services/mcp-pool/src/registrations.ts` uses `allowedTenants: []`.
25. **13-Domain Product Site Doors, Pricing & Domain-Driven Onboarding Invariant (Rule R29)**: `apps/marketing` nav is locked to `Home`, `Platform`, `Product`, `Solutions` (13 domains), `Features`, `Sign in`; pricing is domain-contextual (4 tiers, integer-cent 20% annual math); onboarding derives domain from `?solution=<slug>` with zero role-picker radio grid.
26. **13-Domain Workbench Single App Shell & Native Views Invariant (Rule R30)**: Single `[data-testid="ia-app-shell"]` across all 13 domain projections; `CSAtRiskView`, `ProductEngineeringDeploymentsView`, `ProductEngineeringCodeReviewsView`, and `ProductEngineeringIncidentQueueView` remain bound in `domain-view-runtime-resolver.tsx`.
27. **Cross-Host Development Agent Continuity Plane Invariant (Rule R31)**: Every coding agent (`antigravity`, `cursor`, `kiro`, `claude-code`, `codex`, `devin`, `opencode`, `windsurf`) reads shared state via `pnpm continuity:read` at session start and writes a redacted handoff (`docs/continuity/LATEST-HANDOFF.md` + Supermemory `spineworkspace` summary card) via `pnpm continuity:handoff` at session end (`docs/canon/DEVELOPMENT-AGENT-CONTINUITY.md`).


<!-- SPINE-RUNTIME-INVARIANTS-END -->

