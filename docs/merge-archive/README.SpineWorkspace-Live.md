# SpineWorkspace

> **Spine InnovTech is the company. SpineWorkspace is the product: the workspace where humans and AI work on the same business context, with separate continuity, governed execution, and one continuous work loop.**

> **Repository scope ([ADR-2026-11-12-03](docs/canonical/adr/ADR-2026-11-12-03-platform-repository-and-product-separation.md)):** this repository is the **Spine Intelligence Platform**, the platform layer beneath the workspace. The Workbench (`apps/web`) and the public site (`apps/marketing`) are product apps that consume the platform through its published surface. They are being extracted to their own repository.

**Company:** Spine InnovTech Private Limited (display: Spine InnovTech)

**Company / platform domain:** `spineworkspace.com`  
**Product:** SpineWorkspace  
**Product domain:** `spineworkspace.com`

## Canonical product model

```text
SPINEWORKSPACE
= Human Workbench
+ AI Workbench
+ Shared Business Context
+ Separate Human and AI Continuity
+ Governed Work and Execution
```

**Core principle:**

> **Humans govern. AI helps. Spine preserves continuity.**

The product is not a generic AI chat application, integration catalog, SaaS replacement, or autonomous-agent platform. It is a human–AI work environment constituted by the **Business Context Spine**.

## Architecture

For implementers: the full architecture map, operating model, and canonical documentation are in `docs/canonical/` and `docs/canon/`.

**Mandatory architecture map:** [`docs/canonical/07-FULL-ARCHITECTURE-ASCII-MAP-AND-FLOWS.md`](docs/canonical/07-FULL-ARCHITECTURE-ASCII-MAP-AND-FLOWS.md) — YAML boot-first configuration, four flows (A–D), truth–context linking, human entry, and execution loop. Read after [`docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md`](docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md) (constitutional product rule).

See [`docs/canon/README.md`](docs/canon/README.md) for the complete read order and operating pack index.

---

## Business Context is the foundation

> **The Spine gives work its business context.**

Business Context is the semantic foundation connecting organizational business reality to Work, Humans, AI, Agents, Memory, Knowledge, Capabilities, Communication, Decisions, Governance, Execution, Evidence, Continuity and Outcomes.

The canonical loop is:

```text
Business
   ↓
Context
   ↓
Work
   ↓
Action
   ↓
Outcome
   ↓
Context
```

A view without business context is only a table. An action without business context is an untyped write. A Twin without business context is a chatbot. An agent without business context is a script.

## Spine Fabric

The **Business Context Spine / Spine Fabric** is the semantic operating substrate of SpineWorkspace. It preserves the contextual business reality required for continuous work: entities, relationships, events, work, decisions, evidence, provenance, operational state, validated outcomes and organizational memory.

```text
                         ORGANIZATIONAL BUSINESS
                                  │
                                  ▼
                    BUSINESS CONTEXT SPINE
                                  │
          ┌───────────────────────┼───────────────────────┐
          │                       │                       │
       HUMAN                    AI                    ORGANIZATION
          │                       │                       │
          ▼                       ▼                       ▼
  Human Workbench          AI Workbench             Shared Work
          │                       │                       │
          ▼                       ▼                       ▼
Personal Contextual       AI Continuity           Organizational
     Memory                  Memory                   Memory
          │                       │                       │
          └───────────────────────┼───────────────────────┘
                                  │
                                  ▼
                    Contextualized Capabilities
                    Agents · Knowledge · Tools
                    Communication · Decisions
                                  │
                                  ▼
                       GOVERNED EXECUTION
                                  │
                                  ▼
                    OUTCOME / EVIDENCE / STATE
                                  │
                                  ▼
                    RECONCILIATION → SPINE
```

### Three continuity scopes

```text
Business / Organizational Memory
= what the organization knows and what has become organizational reality

Personal Contextual Memory
= what matters to the human while operating on the business

AI Continuity Memory
= what AI needs to maintain continuity while helping with business work
```

> **User thought ≠ AI inference ≠ Organizational truth.**

Personal and AI continuity operate **on** Business Context. Neither becomes organizational truth merely by being stored; governed work and validated outcomes are required for organizational promotion.

## Human Workbench and AI Workbench

The Human Workbench and AI Workbench are **two projections over the same Business Context Spine**, not two independent applications.

```text
                 BUSINESS CONTEXT SPINE
                         │
             ┌───────────┴───────────┐
             │                       │
       HUMAN PROJECTION        AI PROJECTION
             │                       │
             ▼                       ▼
      HUMAN WORKBENCH          AI WORKBENCH
             │                       │
       Personal Memory          AI Continuity
             │                       │
             └───────────┬───────────┘
                         │
                    SHARED WORK
                         │
                         ▼
                 BUSINESS OUTCOMES
```

> **The projection changes. The business reality does not.**

### Human Workbench

The primary human operating experience for business work. It answers: **what is my work, what does it mean, and what should I do next?**

Canonical areas include:

- **Today / Personal Work**
- **Communications**
- **Organization Memory / Knowledge**
- **Work** and domain-specific operating views

### AI Workbench

The AI operating environment over the same Business Context Spine. It is where the user's **Twin** and governed **Spine Agents** participate in business work.

### Twin

The **Twin is the human-facing contextual AI coworker operating inside the AI Workbench.** Twin is not the AI Workbench itself and is not a second organizational authority.

Twin can understand work, assemble context, reason and propose, coordinate, delegate bounded work, invoke governed capabilities, monitor execution, verify results and report outcomes.

### Spine Agents

Spine Agents are governed digital employees operating within business context, with defined identity, authority, memory namespace and capabilities. They are participants in Work, not independent sources of truth or authority.

## Work

**Work is the primary coordination unit. A Task is a component of Work.**

Work can be allocated among:

- Human
- Twin
- Spine/domain specialist agent
- External agent
- Connected system or workflow
- Human + AI together

Allocation is contextual and considers capability, authority, responsibility, risk, complexity, urgency, cost, availability and policy.

The product is therefore organized around **business work and outcomes**, not around individual tools.

## Projection

One organizational reality can be projected differently for each participant without duplicating canonical truth.

```text
ONE BUSINESS REALITY
        ↓
BUSINESS CONTEXT SPINE
        ↓
PROJECTION ENGINE
        ↓
Role × Domain × Responsibility × Authority × Policy × Relevance
        ↓
AUTHORIZED PARTICIPANT CONTEXT
```

The **Projection Engine is the context → workspace compiler**. Projections are derived views; they do not become alternate sources of truth.

## Context → work → governed execution

The canonical execution path is:

```text
Business Context
      ↓
Work
      ↓
Context Package / Projection
      ↓
Human / Twin / Spine Agent
      ↓
Capability
      ↓
Governance
      ↓
Hermes
      ↓
External Effect
      ↓
Outcome / Evidence
      ↓
Re-ingestion
      ↓
Verification
      ↓
Reconciliation
      ↓
Canonical Spine Update
```

A model recommendation, Twin request, MCP message or agent handoff does **not** grant authority. Governance determines whether a consequential operation may occur; Hermes coordinates approved execution.

## Bridge and interoperability

The Bridge is the governed communication boundary connecting humans, AI, agents, workflows and connected systems.

```text
Human Workbench
      ↕
Business Context Spine
      ↕
AI Workbench / Twin / Spine Agents
      ↕
Governed Bridge
      ↕
MCP / ACP / connector mechanisms
      ↕
Connected Tools / Services
```

**MCP, ACP and related transport/runtime mechanisms are implementation mechanisms, not product authorities.** Authority remains with the governed execution path.

## Ingestion and continuity

Business context is assembled through a governed ingestion lifecycle:

```text
Source Systems
   ↓
Connector Ingestion
   ↓
Loader / Normalizer / Identity Resolution
   ↓
Triage
   ↓
Context Assembly
   ↓
Spine
```

The governing rule is:

> **Triage classifies. Governance decides. Pipeline promotes. Spine owns organizational memory.**

Triage cannot independently promote information into canonical organizational truth.

External state changes close through:

```text
Outcome
 → Re-ingestion
 → Verification
 → Reconciliation
 → Canonical Spine
```

Execution is not complete merely because an external API returned success.

## Organizational knowledge

```text
Source Data
  → Context
  → Work
  → Decision
  → Action
  → Outcome
  → Re-ingestion
  → Verification
  → Reconciliation
  → Governed Promotion
  → Organizational Memory
```

Organizational memory is validated, contextualized and governed business knowledge. It is not simply imported source data and is not equivalent to AI continuity memory.

## Platform substrate

SpineWorkspace provides the infrastructure required to make SpineWorkspace operate:

| Platform capability               | Responsibility                                                  |
| --------------------------------- | --------------------------------------------------------------- |
| **Identity**                      | Tenant, user and authority boundary                             |
| **Connectivity**                  | Connected systems and integration substrate                     |
| **Discovery / Activation**        | Available and activated connectors, capabilities and resources  |
| **Business Context**              | Synthesis of fragmented operational reality                     |
| **Spine**                         | Contextual business memory and organizational continuity        |
| **Projection**                    | Authorized participant/workbench context                        |
| **AI Runtime**                    | Twin and governed agent participation                           |
| **Capabilities**                  | What can be performed                                           |
| **Governance**                    | Whether it may be performed and under whose authority           |
| **Hermes**                        | Reliable coordination of approved execution                     |
| **Bridge**                        | Communication/interoperability between participants and systems |
| **Verification / Reconciliation** | Proves resulting business state and closes the continuity loop  |
| **Observability / Audit**         | Runtime evidence, accountability and operational visibility     |

> **Spine InnovTech builds the platform substrate; SpineWorkspace is the business work environment.**

## Repository role

`spineworkspace-live` is the primary integrated implementation surface for the SpineWorkspace platform and SpineWorkspace product architecture.

```text
spineworkspace-live/
├── apps/             # Product and platform application surfaces
├── packages/         # Shared contracts, schemas and libraries
├── services/         # Platform, Spine, intelligence, integration and runtime services
├── contracts/        # Versioned cross-runtime contracts
├── docs/             # Canonical, architecture and implementation documentation
├── scripts/          # Validation and repository tooling
└── infrastructure/  # Deployment and runtime infrastructure
```

Folder names are implementation structure, not architectural authority. The canonical architecture and ADRs define the boundaries.

## Documentation authority

The current canonical source is:

1. [`docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md`](docs/canonical/00-SPINEWORKSPACE-SPINEINNOVLABS-CANON.md) — current product and architecture canon.
2. [`docs/canonical/07-FULL-ARCHITECTURE-ASCII-MAP-AND-FLOWS.md`](docs/canonical/07-FULL-ARCHITECTURE-ASCII-MAP-AND-FLOWS.md) — mandatory full ASCII map (flows A–D, YAML/EffectiveConfig boot, linking, entry, execution).
3. [`docs/canon/README.md`](docs/canon/README.md) — operating pack (step-by-step companions to `07`).
4. `docs/canonical/adr/` — explicit architectural decisions and supersession records (`ADR-2026-10-06-03` adopts mandatory `07` read order).
5. [`ROADMAP.md`](ROADMAP.md) — implementation roadmap and exit criteria.
6. Applicable frozen architecture and contract documents under `docs/`.

`PRODUCT_FRAMING_LOCK.md` is retained as lineage and is **superseded** by the current canon. It must not be used to redefine the product model.

## Development

Prerequisites: Node.js 20+, pnpm 9+ and the environment/secrets required by the selected application or service.

```bash
git clone git@ssh.bitbucket.org:iworg/spineworkspace-live.git
cd spineworkspace-live
pnpm install
cp .env.example .env.local
pnpm dev
```

Common checks:

```bash
pnpm lint        # all packages
pnpm typecheck   # all packages
pnpm test        # all packages
pnpm build       # all apps + services
```

## Identity and entry

One **Descope project** serves every environment — there is no separate test/prod identity split. Entry converges on the same auth + binding services from two journeys:

- **AI host journey** — ChatGPT/Claude/Cursor/Devin/Hermes lists the Spine Network plugin → OAuth with SpineWorkspace auth (social, SSO, or AI-host) → onboarding.
- **Marketing journey** — `spineworkspace.com` → signup → same auth → onboarding.

Post-auth onboarding collects **account context (Personal | Organization) → organization → industry → role → host intent**; these resolve tenant membership and the projection profile. Joining an existing organization requires invite, approved domain, or admin approval — naming an org grants nothing.

## Canonical surfaces

| Surface | Role |
| --- | --- |
| `mcp.spineworkspace.com/mcp` | Spine Network MCP — the single public tool surface ([tool registry](config/capabilities/mcp-global.json)) |
| `spineworkspace.com` | Product + marketing apex |
| `founderops.spineworkspace.com` | Workbench TEST deployment |

Secrets flow through Infisical `${VAR}` references only; Cloudflare service bindings (`GATEWAY`, `PROJECTION_CANVAS`) carry server-to-server calls on Workers — no public API calls between bound services.


## Architectural invariants

1. **Spine InnovTech is the company. SpineWorkspace is the product and infrastructure platform.**
2. **Business Context is the semantic foundation of SpineWorkspace.**
3. **The Business Context Spine is the substrate through which work receives business meaning and continuity.**
4. **Human Workbench and AI Workbench are projections over the same business reality.**
5. **Human and AI continuity remain separate from organizational truth.**
6. **The Twin operates inside the AI Workbench; Twin is not the AI Workbench.**
7. **Spine Agents are governed participants, not independent authorities.**
8. **The Projection Engine composes authorized participant/workbench context.**
9. **Work is the primary coordination unit; Task is a component of Work.**
10. **Capabilities describe what can be done; Governance determines whether it may be done.**
11. **Hermes coordinates approved execution; it does not define organizational truth.**
12. **AI does not receive unrestricted canonical-Spine authority.**
13. **Triage cannot directly promote canonical organizational memory.**
14. **MCP/ACP and connector mechanisms do not become authority layers.**
15. **Consequential execution closes through outcome, re-ingestion, verification and reconciliation.**
16. **Organizational Memory is the governed result of the business loop, not raw imported data or AI memory.**
17. **New concepts must compose with existing canonical contracts or explicitly version the architecture through an ADR.**

## Current implementation direction

```text
Business Context
→ Spine Fabric
→ Projection Engine
→ Human Workbench
→ AI Workbench / Twin / Spine Agents
→ Governed Bridge
→ Capability → Governance → Hermes
→ External Systems
→ Re-ingestion / Verification / Reconciliation
→ Organizational Memory
→ Next Work
```

See the canonical documentation and `ROADMAP.md` for implementation sequencing.

## License

Proprietary — SpineWorkspace.
