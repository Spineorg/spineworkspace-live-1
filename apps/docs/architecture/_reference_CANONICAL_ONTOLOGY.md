# SpineWorkspace — Complete Canonical Ontology

> **SUPERSEDED (2026-08-31) — lineage only.** Authority lives in the Founder Canon: [`docs/canonical/00-SPINEWORKSPACE-SPINEWORKSPACE-CANON.md`](../../../docs/canonical/00-SPINEWORKSPACE-SPINEWORKSPACE-CANON.md).
>
> This document predates the 2026-08-31 canon and still uses retired terminology. Known drift: **Twin Workbench** → **AI Workbench** (ADR-2026-08-31-01); **Twin Memory** / **Twin AI Memory** → **AI Continuity Memory** (ADR-2026-08-31-02); the two-word form "Spine Workspace" is forbidden. Content left unedited as lineage.
> Reference document provided by founder (2026-08-24). Master conceptual model for
> SpineWorkspace and the underlying SpineWorkspace platform.
> Canonical MDX: [`CANONICAL_ONTOLOGY.mdx`](CANONICAL_ONTOLOGY.mdx)

The organizing center is **Business Context**.

Not AI. Not the Workbench. Not integrations. Not the agent network.

Everything exists to make **business context continuously available, projectable, actionable, governable, executable, and continuous across organizational work**.

---

## 1. The Complete Ontology at One Glance

```text
SPINEWORKSPACE
│
│  COMPANY — spineworkspace.com
│
└── SPINEWORKSPACE — spineworkspace.com (PRODUCT)
    ├── BUSINESS CONTEXT
    │   ├── Business Reality · Organizational Context · Business Memory
    │   ├── Current State · Historical State · Relationships · Events
    │   └── Decisions · Evidence · Policies · Commitments · Dependencies · Risks · Outcomes
    ├── SPINE FABRIC
    │   ├── Canonical Spine · Operational Spine · Operational Sandbox
    │   ├── Context Assembly · Memory · Continuity · Provenance
    │   └── Schema · Lineage · Reconciliation · Promotion
    ├── ORGANIZATION
    │   ├── Organization · Business Units · Departments · Teams · People
    │   └── Roles · Responsibilities · Authority · Policies · Goals · Objectives · Standards · Outcomes
    ├── BUSINESS DOMAINS
    │   ├── Executive · Sales · Marketing · Account Success · Technical Account Success
    │   ├── Support/Service · Finance · RevOps · Business Operations
    │   └── Product · Engineering · HR · Legal · IT · Security/Risk · Procurement · Administration
    ├── WORK
    │   ├── Business Objective · Work · Work Graph · Task · Assignment
    │   └── Decision · Approval · Communication · Research · Action · Dependency
    │       · Exception · Evidence · Execution · Outcome · Continuity
    ├── PROJECTION
    │   ├── User · Role · Domain · Responsibility · Authority · Permission
    │   └── Industry · Current Work · Relevance · Policy · Context
    ├── HUMAN WORKBENCH
    │   ├── Personal · Today · My Work · My Queue · Tasks · Inbox · Approvals
    │   └── Communications · Organizational Memory · Knowledge · Work Surfaces · Domain Projections
    ├── AI WORKSPACE
    │   ├── Twin · Twin Workspace · OODA · Coworker · Triage · Agents
    │   └── Working Memory · Context · Plans · Delegation · Handoffs · Execution State
    ├── AGENT FABRIC
    │   ├── Twin · Coworker · Triage · Domain Agents · Specialist Agents
    │   └── Research Agents · Workflow Agents · External Agents
    ├── CAPABILITY FABRIC
    │   ├── Capability · Capability Registry · Capability Contract · Capability Policy
    │   └── Inputs · Outputs · Evidence Requirements · Execution Binding
    ├── EXECUTION FABRIC
    │   ├── API · MCP · Spine Tools · Workflow · Pipeline · ADK
    │   └── Agent Runtime · Orchestration · Queue · Worker · Durable Execution
    ├── GOVERNANCE
    │   └── Identity · Authority · Permissions · Policy · Risk · Approval · Consent · Evidence · Audit · Accountability
    ├── CONNECTIVITY
    │   ├── Connector · Provider · API · MCP · OAuth · Credential Reference
    │   └── Webhook · Event · Sync · Schema Ingestion · External Platform
    ├── MEMORY
    │   └── Personal · Conversational · Agent · Work · Entity · Organizational Staging · Organizational Published
    ├── RECONCILIATION
    │   └── Intent · Execution · Receipt · Actual State · Verification · Reconciliation · Outcome
    └── PLATFORM SUBSTRATE
        ├── Identity · Configuration · Routing · AI Runtime · Execution Runtime
        ├── Communications · Governance Runtime · Infrastructure · Observability
        └── Metering · OmniRoute
```

---

## 2. Dual Hosting / Product Domain Ontology

**This is the actual dual-domain model** (the one referenced as "dual domain architecture").

### Domain 1 — SpineWorkspace

```text
spineworkspace.com
```

> **SpineWorkspace, the company, platform builder, technology provider and corporate authority.**

```text
SpineWorkspace
├── Company · Platform · Technology · Solutions
├── Resources · Documentation · Corporate
```

### Domain 2 — SpineWorkspace

```text
spineworkspace.com
```

> **SpineWorkspace, the customer-facing product and work environment.**

```text
SpineWorkspace
├── Product · Workspace · Work · Business Domains
├── Communications · Personal · Twin · Administration
```

So:

```text
SPINEWORKSPACE (spineworkspace.com)
       │ builds / operates
       ▼
SPINEWORKSPACE (spineworkspace.com)
```

Business domains such as Finance or Sales are **inside SpineWorkspace**. They are not the second meaning of the dual-domain terminology.

---

## 3. Business Context Ontology

Business Context is the center of the product.

| Term                      | Meaning                                                                                                                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Business Reality**      | Complete current + historical state of entities, work, relationships, events, decisions, transactions, commitments, policies, outcomes                                                                                                          |
| **Business Context**      | Subset/representation of reality needed to understand or perform particular work                                                                                                                                                                |
| **Business Memory**       | Persistent information retained from previous activity                                                                                                                                                                                          |
| **Organizational Memory** | Governed institutional knowledge surviving sessions and agents — derived from organizational events, decisions, evidence, work outcomes and approved interpretations; NOT raw chat, agent memory, unreviewed extraction, or a bare vector index |
| **Continuity**            | Preservation of coherent work across time, people, systems, teams, sessions, AI actors                                                                                                                                                          |

Core relationship:

```text
Memory + Current State + Context + Work History = Continuity
```

---

## 4. Organization Ontology

The organization is the root business object.

```text
Organization
├── Identity
├── Structure (Business Unit → Department → Team → Function)
├── People (Employee · Manager · Relationship)
├── Roles · Responsibilities · Authority
├── Goals · Objectives · Standards · Policies
└── Processes · Capabilities · Outcomes
```

Organizational lifecycle:

```text
Need → Goal → Objective → Plan → Work → Assign → Execute → Monitor
→ Decide → Complete → Verify → Reconcile → Outcome → Learn → Continuous Improvement
```

---

## 5. Organization Does Not Become Departmental Copies

One shared context. Departments and roles are **projection and authority dimensions**, not storage partitions.

```text
ONE ORGANIZATION → CANONICAL SPINE
        ├─ Sales ─┐
        ├─ CS ────┼── same Work Graph
        └─ Finance┘
```

Cross-team work uses governed projections of the same Work Graph — no duplicated databases.

---

## 6. Business Domain Ontology

Domains represent **where work belongs**: Executive, Sales, Marketing, Account Success,
Technical Account Success, Support/Service, Finance, RevOps, Business Operations, Product,
Engineering, HR, Legal, IT, Security/Risk, Procurement, Administration.

Configurable organizational dimensions. Domain sub-structures (Finance → Billing, Invoices,
Payments…; Account Success → Accounts, Health, Renewals…; Sales → Leads, Pipeline, Contracts…)
are Spine schema content — **never separate domain truth stores**.

---

## 7. Spine Schema Ontology

Models organizational reality, not provider APIs:

Organization · Person · Team · Role · Responsibility · Authority · Domain · Goal · Objective ·
Work · Task · Assignment · Project · Process · Workflow · Entity · Relationship · Event ·
Decision · Communication · Evidence · Policy · Capability · Agent · System · State · Outcome · Continuity.

---

## 8. Schema Synthesis Ontology

```text
Provider Schema → Mechanical Ingestion → Normalized Raw Schema → Primitive/Field Extraction
→ Semantic Synthesis → Canonical Entity Mapping → Canonical Relationships
→ Spine Schema Registry → Spine
```

The Schema AI Synthesis Engine translates heterogeneous provider structures into the canonical
organizational model. The Schema Generator is NOT "generate an API schema" — it is:

> **Translate heterogeneous system representations into the organization's canonical semantic model.**

---

## 9–13. Entity · Relationship · Event · Decision · Evidence

**Entities** (persistent business objects): Identity, Attributes, Relationships, State, History,
Provenance, Permissions, Domain, Source References. Examples: Organization, Person, Account,
Contract, Opportunity, Invoice, Ticket, Work, Task…

**Relationships**: Person→belongs_to→Team, Customer→owns→Account, Contract→generates→Invoice,
Work→assigned_to→Person, Work→delegated_to→Agent, Decision→affects→Work… Core part of the Work Graph.

**Events**: business/user/work/communication/system/agent/workflow/governance/approval/
execution/reconciliation/memory events. An event can produce context — an event does NOT
automatically become canonical memory.

**Decisions**: maker, context, alternatives, selected option, evidence, authority, timestamp,
consequences, work reference, result. Become org memory only via governance/promotion path.

**Evidence**: source, references, content, provenance, timestamp, freshness, confidence,
lineage, sensitivity. Evidence is not automatically truth — it supports truth claims.

---

## 14–15. Memory Ontology & Memory Authority

Canonical scopes: **Personal · Conversational · Agent · Organizational Staging · Organizational Published**.

Promotion rule:

```text
Event/Evidence → Context Assembly → Triage → Candidate → Staging → Governance
→ Approve/Reject/Defer → Canonical Promotion → Organizational Memory → Index/Projection
→ Human + Twin Context
```

Runtime vocabulary (memory SCOPES, not interchangeable storage): Session · User · Work · Entity · Organization.

**Authority rule:** _Memory informs organizational truth; it does not silently become organizational truth._

```text
Agent Memory → Evidence → Candidate → Governance → Published Organizational Memory
```

---

## 16–18. Triage Ontology

Triage = cognitive intake & classification boundary. Never canonical truth, never an authority grantor, never a canonical writer.

Performs: intake, classification, entity linking, duplicate detection, conflict detection,
ambiguity detection, sensitivity/materiality/freshness/completeness assessment, memory-scope
classification, governance recommendation, staging.

May write (operational/staging): triage item, candidate, classification, entity links,
provenance, confidence, conflict findings, memory scope, governance recommendation, review
state, correlation ID, causation ID.

May NEVER write: canonical entity state, approved organizational memory, authoritative policy,
permissions, authority grants, canonical relationships, promoted outcomes.

State machine:

```text
Candidate ── Repair / Reject / Defer
     └── Pending Approval ── Reject (terminal) | Approve → Promote → Published
```

No `AUTO_APPROVE`. Doctrine:

> **Triage classifies. Governance decides. The Pipeline promotes. Spine owns organizational memory. Twin consumes the governed result.**

---

## 19. Projection Ontology

Projection translates shared Spine state into a user-specific view. Dimensions: organization,
domain, role, responsibility, authority, permissions, current work, business context,
relevance, policy, industry, preferences.

Path:

```text
Authenticated User → Gateway/TenantGate → Projection Contract
→ Policy-filtered Spine Read Model → Versioned View Manifest → Workbench
```

---

## 20–23. Work · Work Graph · Assignment · Allocation

**Work** spans users/domains/systems/AI actors: objective, desired outcome, current state,
owner, participants, assignments, tasks, decisions, communications, dependencies, constraints,
evidence, actions, agent work, workflow state, approvals, exceptions, execution, results,
reconciliation, continuity.

**Work Graph**: Goal → Objective → Work → {Task, Decision, Communication, Approval, Research,
Action, Exception, Dependency, Agent Assignment, Workflow, Outcome}.

**Assignment** targets: Human, Twin, Coworker, Domain Agent, Specialist Agent, Workflow,
System, Human+AI. Contains assignee, role, authority, capability, scope, priority, deadline,
status, dependency, evidence requirement, expected outcome.

**Work Allocation** answers _"who or what should perform what now?"_ from capability,
responsibility, authority, risk, complexity, context, urgency, cost, availability, preference,
historical performance, policy → Human / AI / Agent / System / Human+AI. A central product primitive.

---

## 24–27. Workbench · Regions · Surfaces · Self-Organizing

Generated from: Business Context + Organizational Memory + Role + Responsibility + Domain +
Authority + Current Work + Preferences + Twin State.

Regions:

```text
SPINE WORKBENCH
├── Orientation (Home · Today · My Work · My Queue)
├── Personal (Notes · Projects · Calendar · Activity)
├── Communication (Email · Chat · Meetings · Calls · Documents)
├── Organizational Memory (Decisions · Documents · Policies · Processes · Knowledge · Meeting Memory · Work History)
├── Work (Active · Waiting · Approval · Delegated · Blocked · Completed)
└── Domain Workspaces (Sales · Finance · Customer Success · …)
```

Work Surface modes: Grid, Board, Canvas, Timeline, Entity View, Workflow View, Dashboard, Feed, Calendar. A surface is a representation — not the entity.

Self-organizing ≠ LLM randomly rearranging UI. It means contextual projection from intent,
role, responsibility, active work, capabilities, context, changes, governance.

Boundary: **personal/reversible adaptation automatic; shared/consequential requires governance.**

Allowed auto: view order, density, prefetch, cache, notification ranking, capability placement.
Never silent: canonical schema, canonical truth, permissions, authority, governance thresholds,
institutional memory, shared structures, workbench taxonomy.

---

## 28–32. Twin · Twin Workspace · Coworker · Agents · Handoffs

**Twin** = user's primary digital representative and AI work partner:

```text
Receive Intent → Access Context → Reason → Plan → Allocate → Delegate
→ Invoke Capabilities → Monitor → Handle Exceptions → Communicate → Report → Maintain Continuity
```

**Twin Workspace** = AI operating surface (context, current work, tasks, plans, decisions,
delegation, agent assignments, tool calls, workflow runs, communications, evidence, results,
artifacts, working memory). Not canonical organizational memory.

**Coworker** = operates near the human's active surface: active-context observation, retrieval,
preparation, communication support, workflow assistance, screen/surface context, Twin sync.

**Agent**: identity, purpose, capability, context scope, authority scope, tenant scope, policy,
evidence requirements, work input/output, reconciliation. Types: Twin, Coworker, Triage,
Domain, Specialist, Research, Workflow, External. Handoffs transfer work context — never
ownership of organizational memory.

**Handoff payload**: request ID, work ID, capability, context reference, result, status,
evidence, actions taken, errors, confidence, timestamp, attribution, recommended next step.
Twin validates before incorporating.

---

## 33–34. Context Assembly & AI Boundary

Context Assembly produces **minimum sufficient relevant context**:

```text
Spine → Context Assembly → Permission Filter → Purpose Filter → Freshness Filter
→ Relevance Filter → Operational Context
```

Inputs: current entity state, related entities, recent/historical events, decisions,
communications, documents, policies, work state, role, permissions, relationships, previous outcomes.
Never dump the entire Spine into the model.

```text
CANONICAL SPINE ──(never direct)──► CONTEXT ASSEMBLY ──► filters ──► OPERATIONAL SANDBOX
                                                                    ├─ Twin · Coworker
                                                                    ├─ Domain Agents
                                                                    └─ External Agents
```

---

## 35–36. Capability & Execution

Capability = businessly meaningful action (retry_payment, send_customer_message,
approve_discount…). Contains: ID, description, inputs, outputs, required context, required
authority, risk, evidence requirement, policy, available implementations.

Executes through API/MCP/Spine Tool/Workflow/Pipeline/ADK/Orchestrator/Provider SDK — user
never needs to know which:

```text
User Intent → Capability → Governance → Execution Binding → Execution
```

---

## 37–40. Governance · Communication · Lifecycle · Reconciliation

Governance decides **whether an action may occur**; Intelligence decides **what might be a good
action**. Contains identity, tenant, role, permission, authority, policy, risk, consent,
approval, evidence, audit, accountability.

Communication (email/chat/meetings/calls/notifications/approvals) can create evidence,
decisions, assignments, approvals, commitments, work events — therefore part of continuity.

Execution lifecycle:

```text
Intent → Plan → Capability → Governance → Execution → Receipt → Verification
→ Reconciliation → Outcome
```

Provider success is not enough — confirm intended business outcome occurred. Reconciliation
states: Confirmed, Failed, Unknown, Divergent, Partially Complete, Pending Reconciliation.

---

## 41–42. Operational vs Canonical · Storage

> **Operational Spine is the state of the machine. Canonical Spine is the state of the business.**

Spine Cache = default agent read surface — not truth, never a write target.

Storage ownership (physical techs are implementation details):

```text
CANONICAL: entities · relationships · lineage · schema · work · governance · audit · published memory
RAW/EVIDENCE: files · attachments · raw payloads · immutable evidence
DERIVED: embeddings · search index · retrieval index
OPERATIONAL: active context · idempotency · runtime state · projection snapshots · sync state
CACHE: sessions · hot projections · connector state · invalidations
```

---

## 43. Documentation Ontology

Canonical hierarchy: 01 Product Doctrine · 02 Business Context/Spine Ontology · 03 Org Memory ·
04 Spine Schema · 05 Projection Contract · 06 Work Graph/Allocation · 07 Spine Workbench ·
08 Twin/AI Workspace · 09 Triage · 10 Agent Fabric · 11 Capability Fabric · 12 Execution Fabric ·
13 Governance · 14 Connectivity · 15 Reconciliation · 16 Platform Architecture ·
17 Implementation Reality · 18 ADR · 19 Runbooks · 20 API/Contracts.

---

## 44–45. Repository & Apps Ontology

Apps are surfaces; services/packages/infrastructure implement the ontology.

Target taxonomy: `services/{spine,context,projections,work,twin,triage,coworker,agents,governance,reconciliation,orchestration}`,
`schemas/{canonical,operational,projections,events}`, `workflows/{work,approvals,reconciliation,lifecycle}`,
`mcp-servers/{connectors,capabilities,external-agents}`,
`infrastructure/{cloudflare,database,queues,durable-objects,storage,observability}`.

App mapping: apps/web → User Workbench + Twin Workspace · apps/mobile → Mobile Workbench ·
apps/portfolio → Executive Projection · apps/one-access(+console) → Identity ·
apps/platform → Customer Platform Admin · apps/platform-console → IW Platform Operations.

---

## 46–48. Views · Interaction · Lifecycle

Three views: **User** ("what do I need to know and do?" → Workbench+Twin) · **Operator**
("how is the work being executed?" → Platform Console) · **System** ("how is infrastructure
functioning?" → Runtime surfaces). Users never need the system view.

Interaction model: STORE → ASK → DECIDE → APPROVE/REJECT/MODIFY/CONSULT → EXECUTE → VERIFY →
RECONCILE → CONTINUE. Operational semantics, expressible via clicks/chat/NL/Slack/email/approval surfaces.

Canonical User–Twin Lifecycle:

```text
USER → WORKBENCH → INTERACTION → COWORKER CONTEXT GATHERING → TWIN OBSERVE
→ SPINE CONTEXT ASSEMBLY → TWIN ORIENT → CONTEXT PROJECTION → USER REVIEW → USER DECISION
→ TWIN RE-ORIENT → WORK ALLOCATION → AGENT/WORKFLOW/CAPABILITY → GOVERNANCE → EXECUTION
→ SOURCE SYSTEM → RECEIPT → RECONCILIATION → SPINE CONTINUITY → TWIN → USER
```

Grounded in the Payment Failure operating flow.

---

## 49–50. Learning & Auto-Tuning

Learning: Observation → Pattern → Learning → Adaptation → Suggestion → Governance → Action.
Twin may learn preferences, styles, escalation paths, workflows, agent performance, patterns.
Learning NEVER overrides permissions, authority, policy, governance, canonical truth.

Auto-tuning boundary — allowed silently: personal view order, density, prefetch, cache,
notification ranking, capability placement. Requires approval: canonical schema, canonical
truth, permissions, authority, governance thresholds, published org memory, provider scope,
shared structure, workbench taxonomy.

> **Personal and reversible may adapt; shared and consequential requires approval.**

---

## 51–52. Relationship Graph & Product Loop

ORGANIZATION owns goals, defines objectives/people/roles/policies → WORK GRAPH realizes
objectives, contains work, connects entities, assigns humans/Twin/agents, generates
decisions/communications, requires approvals, invokes capabilities, executes through
workflows/tools/agents, produces evidence, reaches OUTCOME → RECONCILIATION → SPINE →
CONTINUITY/MEMORY.

Complete loop:

```text
BUSINESS PURPOSE → NEED → GOAL/OBJECTIVE → WORK → BUSINESS CONTEXT → SPINE FABRIC
→ CONTEXT ASSEMBLY → PROJECTION → WORKBENCH ↕ TWIN → ALLOCATION → HUMAN/AI/HUMAN+AI
→ GOVERNANCE → CAPABILITY → EXECUTION → SOURCE SYSTEM → ACTUAL STATE → RECONCILIATION
→ OUTCOME → ORGANIZATIONAL MEMORY → LEARNING → NEXT WORK
```

---

## 53. The Architecture in One Sentence

> **SpineWorkspace builds SpineWorkspace, a human–AI work coordination platform centered on Spine
> Fabric—the contextual business memory and operational continuity layer through which fragmented
> organizational reality is normalized, assembled into relevant Business Context, projected by
> role and responsibility into the Spine Workbench, consumed by a user's bounded Twin through an
> operational sandbox, coordinated across Coworker, Triage, agents, capabilities and workflows,
> governed before consequential action, executed across connected systems, reconciled against
> actual state, and returned to organizational continuity as the basis for the next piece of work.**

---

## 54. The Deepest Ontological Question

> For this organizational need, objective, work, user, role, domain, context, moment:
> what should the human do, what should the Twin do, what together, what delegated, what is
> authorized, what is missing, what next — and how do we know the business outcome actually occurred?

Foundational law:

> **Business Context is the center. Spine Fabric preserves and serves that context. Human and AI
> operate on governed projections of it. Work is shared. Authority is governed. Execution is
> reconciled. Continuity is preserved.**
