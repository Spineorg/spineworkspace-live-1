# Neon PostgreSQL — fortress database

**Decision:** [ADR-2026-12-13-01](../../docs/canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) and the `data-plane-split` entry in `config/architecture/decision-register.json`.

Neon PostgreSQL is the fortress database and the canonical business truth for durable records, evidence, receipts, and organization memory. Cloudflare D1, Durable Objects, KV, R2, and Queues own operational state and never become a second business authority.

## Connection contract

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Runtime connection. Use the Neon **pooled** host (`-pooler`) for serverless/Workers callers. |
| `PROD_DATABASE_URL` | Production runtime connection when a profile needs an explicit value. |
| `DEV_DATABASE_URL` | Development/preview connection. Never point this at production. |
| `SPINE_FABRIC_DATABASE_URL` | Fabric SQL connection when it is split from the Platform database. |
| `SPINE_FABRIC_DATABASE_ENGINE` | `postgres` for new work; `mysql` is legacy. |

Rules:

- Connection strings stay in the secret store (Infisical, Replit Secrets, or the target's secret manager). They never enter chat, source, URLs, or committed `.env` files.
- Migrations use a direct (non-pooled) connection where the migration runner needs session state.
- A preview or fixture tenant is not production evidence; keep the profiles separate.

## Migrations

- New schema work targets PostgreSQL. Add `NNNN_name_pg.sql` beside the legacy sibling, or a file under `packages/database/migrations/replit/` for the Drizzle-managed set.
- The MySQL files `0001`–`0009` are frozen historical references; `tests/migrations.test.mjs` enforces that.
- The MySQL set may be removed only after a Postgres baseline covers every runtime table, a real Neon run passes at an exact commit, and the evidence is recorded in the `data-plane-split` decision's `pendingEvidence`.

## Activation gate

A database is not "live" because a URL is configured. Record: exact commit, migration set, Neon project/branch, pooled vs direct host, tenant-isolation test, readback of written rows, and rollback path. Until then the state is `configured`, not observed.
