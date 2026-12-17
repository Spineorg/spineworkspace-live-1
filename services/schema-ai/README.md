# Schema AI

Schema AI keeps each workspace's validated, versioned schema: the entity types, domains and capabilities a workspace
has adopted. It also has AI-assisted schema generation and normalization endpoints.

## The onboarding schema route

```
Browser / Console ──▶ Gateway  /api/v1/onboarding/schema   (signed-in member; tenant from the session)
                        │  SCHEMA_AI service binding, header x-iw-internal-token
                        ▼
                     Schema AI  /schema/versions/current  (GET)
                                /schema/versions/apply    (POST)
                        │
                        ▼
                     D1 SCHEMA_DB  table schema_versions (migration 0004)
```

- The Gateway resolves the tenant and its primary workspace. The request body never chooses either.
- Schema AI accepts `/schema/versions/*` only with the shared `SCHEMA_AI_INTERNAL_TOKEN`. A wrong or missing token
  gets 403.
- **Apply** validates the schema and returns 422 with the issues if it is invalid. A valid schema is stored as the
  next version.
  - Applying the same schema again returns the existing version with `idempotent: true`.
  - Entity types are snake_case, matching `^[a-z][a-z0-9_]{0,63}$` (for example `work_item`). Hyphens are rejected.
  - Domains and capabilities are kebab-case, matching `^[a-z][a-z0-9-]{0,63}$` (for example `customer-success`).
    Underscores and dots are rejected.
- Each version's id is derived from the tenant, workspace and content, so two workspaces adopting identical content
  each get their own version 1.
- **Current** returns the latest validated version, or 404 `schema_not_applied`.
- **Bootstrap** returns the current version when a member joins an existing workspace; it provisions Base v1 only if the scope has no version.
- **Propagate** stores connector namespace ownership, mapping metadata and provenance in the existing version snapshot. A replay that leaves the mapping unchanged keeps the current version. Concurrent updates retry against the winning version so one connector does not erase another's extension. Older rows remain readable; they do not acquire inferred namespace owners.
- **Without the binding or the token**, the Gateway answers 503 `schema_service_unavailable` (retryable).

## Bindings and secrets

| | Local dev (top level) | Test (`[env.test]`) | Prod (`[env.prod]`) |
| --- | --- | --- | --- |
| Schema AI Worker | `spineworkspace-schema-ai`, run by the dev mesh on :8812 | `spineworkspace-schema-ai-test` | `spineworkspace-schema-ai` |
| Gateway `SCHEMA_AI` binding | Bound | Bound | Commented until the Worker is deployed |
| `SCHEMA_DB` D1 | Local state | `to-be-created-schema-ai-test` (placeholder) | `spineworkspace-schema-ai` (`d41b4853-…`) |
| `SCHEMA_AI_INTERNAL_TOKEN` | Local-only value from the dev mesh | Secret on both Workers | Secret on both Workers |

The code uses only `SCHEMA_DB`, `AI` and `SCHEMA_AI_INTERNAL_TOKEN`. The `SCHEMA_CACHE` KV namespace and the dev and
test `SCHEMA_INDEX` Vectorize bindings are declared but not read. The Vectorize IDs are placeholders.

## Local

```bash
scripts/bootstrap/local-dev-mesh.sh migrate        # includes migrations 0003 and 0004 for SCHEMA_DB
scripts/bootstrap/local-dev-mesh.sh up gateway tenants schema-ai
```

The mesh writes a local-only `SCHEMA_AI_INTERNAL_TOKEN` into each service's `.dev.vars`. Locally, product sessions
still resolve through the dev Neon Auth project, as in every environment. The end-to-end proof in
`docs/evidence/2026-11-27/schema-ai-route-local-proof.md` used the internal login token instead. It shows how.

## Production go-live

Each step needs the owner. This repository performs none of them.

1. **Migrations.** Confirm that the D1 database `spineworkspace-schema-ai` (`d41b4853-85bc-48b0-b191-b41ea42c500e`)
   exists. Apply `migrations/0003_ai_entity_projection.sql` and `migrations/0004_schema_versions.sql` to it.
2. **Secret.** Generate one value and set it as `SCHEMA_AI_INTERNAL_TOKEN` on both Workers: `spineworkspace-schema-ai`
   and `spineworkspace-gateway`.
3. **Schema AI.** Deploy `spineworkspace-schema-ai` (`--env prod`).
4. **Gateway.** Uncomment the `SCHEMA_AI` block under `[env.prod]` in `services/gateway/wrangler.toml` and release the
   Gateway.
5. **Check.** Run `node scripts/smoke/verify-gateway-bindings.mjs`. Prod then covers every binding the Gateway fetches.

**Test needs more first.** It needs a real D1 database for `spineworkspace-schema-ai-test`, and the test Gateway
itself, which is not deployed today.

## Tests

```bash
pnpm --filter @spineworkspace/spine-schema build
pnpm --filter @spineworkspace/schema-ai exec tsc --noEmit
pnpm --filter @spineworkspace/schema-ai test
```
