---
name: projection-surface
description: >
  How surfaces are projected from Spine truth. SharedWorkbench is the sole output
  of the Projection Engine. No surface owns its own database. Every surface is
  a projection over the Spine.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Projection Surface Skill

Every navigation item is a surface. Every surface is a projection over the Spine.
No surface owns its own database. The Spine is the contract. The Workbench is the rendering.

## When to Apply

Reference this skill when:

- Building new workbench surfaces
- Understanding how SharedWorkbench is composed
- Implementing departmental views
- Wiring surface contracts to the Projection Engine

## Composition Pipeline

The Projection Engine is the sole `SharedWorkbench` producer.

```
Adaptive Spine
    ↓
1. ASSEMBLE — canonical entities from Spine (EntityAssembler)
    ↓
2. RESOLVE — relationship graph (RelationshipResolver)
    ↓
3. AI PROJECTION — AI insights enrichment (AIProjectionEnricher)
    ↓
4. ENRICH — knowledge, signals, capabilities, governance (parallel)
    ↓
5. READINESS — department operational readiness (ReadinessCalculator)
    ↓
6. ACTIONS — derive available actions from capabilities + governance
    ↓
7. TIMELINE — build entity timeline from Spine
    ↓
8. MEMORY — assemble memory from Knowledge
    ↓
9. TWIN CONTEXT — compose Twin-facing projection
    ↓
10. PROVENANCE — track data lineage
    ↓
11. COMPOSE — SharedWorkbench (the ONLY output)
```

## SharedWorkbench Shape

```typescript
interface SharedWorkbench {
  workspace_id: string;
  tenant_id: string;
  department: string;
  domain: string;
  entities: Map<string, SpineEntity[]>;
  relationships: RelationshipEdge[];
  timeline: TimelineEvent[];
  memory: MemoryEntry[];
  knowledge: KnowledgeEntry[];
  signals: Signal[];
  capabilities: Capability[];
  governance: GovernanceSummary;
  actions: AvailableAction[];
  twinContext: TwinContext;
  readiness: ReadinessScore;
  provenance: ProvenanceRecord[];
}
```

## Department-Specific Entity Mapping

Each department sees different entity types:

| Department          | Entity Types                                               |
| ------------------- | ---------------------------------------------------------- |
| CUSTOMER_SUCCESS    | account, person, engagement, task, signal, document, event |
| SALES               | account, person, deal, task, signal, event, document       |
| REVOPS              | account, deal, person, signal, event, document, task       |
| MARKETING           | account, person, campaign, signal, event, document, task   |
| PRODUCT_ENGINEERING | project, task, person, incident, signal, document, event   |
| FINANCE             | account, invoice, person, signal, document, event, task    |
| SERVICE             | account, person, ticket, signal, event, document, task     |
| PROCUREMENT         | vendor, contract, person, signal, document, event, task    |
| BIZOPS              | account, person, project, task, signal, document, event    |
| PERSONAL            | person, task, document, event, note, signal, engagement    |

## Surface Contracts

Each surface declares:

```typescript
interface SurfaceBackendContract {
  navId: string;
  route: string;
  projectionId: string;
  primaryEntityType: string;
  primaryTable: string;
  supportingTables: string[];
  readMode: "entity" | "collection" | "projection" | "timeline" | "graph" | "aggregate";
  commands: SurfaceCommand[];
  runtime: { queue?; publishEvents?; consumeEvents?; stream? };
  scope: { tenant?; workspace?; user?; role?; department? };
}
```

## Platform Surfaces (12)

| Surface               | Projection ID                  |
| --------------------- | ------------------------------ |
| Integration Manager   | platform.integrations          |
| Connector Marketplace | platform.connector-marketplace |
| Activation Hub        | platform.activation            |
| Capability Manager    | platform.capabilities          |
| MCP Pool              | platform.mcp-pool              |
| AI Models             | platform.ai-models             |
| Knowledge             | platform.knowledge             |
| Memory & Continuity   | platform.memory-continuity     |
| Automation            | platform.automation            |
| Pipelines             | platform.pipelines             |
| Governance            | platform.governance            |
| Observability         | platform.observability         |

## Admin Surfaces (9)

Organizations, Users, Roles, Permissions, Audit, Billing, Deployments, API Keys, Security

## Key Invariants

1. **No surface owns its own database** — all data comes from Spine projections
2. **SharedWorkbench is the sole output** — no other package may produce this shape
3. **The Workbench renders what the Projection Engine returns** — it never touches a database directly
4. **Each surface is a filter + layout over the same Spine entities** — views are not separate databases
5. **Linked views resolve the same canonical records through different projections** — no data copying

## References

- `packages/projection-engine/` — sole SharedWorkbench composer
- `packages/contracts/src/surfaces/` — surface contracts
- `packages/workbench-config/` — 12 role configurations
- `services/context-fetch/` — Active Context Bundle assembly
