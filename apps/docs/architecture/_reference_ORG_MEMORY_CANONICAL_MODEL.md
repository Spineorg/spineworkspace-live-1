# Organizational Memory — Canonical Model

**Company:** SpineWorkspace
**Product:** SpineWorkspace
**Foundation:** Spine Fabric

## Definition

Organizational Memory is the governed, provenance-bearing institutional knowledge that survives beyond a single session or agent and can be used as shared business context.

It is derived from organizational events, decisions, evidence, work outcomes and approved interpretations.

## It is not

- raw chat history;
- agent working memory;
- a model's prior answer;
- an unreviewed extraction;
- a provider-specific database;
- a UI table;
- a vector index by itself.

## Lifecycle

```text
Event / Evidence
    ↓
Context Assembly
    ↓
Triage
    ↓
Candidate
    ↓
Staging
    ↓
Governance
    ↓
Approval / Rejection / Defer
    ↓
Canonical Promotion
    ↓
Organizational Memory
    ↓
Index / Projection
    ↓
Human + Twin Context
```

## Memory scopes

```text
Personal → Conversational → Agent → Organizational Staging → Organizational Published
```

Only the governed promotion path can move material into Organizational Published.

## Memory contract

Every published memory item carries:

- tenant identity;
- memory ID;
- category;
- source evidence;
- entity references;
- provenance/lineage;
- author/approver where applicable;
- creation/update timestamps;
- lifecycle state;
- freshness;
- confidence dimensions;
- conflict status.

## Architectural law

> **Memory informs organizational truth; it does not silently become organizational truth.**
