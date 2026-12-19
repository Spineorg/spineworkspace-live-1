# Architecture Decision Center

This repository keeps one version-controlled decision center so that every coding host — Claude, Kimi, Codex, or any other environment — starts from the same authority instead of model-specific conversation memory.

## Read order

1. `config/architecture/decision-register.json` — accepted, superseded and proposed decisions with implementation status and pending evidence.
2. `docs/canonical/adr/` — the full decision records.
3. `docs/PROJECT_KNOWLEDGE.md` — repository knowledge and its dated amendments.
4. [ADR-2026-12-15-01](ADR-2026-12-15-01-marketing-first-three-app-journey.md) — Marketing-first entry to Platform and Workspace.

The Platform UI exposes the same register at **Develop & Consume → Architecture Decisions**.

## Rules

- An **accepted** decision is binding. Do not implement against a superseded decision.
- A **superseded** decision stays in the register with a `supersededBy` pointer; it is history, not guidance.
- `implementationStatus` describes the repository, not a deployment: `declared`, `in_progress`, `verified`, `blocked`.
- Every `in_progress` decision must list `pendingEvidence`. Removing an item requires evidence, not assertion.
- Changing an accepted decision requires a new ADR in `docs/canonical/adr/`, a register entry, and a `supersededBy` link from the old decision.
- Declared, observed, executed, read back and reconciled remain distinct states. A green build is not a provider proof.

## Current accepted direction (2026-12-15)

- Cloudflare first for Platform and services.
- GitHub `Spineorg/spineworkspace-live-1` is the only release authority.
- Three customer product apps: Marketing, Platform, Workspace. Docs remains a separate supporting documentation site; see [ADR-2026-12-15-01](ADR-2026-12-15-01-marketing-first-three-app-journey.md).
- Neon PostgreSQL is the fortress database; Cloudflare owns operational state.
- Clerk is the One Auth issuer.
- Founder Ops is the first journey.
- The Continuity Bridge is the internal Connect & Sync runtime; the MCP endpoints are edges.
- [KPI mapping is admin-only](ADR-2026-12-17-01-admin-only-kpi-mapping.md); evaluation remains deterministic.
- Twin coordinates domain and specialized agents through one registry; no agent approves its own proposal.

## Decisions recorded on 2026-12-18

- [One canonical Customer Zero identity](ADR-2026-12-13-05-customer-zero-canonical-identity.md) — recovered proposal with [identity inventory](../../evidence/2026-12-13/customer-zero-identity-inventory.md); no identity or data migration authorized.
- [Decisions recovered from the Kimi conversation](ADR-2026-12-14-01-decisions-recovered-from-kimi-conversation.md) — six accepted, two proposed; reconciled in the [Kimi session ledger](../../evidence/2026-12-14/kimi-session-ledger.md).
- [Spine Fabric, One Auth and agent runtime](ADR-2026-12-18-01-spine-fabric-storage-identity-agent-runtime.md) — proposed.
- [One home per record](ADR-2026-12-18-02-one-home-per-record.md) — accepted.
- [Access through APIs, MCP, the registry, the host and Spine](ADR-2026-12-18-03-access-through-api-mcp-registry-and-host.md) — accepted.
- [Traceable local Worker redeploys under live names](ADR-2026-12-18-04-traceable-in-place-worker-deploys.md) — accepted.
- [Integration Fabric and the first proof, P-SPI-1](ADR-2026-12-19-01-integration-fabric.md) — proposed.
