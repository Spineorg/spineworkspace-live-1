---
name: spine-workspace
description: Build and verify the current SpineWorkspace-Live monorepo, including the headless Platform, living memory, role-aware Workbench, authenticated MCP runtime, governed agents, host ingestion, and marketplace onboarding. Use for repository-grounded architecture changes, connector lifecycle work, Replit setup, schema migrations, agent bindings, or evidence-governed execution.
---

# Spine Workspace project skill

## Repository boundaries

- Keep `apps/marketing`, `apps/platform`, and `packages/workbench-ui` independent. Platform owns identity, integrations, memory, projections, and governed execution; Workbench is an optional consumer.
- Preserve the eight-service boundary: Gateway, One Auth, Marketplace, MCP Pool, Spine Fabric, Execution, MCP Connector, and Payment Gateway.
- Keep the Platform headless-first. APIs, SDKs, MCP, AI hosts, customer frontends, and Workbench consume the same canonical services rather than creating duplicate memory or execution backends.
- Treat Spine as living memory: organization profile plus append-only connector events. Never overwrite historical events to simulate growth.
- Treat Spine Fabric as the complete multimodal infrastructure layer: SQL and JSONB, documents, files, images, media, object-storage manifests, metadata and provenance, relationships, revision history, indexes and projections, and their associated authorized-access and evidence services. SQL is one persistence plane, not the Fabric boundary. Keep live artifact evidence separate from manifest-only fixtures.
- Keep Four Hard Walls: no cross-workspace memory, no AI output directly into canonical truth, private/shared memory separated unless deliberately promoted, and no consequential action without explicit human approval.
- Keep declared, observed, executed, read back, and reconciled states distinct. Development fixtures are not production evidence.

## Current runtime flows

1. Onboard through Organization → Business → Connect → Activate. Freeze tenant/workspace scope, business model, role, objectives, applications, and runtime profile before provisioning.
2. Publish marketplace manifests through `marketplace.connection.publish`; approve, read back the registry, then activate a listing through `connector.binding.activate`. Grant Workbench access only for the exact tenant, workspace, and listing with an active installation.
3. Reuse tenant-owned authorized bindings for provider operations. Do not create per-user duplicate connections when organization custody already covers the requested capability.
4. Ingest through host-authorized read → validated normalization with lineage → duplicate suppression → Fabric memory append → Workbench projection refresh.
5. Keep Twin interactions within Store in Spine, Ask your Twin, Assign your Twin, and Approve Twin's Action. Agents may read or propose; they never approve their own plans.
6. Bind agent tools only from `services/mcp-connector/contracts/public-tools.json`. `approve_action` is human-only, and internal Continuity Bridge tools never cross the public MCP boundary.

## Required workflow

1. Inspect `git status` and preserve unrelated uncommitted work.
2. Read `replit.md` for environment setup and secret names; inspect the actual service or contract before changing its agent or skill binding.
3. Run focused checks first, then `pnpm build` and `pnpm test` before repository changes are published.
4. Verify `GET /api/organization-memory/projection` before changing organization memory.
5. Add connectors only through the governed proposal path. The `connector.proposed` state has `dispatched: false` and `readback: not_observed` until separate evidence exists. After the governed projection refreshes, Workbench displays the new connector without treating the proposal as authorization.
6. For marketplace changes, verify publication approval, registry readback, listing-specific activation, binding authorization, and workspace access independently.
7. Generate PostgreSQL migrations with `pnpm --filter @spineworkspace/database generate:replit`; apply them only with an approved environment-specific plan and `DATABASE_URL`.
8. Seed development data only with the documented development seed command. Never copy development sample data into production.
9. Use the shared Mapping Studio package for category/resource mapping: L0 mandatory traits, L1 category contracts, L2 provider bindings, L3 tenant overrides, and L4 KPI/goal definitions. Do not rebuild business mappings or KPI formulas for individual connectors. Provider differences belong only in authorized Marketplace bindings. Populate object and field IDs from `universalBaseSchema` and declared provider bindings; mark unknown provider fields `metadata_required` rather than inventing them. Jira, Bitbucket, Pipelines, Confluence, and Product Discovery metadata remains declared-only until readback. Rovo and Jira Coding Agent remain unbound until entitlement and invocation capabilities are verified. Cursor Origin and Cursor Cloud Agents also remain unbound until account and integration evidence exists; keep `agentCanUpdateSnapshot=false` and do not embed production credentials in `.cursor` configuration. For Kimi Code, start the explicit `cursor-dev` Docker environment only after verifying the pinned executor, and never make remote execution the default or a release decision. Prefer `.cursor/cloud-build.sh` with the named Buildx Cloud builder for image construction; do not run heavy Docker builds on the Mac, push registries by default, or confuse a completed image build with an active remote environment. Multi-platform registry publication uses only the manual `buildx-cloud` pipeline with deployment variables and stdin authentication. `https://gateway.docker.com/callback` is allowlisted for `spineworkspace.atlassian.net`, but an allowlist entry never proves OAuth completion, token exchange, or provider readback. Deterministic previews are not AI calls, and all agent-facing registry data must remain versioned JSON compatible with the existing public MCP contract.

## Verification contract

- Check organization, tenant/workspace IDs, business objectives, authorized role domains, connector states, recent events, and memory revision in Workbench.
- Verify MySQL and PostgreSQL migrations remain non-destructive and idempotent.
- Verify Replit deployment has exactly one external port and `replitManagedMigrations=false`.
- Verify agent registry tools against the ratified 29-tool MCP contract and reject autonomy or tool-scope escalation.
- Never print or commit secrets, `.env` files, database URLs, OAuth grants, or tenant credentials.
