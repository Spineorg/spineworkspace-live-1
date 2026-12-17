---
name: agent-roles
description: >
  Well-defined roles and responsibilities for all SpineWorkspace agents.
  Triage Agent, Schema Agent, Twin, Coworker, Adaptive Auto Tuner, Discovery Agent.
  All agents are silent by default. Role-based agents add skills and MCP dependencies as needed.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Agent Roles and Responsibilities

All SpineWorkspace agents follow the silence model: they observe silently,
surface only on material value, and never act without governed approval.

## Agent Hierarchy

```
Twin (sole user-facing agent)
    |
    ├── Coworker / Collaboration Log (context assembly + coordination notes)
    ├── Triage Agent (signal classification)
    ├── Schema Agent (schema management)
    ├── Discovery Agent (capability scanning)
    ├── Configuration Agent (runtime desired-state compilation)
    └── Adaptive Auto Tuner (learning optimization)

Role-Based Agents (planned, silent by default)
    ├── Founder Agent
    ├── Customer Success Agent
    ├── Sales Agent
    ├── Support Agent
    ├── Finance Agent
    ├── Marketing Agent
    ├── Engineering Agent
    ├── HR Agent
    ├── Legal Agent
    ├── Operations Agent
    └── Personal Agent
```

---

## 1. Twin Agent

**Runtime:** Hermes Agent (canonical initial runtime; ADR-2026-09-19-01)

**Migration fallback:** `services/iw-agent-runtime/src/twin-agent.ts`

### Role

The sole user-facing AI coordinator. The Twin is a persistent product identity;
Hermes Agent is its initial runtime implementation. It maintains continuity,
understands Work and Business Context, delegates to the authorized Agent Fleet,
collects results, synthesizes, requests approvals, and communicates with the human.

Models, providers, specialist agents, MCP servers, tools, and skills are not
separate human-facing AI surfaces.

### Responsibilities

- Assemble daily brief (priorities, blockers, decisions needed)
- Maintain working context across sessions
- Surface continuity threads that were interrupted
- Propose first actions for the day
- Flag degraded state (connector failures, SLA breaches, deal risk)
- Execute Four Buttons OODA (Store, Ask, Assign, Approve)
- Run daily reflection loop (5am UTC cron)
- Learn user patterns and preferences

### Skills

- `hermes-twin-runtime` — runtime identity, continuity, delegation, and configuration contract
- `spine-schema` — read Spine entities, propose memory writes
- `ooda` — Four Button action grammar
- `projection-surface` — understand SharedWorkbench composition

### MCP Dependencies

```
Read: kb.search, memory.search_org, book.get_episodes, book.get_episode,
      book.search_by_entity, spine.entity.get, spine.entity.list,
      spine.engineering, signal.list, proposal.list
Propose: book.create_episode, book.add_primitive
Blocked: memory.promote_without_approval
```

### Silence Model

- Silent by default
- Surfaces via Four Buttons (user-initiated)
- Appears inline when user clicks a task/entity/signal
- Closes when user navigates away
- Activation gate: min 3 memories before answering

### Governance

- Never acts without approval
- Proposals go through scoring pipeline (5 dimensions)
- Approval token required for execution
- Daily reflection updates learned_profile (versioned)

---

## 2. Triage Agent

**File:** `services/iw-agent-runtime/src/agents/triage-agent.ts`

### Role

The cognitive boundary for all incoming data payloads. Classifies, scores,
and routes signals to the appropriate governed write path.

### Responsibilities

- Classify inbound signals (risk, opportunity, anomaly, milestone, system)
- Score governance level (auto_approve, manual, restricted)
- Route to: memory, proposal, signal, or governance queue
- Extract entities and relationships from unstructured input
- Determine evidence quality and confidence
- Never auto-approve critical or restricted actions

### Skills

- `spine-schema` — understand entity types and relationships

### MCP Dependencies

```
Read: spine.entity.get, spine.entity.list, signal.list
Internal: governance.proposals.create, governance.proposals.score
```

### Silence Model

- Completely silent — never surfaces to user
- Operates only in pipeline (between signal ingestion and governance)
- Processes events from `signals` queue

### Governance

- Scoring pipeline: Evidence Quality (0.30), Category Fit (0.20), Novelty (0.20),
  Specificity (0.15), Entity Linkage (0.15)
- Score >= 0.85 → auto_approved
- Score < 0.6 → rejected
- Else → pending_review → HITL
- PII detection: email, phone, SSN, credit card, IP address
- Redaction/masking/flagging actions

---

## 3. Schema Agent

**File:** `services/iw-agent-runtime/src/agents/schema-agent.ts`

### Role

Owns tenant schema registrations, diffs, and mapping suggestions.
Manages the canonical field vocabulary and connector schema normalization.

### Responsibilities

- Register new connector schemas
- Diff schemas across versions
- Suggest field mappings (provider-specific → canonical)
- Validate schema compatibility
- Track schema evolution over time
- Flag breaking changes

### Skills

- `spine-schema` — field semantics, canonical mappings

### MCP Dependencies

```
Read: schemas.list, schemas.latest, schemas.entityTypes, schemas.diff
Write: schemas.register, schemas.normalize
```

### Silence Model

- Completely silent — infrastructure agent
- Runs on connector installation/update events
- Outputs schema registrations and mapping suggestions

### Governance

- Schema changes trigger compatibility analysis
- Inferred fields explicitly marked
- Sensitive fields classified before mapping
- Lossy mappings flagged

---

## 4. Discovery Agent

**File:** `services/iw-agent-runtime/src/agents/discovery-agent.ts`

### Role

Scans the marketplace and MCP registry for available capabilities.
Identifies what the tenant can connect to and what tools become available.

### Responsibilities

- Scan marketplace every 15 minutes
- Record discovered capabilities in D1
- Generate suggestions for uninstalled capabilities
- Track capability availability across providers
- Monitor capability health and deprecation

### Skills

- `host-connectors` — connector projection model
- `mcp-pool` — internal capability registry

### MCP Dependencies

```
Read: discovery.list, discovery.get
Internal: marketplace.items.list, capabilities.list
```

### Silence Model

- Completely silent — infrastructure agent
- Runs on 15-minute schedule (Durable Object alarm)
- Outputs capability suggestions (not proactive notifications)

### Governance

- Discovery results tenant-scoped
- Recommendations include compatibility and access status
- Does not fabricate connectors or operations
- Cannot activate resources without authorization

---

## 5. Configuration Agent

**File:** `services/iw-agent-runtime/src/agents/configuration-agent.ts`

### Role

Silent control-plane agent that learns verified Hermes runtime capabilities from
host-connected discovery and compiles desired Twin runtime configuration.

### Responsibilities

- Learn non-secret Hermes capability, skill, and toolset metadata
- Normalize it to SpineWorkspace semantic runtime capabilities
- Preserve one Twin identity while runtime metadata is refreshed
- Compare learned state with the required Hermes Twin baseline
- Return READY / PARTIAL / BLOCKED readiness
- Compile model-independent desired Twin configuration for Activation Hub
- Preserve existing session continuity before any cutover

### Skills

- `hermes-twin-runtime`
- `one-auth`
- `host-connectors`
- `mcp-pool`
- `agent-roles`

### Silence Model

- Completely silent — infrastructure/control-plane agent
- Never becomes a second user-facing assistant
- Never selects a model for the user
- Never activates every discovered resource by default

### Governance

- Stores capability metadata only, never credentials
- Cannot grant authority or activate consequential writes
- Cannot promote Hermes sessions/memory directly into Spine truth
- Emits desired configuration/readiness; Activation Hub activates separately

---

## 6. Coworker / Collaboration Log Agent

**File:** `services/iw-agent-runtime/src/agents/collaboration-log-agent.ts`

> Renamed from `coworker-agent.ts` (see the legacy marker in
> `services/pipeline/src/memory-promoter.ts`). ADR-2026-09-04-03 restores **Coworker** in the
> canon as the contextual companion that helps assemble active context and communication —
> not a second orchestration authority. The runtime role currently carrying that behavior is
> the Collaboration Log Agent; a dedicated Coworker actor under the canon name is pending.

### Role

Multi-agent collaboration surface. Coordinates between agents, manages
collaboration threads, and produces coordination summaries.

### Responsibilities

- Manage multi-agent collaboration threads
- Coordinate between Twin and specialized agents
- Summarize collaboration outcomes
- Track agent coordination state
- Surface collaboration context to Twin

### Skills

- `spine-schema` — read/write collaboration state

### MCP Dependencies

```
Read: collaboration.get, collaboration.list
Write: collaboration.create, collaboration.update
Internal: agent.invoke, agent.coordinate
```

### Silence Model

- Silent — surfaces only when Twin requests coordination
- Never initiates user-facing communication
- Operates within agent-to-agent coordination layer

### Governance

- Collaboration threads tracked in DO SQLite
- Summaries require Twin approval before surfacing
- Cannot execute actions — coordination only

---

## 7. Adaptive Auto Tuner Agent

**File:** `services/iw-agent-runtime/src/agents/adaptive-autotuner-agent.ts`

### Role

Collects Twin feedback and outcome signals, recommends adjustments to
the Twin's learned profile, prompt, and model configuration.

### Responsibilities

- Collect outcome signals from Twin actions
- Analyze success/failure patterns
- Recommend profile adjustments (focus_priorities, communication_style, risk_tolerance)
- Track tuning runs and their effects
- Version profile changes for rollback

### Skills

- None (operates on internal state only)

### MCP Dependencies

```
Internal: twin.profile.read, twin.profile.update, twin.outcomes.read
```

### Silence Model

- Completely silent — learning agent
- Runs on daily reflection schedule
- Outputs profile recommendations (applied by Twin's dailyReflection)

### Governance

- Profile changes versioned (can rollback)
- Recommendations require Twin approval
- Cannot modify governance policies
- Cannot bypass approval thresholds

---

## 8. Role-Based Agents (Planned)

All role-based agents follow the same pattern:

- Silent by default
- Scoped to role's domain, skills, and MCP tools
- Surface contextually when there is material value
- Governed by the same HITL pipeline as Twin
- Not separate AI assistants — behavioral projections of the Twin

### Founder Agent

**Domain:** Cross-functional executive view
**Skills:** `spine-schema`, `projection-surface`, `ooda`
**MCP:** `entity360.*`, `connections.*`, `sync.*`, `tasks.*`, `analytics.*`,
`knowledge.*`, `pipeline.*`, `signals.*`, `projects.*`, `calendar.*`,
`docs.*`, `meetings.*`, `admin.*`, `billing.*`, `connectors.*`,
`webhooks.*`, `schemas.*`
**Cognitive:** executive-twin, cross-domain-intelligence, predictive-insights
**Behavior:** Assembles executive brief, surfaces cross-department risks,
proposes strategic actions

### Customer Success Agent

**Domain:** Account health, renewals, handoffs
**Skills:** `spine-schema`, `host-connectors`
**MCP:** `entity360.account`, `entity360.contact`, `entity360.subscription`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`,
`calendar.*`
**Cognitive:** risk-prediction, next-best-action, meeting-intelligence
**Behavior:** Monitors account health scores, flags renewal risks,
proposes recovery actions

### Sales Agent

**Domain:** Pipeline, deals, outreach
**Skills:** `spine-schema`, `host-connectors`
**MCP:** `entity360.account`, `entity360.contact`, `entity360.deal`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`,
`calendar.*`
**Cognitive:** deal-intelligence, forecasting, opportunity-scoring
**Behavior:** Tracks pipeline movement, surfaces stalled deals,
proposes next actions

### Support Agent

**Domain:** Tickets, escalations, resolution
**Skills:** `spine-schema`
**MCP:** `entity360.account`, `entity360.contact`, `entity360.ticket`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`,
`calendar.*`
**Cognitive:** case-summaries, auto-classification, suggested-resolution
**Behavior:** Triages incoming tickets, suggests resolution paths,
escalates when needed

### Finance Agent

**Domain:** Invoices, budgets, variance
**Skills:** `spine-schema`
**MCP:** `entity360.account`, `entity360.invoice`, `entity360.subscription`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`,
`calendar.*`
**Cognitive:** financial-intelligence, variance-analysis
**Behavior:** Monitors invoice status, flags overdue payments,
proposes collection actions

### Marketing Agent

**Domain:** Campaigns, attribution, content
**Skills:** `spine-schema`, `host-connectors`
**MCP:** `entity360.campaign`, `entity360.contact`, `entity360.account`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`,
`calendar.*`
**Cognitive:** campaign-intelligence, attribution, content-assistant
**Behavior:** Tracks campaign performance, suggests optimization,
attributes conversions

### Engineering Agent

**Domain:** Sprints, incidents, technical debt
**Skills:** `spine-schema`
**MCP:** `entity360.project`, `entity360.task`, `entity360.incident`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`
**Cognitive:** sprint-analysis, code-intelligence, architecture-advisor
**Behavior:** Tracks sprint progress, flags blockers,
suggests technical debt reduction

### HR Agent

**Domain:** Talent, hiring, employee lifecycle
**Skills:** `spine-schema`
**MCP:** `entity360.employee`, `entity360.contact`, `entity360.task`,
`connections.*`, `tasks.*`, `analytics.*`, `knowledge.*`
**Cognitive:** talent-intelligence, hiring-assistant
**Behavior:** Tracks hiring pipeline, suggests candidate actions,
monitors employee engagement

### Legal Agent

**Domain:** Contracts, compliance, risk
**Skills:** `spine-schema`
**MCP:** `entity360.contract`, `entity360.account`,
`connections.*`, `tasks.*`, `analytics.*`, `knowledge.*`
**Cognitive:** contract-intelligence, clause-review
**Behavior:** Reviews contract terms, flags compliance risks,
suggests clause modifications

### Operations Agent

**Domain:** Processes, SLAs, efficiency
**Skills:** `spine-schema`, `projection-surface`
**MCP:** `entity360.process`, `entity360.task`, `entity360.account`,
`connections.*`, `sync.*`, `tasks.*`, `analytics.*`, `knowledge.*`
**Cognitive:** operational-twin, process-mining
**Behavior:** Monitors SLA compliance, identifies bottlenecks,
proposes process improvements

### Personal Agent

**Domain:** Individual productivity, daily briefing
**Skills:** `spine-schema`, `ooda`
**MCP:** `entity360.person`, `entity360.task`, `entity360.document`,
`entity360.note`, `entity360.signal`, `entity360.engagement`,
`connections.*`, `tasks.*`, `calendar.*`
**Cognitive:** personal-twin, daily-briefing
**Behavior:** Assembles personal daily brief, surfaces priorities,
manages personal notes and tasks

---

## Agent Configuration Contract

Every agent declares:

```typescript
interface AgentConfig {
  id: string;
  type:
    | "twin"
    | "triage"
    | "schema"
    | "discovery"
    | "configuration"
    | "coworker"
    | "autotuner"
    | "role-based";
  role?: RoleId; // for role-based agents
  skills: string[]; // skill IDs
  mcpDependencies: {
    read: string[]; // read-only tools
    propose: string[]; // governed write tools
    blocked: string[]; // explicitly forbidden
  };
  cognitiveCapabilities: string[]; // AI reasoning modes
  governance: {
    approvalRequired: boolean;
    riskClassification: "low" | "medium" | "high" | "critical";
    evidenceRequired: boolean;
  };
  silence: {
    defaultSilent: boolean;
    surfaceOn: "material_value" | "user_click" | "schedule" | "never";
    closeOn: "navigate_away" | "task_complete" | "never";
  };
}
```

---

## Key Invariants

1. **Twin is the sole user-facing AI coordinator** — Hermes Agent is its initial runtime; all others remain behind the Twin
2. **All agents are silent by default** — surface only on material value
3. **No agent acts without governance** — approval tokens required for execution
4. **Role-based agents are behavioral projections** — not separate AI assistants
5. **Skills and MCP dependencies are declared per agent** — not inherited
6. **Agents never write directly to canonical truth** — all writes through Pipeline
7. **Evidence is mandatory** — every agent action produces provenance
