# @spineworkspace/hermes-spine-memory

> **Status: SUPERSEDED (2026-08-31) — reconciled against ADR-2026-08-31-02.**
>
> The CouchDB substrate described here was **designed but never wired** (see gap register G-01/G-10).
> The two-scope namespace model (`personal:user:{id}` / `org:{tenant_id}`) below predates the
> canonical **three continuity scopes** (`org` / `personal` / `ai`) defined in
> `docs/canonical/adr/ADR-2026-08-31-02-three-continuity-scopes.md`. Under current doctrine:
> Personal Contextual Memory and AI Continuity Memory are **separate** scopes; organizational
> truth lives only in the Business Context Spine; governed promotion is the only path between
> scopes. This package currently has zero production consumers.

CouchDB memory substrate for SpineWorkspace.

## Responsibilities

- **CouchDB HTTP client** — fetch-based, works in Node.js, Workers, and browser
- **Namespace isolation** — `personal:user:{id}` vs `org:{tenant_id}`
- **Continuity Object CRUD** — 6 Understanding Object schemas
- **Twin context switching** — route memory queries to the correct namespace

## Install

```bash
pnpm add @spineworkspace/hermes-spine-memory
```

## Usage

```typescript
import { CouchDbClient, ContinuityObjectStore, routeTwinMemory } from "@spineworkspace/hermes-spine-memory";

const client = new CouchDbClient({
  url: process.env.COUCHDB_URL!,
  username: "hermes",
  password: process.env.COUCHDB_PASSWORD!,
});

const store = new ContinuityObjectStore(client);

// Create an organizational synthesis
const { id, rev } = await store.create({
  type: "organizational-synthesis",
  domain: "revenue",
  content: { theme: "Q2 churn spike", insights: [...], recommendedActions: [...], stakeholderIds: [...], timeframe: { from: "2026-04-01", to: "2026-06-30" } },
  userId: "usr_abc",
  scope: "org",
  tenantId: "tenant_xyz",
});

// Route Twin memory context
const { namespace } = routeTwinMemory({
  requestedScope: "personal",
  userId: "usr_abc",
  tenantId: "tenant_xyz",
});

const memories = await store.recent(namespace.scope, namespace.subjectId, { limit: 10 });
```

## File Structure

```
src/
  index.ts              — main exports
  types.ts              — TypeScript types & schemas
  client.ts             — CouchDbClient (fetch-based HTTP wrapper)
  namespaces.ts         — namespace resolution & Twin routing logic
  continuity-objects.ts — ContinuityObjectStore CRUD
```

## CouchDB Setup

See [COUCHDB_SETUP.md](./COUCHDB_SETUP.md) for CORS, auth, and compaction configuration.

## Twin Memory Routing

See [TWIN_MEMORY_ROUTING.md](./TWIN_MEMORY_ROUTING.md) for integration with `services/think`.
