---
name: spine-workspace
description: Build and verify the Spine Platform living-memory runtime and role-aware Workbench. Use for organization onboarding, connector lifecycle changes, Replit setup, schema migrations, memory projections, or evidence-governed execution.
---

# Spine Workspace project skill

## Architecture boundaries

- Keep Marketing, Platform, and Workbench as independent applications. Platform owns identity, integrations, memory, projections, and governed execution.
- Treat Spine as living memory: organization profile plus append-only connector events. Never overwrite historical memory events to simulate growth.
- Keep Four Hard Walls: no cross-workspace memory, no AI output directly into canonical truth, private/shared memory separated unless deliberately promoted, and no consequential action without explicit human approval.
- Keep declared, observed, executed, and reconciled evidence distinct. A connector proposal is not authorization or execution.

## Required workflow

1. Read `replit.md` for environment setup and secret names.
2. Run `pnpm build` and `pnpm test` before repository changes are published.
3. Verify `GET /api/organization-memory/projection` before changing organization memory.
4. Add connectors only through `POST /api/organization-memory/connectors`, which creates `connector.proposed` with `dispatched: false` and `readback: not_observed`.
5. Confirm the projection revision increments and Workbench displays the new connector with its actual state.
6. Use `pnpm --filter @spineworkspace/database generate:replit` to generate PostgreSQL migrations, then run `pnpm --filter @spineworkspace/database migrate:replit` only with an approved `DATABASE_URL` and migration plan.
7. Seed development data with `pnpm --filter @spineworkspace/database seed:replit`. Never copy development sample data into production.

## Verification contract

- Check organization name, tenant/workspace IDs, business objectives, authorized role domains, connector states, recent events, and the memory revision in Workbench.
- Verify MySQL and PostgreSQL migration files remain non-destructive and idempotent.
- Verify Replit deployment has exactly one external port and `replitManagedMigrations=false`.
- Never print or commit secrets, `.env` files, database URLs, OAuth grants, or tenant credentials.
