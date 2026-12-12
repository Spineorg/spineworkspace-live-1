# Connectors — Architecture Boundary

## Canonical Identity

**Runtime Layer:** Loader Runtime (External Connectivity)
**Position:** External Systems → **Connectors** → Loader Runtime → Adaptive Spine
**npm Package:** `@spineworkspace/connectors`

---

## Responsibilities

| Owned               | Description                                                     |
| ------------------- | --------------------------------------------------------------- |
| Connector Catalog   | Registry of all 65+ connectors with metadata                    |
| Provider Connectors | Individual provider implementations (Salesforce, HubSpot, etc.) |
| Accelerator Catalog | SaaS intelligence accelerators (CSM 360, Exec Cockpit, etc.)    |
| MCP Server Registry | Model Context Protocol server definitions                       |
| MCP Tool Registry   | MCP tool definitions for AI agents                              |
| Schema Definitions  | Per-connector entity schemas, field mappings                    |
| Auth Strategies     | OAuth, API key, basic auth per connector                        |
| Data Normalization  | Transform provider payloads to canonical Spine entities         |
| Sync Modes          | Full sync, incremental, webhook-driven                          |
| Connector Status    | Track connection health and sync state                          |

---

## Prohibited Behaviors

| Prohibited                                      | Reason                                             |
| ----------------------------------------------- | -------------------------------------------------- |
| Writing to the Adaptive Spine directly          | Only the Pipeline/Loader writes canonical entities |
| Serving UI                                      | Pure data layer, no React/web imports              |
| Holding canonical state                         | Connectors are configuration, not runtime state    |
| Importing Node builtins (crypto, fs, path)      | Browser-safe for web bundle consumption            |
| Making HTTP calls to external APIs from browser | All external calls go through CF service bindings  |

---

## Dependencies (Permitted)

```
@spineworkspace/connectors
  ├── @spineworkspace/connector-contracts  (BaseConnector, types)
  ├── @spineworkspace/connector-utils      (normalizers, crypto)
  └── @neondatabase/serverless            (Postgres connector only)
```

No UI imports. No gateway imports. No direct D1/KV/R2 imports.

---

## Consumers

| Consumer          | How                                                         |
| ----------------- | ----------------------------------------------------------- |
| Gateway (BFF)     | `getSerializableCatalog()` for `/api/v1/connectors/catalog` |
| Connector Service | `IntelligentManager` for provider lifecycle                 |
| Pipeline Service  | Schema-driven entity normalization                          |
| Web App           | Catalog display via browser-safe adapter                    |

---

## Catalog Structure

Each connector entry contains:

- `id`, `name`, `category`, `domain`
- `authType` (oauth, api_key, basic)
- `syncMode` (full, incremental, webhook)
- `webhookSupport` (boolean)
- `entityTypes` (what Spine entities it produces)
- `departments` (which departments it serves)
- `mcpTools` (available MCP tool IDs)
- `accelerators` (linked accelerator IDs)

---

## Browser Safety

The `catalog.ts` and `registry.ts` files are safe for web bundle import.
They export plain objects with no class references, no Node builtins, no crypto.

Use the scoped exports:

```ts
import { getSerializableCatalog } from "@spineworkspace/connectors/catalog";
import { ACCELERATOR_CATALOG } from "@spineworkspace/connectors/registry";
```

Never import from the package root in browser code.
