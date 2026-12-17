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
- Twin coordinates domain and specialized agents through one registry; no agent approves its own proposal.

## Added 2026-12-14 (ADR-2026-12-14-01)

Recovered from the Kimi conversation; see `docs/evidence/2026-12-14/kimi-session-ledger.md`.

- **Accepted**
  - The Platform is headless-first; its contracts are the product, and every KPI is served as a contract.
  - Mappings anchor to category contracts (L0–L4), not to connectors.
  - Bindings are compiled per runtime profile and evaluated per request at run time.
  - Platform design system: Salesforce-aligned tokens and one brand-logo resolver.
  - Billing is Razorpay-first behind a provider-neutral boundary; no public prices before the pricing canon.
  - Agents propose; humans approve.
- **Proposed, awaiting the founder:** the definition of done for a module; a shared Docker runtime is not a shared agent sandbox.

## Open proposals

- [ADR-2026-12-13-04](ADR-2026-12-13-04-customer-zero-canonical-identity.md) — one Customer Zero identity (`iw-customer-zero` / `ws-iw-customer-zero`). Awaiting the founder's decision.
- [ADR-2026-12-13-06](ADR-2026-12-13-06-customer-success-domain-boundary.md) — one Customer Success domain (`account-success`, with `cs` as an alias). Awaiting the founder's decision.
