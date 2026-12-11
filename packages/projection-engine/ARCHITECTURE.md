# Projection Engine — Architecture Boundary

## Canonical Identity

**Runtime Layer:** Projection Engine (composition layer)
**Position:** Adaptive Spine → **Projection Engine** → Shared Workbench → Human + Twin
**npm Package:** `@spineworkspace/projection-engine`

---

## Responsibilities

| Owned                    | Description                                                                  |
| ------------------------ | ---------------------------------------------------------------------------- |
| `compose()`              | Assemble a `SharedWorkbench` from the Adaptive Spine                         |
| `morningContext()`       | Daily standup projection for `/desk`                                         |
| `entity360()`            | Single-entity deep view                                                      |
| `inbox()`                | Prioritized attention items                                                  |
| Entity Assembly          | Read tenant-authorized canonical entities from Neon through Spine            |
| Relationship Resolution  | Build entity relationship graph                                              |
| Knowledge Enrichment     | Attach derived knowledge context (topic summaries, learnings, conversations) |
| Signal Enrichment        | Attach intelligence signals (critical, high, medium, low)                    |
| Capability Resolution    | Determine available/active capabilities per tenant                           |
| Governance Evaluation    | Evaluate policy gates for each capability                                    |
| Readiness Calculation    | Compute department operational readiness                                     |
| Action Derivation        | Derive available actions from capabilities + governance                      |
| Timeline Construction    | Build entity timeline from Spine events                                      |
| Memory Assembly          | Compose memory from learnings + conversations                                |
| Twin Context Composition | Filter workbench for AI reasoning                                            |
| Provenance Tracking      | Record data lineage for every projection                                     |

---

## Prohibited Behaviors

| Prohibited                              | Reason                                             |
| --------------------------------------- | -------------------------------------------------- |
| Writing to the Adaptive Spine           | Only the Loader Runtime writes canonical entities  |
| Constructing SharedWorkbench externally | This package is the SOLE producer                  |
| Importing UI packages                   | Composition layer must be backend-only             |
| Calling external APIs directly          | Read from Spine, not from external systems         |
| Treating projection snapshots as truth  | D1/KV snapshots are bounded, reconstructable views |
| Mutating capability state               | Capabilities are resolved, not mutated             |
| Bypassing governance evaluation         | Every capability must be governance-evaluated      |

---

## Dependencies (Permitted)

```
@spineworkspace/projection-engine
  ├── ./types                    (canonical type contracts)
  ├── ./assemblers/              (entity assembly from Spine)
  ├── ./resolvers/               (relationship, capability, readiness)
  ├── ./enrichers/               (knowledge, signals)
  └── ./evaluators/              (governance)
```

No external npm dependencies. No UI imports. No provider SDK imports.

---

## Consumers

| Consumer          | How                                                                |
| ----------------- | ------------------------------------------------------------------ |
| Gateway (BFF)     | `new ProjectionEngine(env)` → `compose(request)`                   |
| Twin Runtime      | Consumes `SharedWorkbench.twinContext` via BFF                     |
| Capability Fabric | Reads `SharedWorkbench.capabilities` and `SharedWorkbench.actions` |
| Web App           | Receives `SharedWorkbench` as JSON from BFF endpoints              |

---

## Data Flow

```
Adaptive Spine (D1/KV/R2)
        ↓
  EntityAssembler.assemble()
        ↓
  RelationshipResolver.resolve()
        ↓
  KnowledgeEnricher.enrich()    ← Derived knowledge plane
  SignalEnricher.enrich()       ← Intelligence
  CapabilityResolver.resolve()  ← Capability Fabric
  GovernanceEvaluator.evaluate()← Governance
        ↓
  ReadinessCalculator.calculate()
        ↓
  SharedWorkbench (canonical output)
        ↓
  BFF → Web App / Twin / Capability Fabric
```

---

## Type Contracts

The SOLE output type is `SharedWorkbench` (defined in `src/types.ts`).

No consumer may construct a `SharedWorkbench` directly. Only this package produces it.

```ts
SharedWorkbench {
  workspace_id, tenant_id, department, domain, user
  entities, relationships, timeline
  memory, knowledge, signals
  capabilities, governance, actions
  twinContext
  readiness
  provenance
  composed_at, composed_by, projection_version
}
```

---

## Failure Mode

Incomplete Spine data → safe-empty workbench with "Evidence partial" signal.
Never throws on partial data. Always returns a valid `SharedWorkbench` shape.
