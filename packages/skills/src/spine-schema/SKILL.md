---
name: spine-schema
description: >
  Governed read/write access to Spine schema, memory, and entity truth.
  Covers human memory, AI-based memory, governed writes, and policy-filtered reads.
  Use when agents need to read Spine entities, propose memory writes, or understand
  the memory hierarchy (session/user/work/entity/org).
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Spine Schema Skill

Governed access to the SpineWorkspace Spine — the connected business fabric that
holds structured truth, memory, relationships, and evidence.

## When to Apply

Reference this skill when:

- Reading Spine entities (accounts, contacts, deals, tasks, etc.)
- Proposing memory writes (AI-generated insights, decisions, patterns)
- Understanding memory scopes and governance boundaries
- Assembling Active Context Bundles for workbench surfaces
- Linking entities across departmental views

## Core Concepts

### 16 Root Concepts

The Spine has 16 irreducible concepts:

| Concept      | Prefix  | Description                         |
| ------------ | ------- | ----------------------------------- |
| Organization | `org_`  | Legal entity owning the tenant      |
| Workspace    | `wsp_`  | Bounded context inside Organization |
| Person       | `usr_`  | First-class human                   |
| Team         | `team_` | Durable grouping of Persons         |
| Process      | `proc_` | Repeatable set of capabilities      |
| Project      | `prj_`  | Temporary initiative with timeline  |
| Objective    | `obj_`  | Measurable goal                     |
| Outcome      | `out_`  | Evidence-verified result            |
| Asset        | `ast_`  | Durable resource                    |
| Knowledge    | `knw_`  | Curated institutional memory        |
| Decision     | `dec_`  | Governance-approved choice          |
| Policy       | `pol_`  | Declarative rule                    |
| Capability   | `cap_`  | Declarable action on the fabric     |
| Signal       | `sig_`  | Derived delta with score            |
| Memory       | `mem_`  | Captured observation with lifecycle |
| Conversation | `conv_` | Twin-User dialog                    |

### Memory Scopes

| Scope   | Primary Store       | Write Policy              | Lifecycle                    |
| ------- | ------------------- | ------------------------- | ---------------------------- |
| session | Durable Object      | runtime_only              | session                      |
| user    | DO + D1 index       | user_direct (no approval) | until_user_clears            |
| work    | DO + D1 index       | admin_approves            | workspace_retention          |
| entity  | D1 + R2 + Vectorize | pipeline_or_twin_proposal | subject_lifecycle            |
| org     | D1 + R2 + Vectorize | senior_admin_approves     | permanent_until_hitl_removal |

### Memory Kinds

| Kind       | Description                 | Example                                  |
| ---------- | --------------------------- | ---------------------------------------- |
| working    | Current task context        | "Reviewing ACME expansion opp"           |
| episodic   | Past events with timestamps | "Last renewal required legal escalation" |
| semantic   | Learned facts               | "ACME prefers quarterly billing"         |
| procedural | How-to knowledge            | "Escalation path: CSM → VP → Legal"      |
| preference | User/org preferences        | "User prefers Slack over email"          |
| continuity | Cross-session threads       | "Deal stalled at proposal stage"         |

## Read Operations

### spine.entity.get

Read a single Spine entity with optional relationships.

```
Input:  { entity_spine_id: string, include_relations?: boolean }
Output: EntityEnvelope + RelationshipEdge[]
Governance: none (read-only)
```

### spine.entity.list

List entities by type with filters.

```
Input:  { canonical_type: string, filters?: object, limit?: number }
Output: EntityEnvelope[]
Governance: none
```

### context.fetch

Assemble an Active Context Bundle — policy-filtered, redacted.

```
Input:  { source_view_id, selected: { entity_spine_id, department_record_type, department_record_id }, include?: { relations, memory, evidence, vectors, capabilities } }
Output: ActiveContextBundle
Governance: policy_evaluation (redactions, role checks, field projection)
```

### memory.read

Read memory entries by scope.

```
Input:  { scope: MemoryScope, subject_id?: string, kind?: MemoryKind, limit?: number }
Output: MemoryEntry[]
Governance: scope_policy
```

### memory.search

Semantic + keyword search across memory scopes.

```
Input:  { query: string, scopes?: MemoryScope[], entity_id?: string, limit?: number }
Output: MemoryEntry[] + SemanticChunk[]
Governance: scope_policy
```

## Write Operations (All Governed)

### memory.note.create

Human creates a personal note — no approval gate.

```
Input:  { title: string, content: string, entity_links?: string[], tags?: string[] }
Output: MemoryEntry
Governance: user_direct
Scope: user
```

### memory.decision.record

Human records a decision — no approval gate.

```
Input:  { decision: string, context: string, alternatives?: string[], evidence_ids?: string[] }
Output: Decision
Governance: user_direct
Scope: user
```

### memory.propose

AI proposes a memory write — requires governance.

```
Input:  { scope: "org"|"work"|"entity", kind: MemoryKind, key: string, content: object, summary?: string, confidence: number, source_refs: string[], entity_links?: string[] }
Output: Proposal (status: pending_review or auto_approved)
Governance: proposal_lifecycle
Write Rule: continuity_pipeline_writes
```

Scoring pipeline (5 dimensions):

1. Evidence Quality (0.30)
2. Category Fit (0.20)
3. Novelty (0.20)
4. Specificity (0.15)
5. Entity Linkage (0.15)

Score >= 0.85 → auto_approved
Score < 0.6 → rejected
Else → pending_review → HITL

### spine.entity.propose

Propose a new entity or entity update — always governed.

```
Input:  { canonical_type: string, data: object, source_refs: string[], origin: "human"|"ai"|"connector" }
Output: Proposal
Governance: proposal_lifecycle
Truth Boundary:
  may_reference_structured_truth: true
  may_replace_structured_truth: false  # spawn, don't transform
  must_include_source_refs: true
```

### brainstorm.create

Start an AI brainstorm session.

```
Input:  { topic: string, model?: string, context?: string }
Output: BrainstormSession
Governance: rate_limited (20 req/min)
```

### brainstorm.insight.promote

Promote a brainstorm insight to memory.

```
Input:  { insight_id: string, target_scope: "org"|"personal" }
Output: Proposal
Governance: triage_scoring
  confidence >= 0.85 → auto_approved
  confidence < 0.5 → discarded
  else → pending_review
```

## Blocked Operations

These are explicitly forbidden:

- `memory.promote_without_approval` — no bypassing governance
- `direct_supabase_write` — must go through Pipeline
- `spine.direct_write` — context fetch is read-only

## Governance Flow

```
Read:  context.fetch → policy_evaluation → redactions → field_projection → response
Write: intent → proposal_lifecycle → scoring → HITL → approval_token → Pipeline → Spine
```

## Key Invariants

1. **Context fetch is read-only** — no direct writes from reads
2. **Memory never replaces structured truth** — it references, never overwrites
3. **All AI memory starts as `staging`** — must be approved before surfacing in org/team/role scopes
4. **Personal memory is user-private** — no governance gate
5. **Provenance is mandatory** — every memory entry must have `source_refs`
6. **Write boundary** — `continuity_pipeline_writes` is the only write path
7. **Truth boundary** — `may_replace_structured_truth: false` — AI spawns new entities with links, never transforms originals

## Three-Plane Fusion

When reasoning over entities, the system fuses evidence from 3 planes:

- **Plane A (Spine):** signals, metrics, events from D1
- **Plane B (Context):** artifacts, emails, documents from D1
- **Plane C (AI Memory):** brainstorm sessions, insights from D1

Each piece of evidence gets an `EvidenceRef` with ref_type, relevance_score, and display_label.

## References

- `packages/spine-schema/` — canonical schema definitions
- `packages/spine-entities/` — 7 canonical entity types + business entities
- `services/context-fetch/` — Active Context Bundle assembly
- `services/continuity/` — memory scopes and triage
- `services/intelligence/src/govern/` — proposal lifecycle
- `services/pipeline/src/memory-promoter.ts` — governance gate
