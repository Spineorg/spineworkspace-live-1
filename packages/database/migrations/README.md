# Database migrations

**Decision:** [ADR-2026-12-13-01](../../docs/canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) and `data-plane-split` in the architecture decision register.

## Canonical target

Neon PostgreSQL is the fortress database. New schema work targets PostgreSQL.

- Postgres migration files live beside their legacy sibling as `NNNN_name_pg.sql`.
- The Drizzle-managed Postgres set lives in `replit/` and is applied by `packages/database/src/replit-migrate.ts`.
- Cloudflare D1 owns operational state; it is not a schema authority for business records.

## Frozen legacy

The following MySQL files are frozen historical references. Do not edit them and do not add new MySQL-only migrations:

`0001_initial.sql`, `0002_seed.sql`, `0003_living_memory.sql`, `0004_governed_execution.sql`, `0005_marketplace_onboarding.sql`, `0006_billing.sql`, `0007_fabric.sql`, `0008_governed_execution_receipts.sql`, `0009_knowledge.sql`

`tests/migrations.test.mjs` fails if a new non-Postgres migration appears or a frozen file is removed.

## Removing the frozen set

The MySQL files may be removed only after:

1. A Postgres baseline covers every table used by the runtime.
2. Migration validation runs against a real Neon database at an exact commit.
3. The evidence is recorded in the decision register's `pendingEvidence` for `data-plane-split`.
