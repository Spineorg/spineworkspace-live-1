# ADR-2026-12-14-01: Decisions recovered from the Kimi conversation

**Status:** Six accepted, two proposed (see each section).
**Date:** 2026-12-14
**Source:** the Kimi conversation *Self-Organizing Workspace Design*, 12 Aug – 14 Dec 2026, reconciled in [the Kimi session ledger](../../evidence/2026-12-14/kimi-session-ledger.md).
**Related:** [ADR-2026-12-12-01](ADR-2026-12-12-01-unified-application-consolidation.md), [ADR-2026-12-13-02](ADR-2026-12-13-02-continuity-bridge-runtime-flow.md).

## Context

The decision register was created on 12 Dec 2026 from the decisions taken in the preceding Kimi sessions. The session ledger traced every stage of that conversation and found eight further decisions that never reached the register. Some were directed by the founder; others were recommendations made by the Kimi agent.

Authority is kept as it was given:

- **Founder-directed** decisions are recorded as **accepted**.
- **Agent-recommended** decisions are recorded as **proposed**. Only the founder can make them binding.

Times below are IST, from the conversation.

## Decisions

### 1. The Platform is headless-first. Accepted.

**Source.** Founder, 11 Dec 01:21–01:22 and 03:50:

- customers want their existing applications integrated and meaningful KPIs, rendered in Workbench or in their own frontends
- "Headless Platform"

**Decision**

- **The Platform's contracts are the product.** Workbench, customer-built frontends, AI hosts, agents, APIs, SDKs, MCP and events are all consumers.
- **No consumer needs Workbench, and none owns a second backend or memory.**
- **Every KPI is served as a contract:**
  - definition
  - source evidence
  - time window
  - scope
  - freshness
  - verification state
  - next action
- **Positioning:** Integrate once. Compute centrally. Render anywhere.

### 2. Mappings anchor to category contracts, not connectors. Accepted.

**Source.** Founder, 11 Dec 10:42: use MuleSoft-style resource types and traits, so mapping is by category and not by connector.

**Decision.** Business data maps to five layers:

| Layer | Contents |
|---|---|
| L0 | Traits and mandatory policies |
| L1 | Category and resource contracts |
| L2 | Provider bindings |
| L3 | Tenant overrides |
| L4 | KPI, goal, signal and workflow definitions |

**How it applies**

- **Switching providers** changes only the L2 provider bindings. Category-to-Fabric mappings and KPI semantics do not change.
- **This refines `ai-extraction-and-mapping`.** AI performs the mapping, and category contracts define what it maps into.
- **Customized services.** Their mappings are versioned extensions, never a second schema registry.

### 3. Bindings are compiled per runtime profile and evaluated at run time. Accepted.

**Source.** Founder, 10 Dec 22:02: compile-time and runtime bindings for the Development, Customer Zero and External profiles.

**Decision**

- **Compile time.** Projections are revision-pinned discovery artefacts, with checksums and drift detection. They never grant installation or execution.
- **Run time.** Eligibility is evaluated per request by one shared evaluator, from:
  - the verified profile
  - tenant
  - workspace
  - subject
  - evidence
  - binding
  - approval
- **Profiles share the contract but not each other's authority.**
  - Customer Zero requires tenant-isolation evidence.
  - External additionally requires independent readback.

### 4. Platform design system. Accepted.

**Source.** Founder, 10 Dec 22:25: match Salesforce's colours, and use CDN logos for all connectors.

**Decision**

- **Colour.** Salesforce Cloud Blue and deep navy are semantic tokens for primary actions and the shell. Status colours stay restrained and semantic.
- **Brand logos.** One brand resolver serves every connector, host and listing, from verified CDN sources, with a neutral fallback instead of broken or misleading logos.
- **Typography and access** (added 11 Dec): IBM Plex type, OKLCH tokens, keyboard-operable tables and tabs, and consistent focus rings.

### 5. Billing is Razorpay-first behind a provider-neutral boundary. Accepted.

**Source.** The founder's 2027 business plan, applied 11 Dec 04:48 ("Razorpay first, provider-neutral").

**Decision**

- Razorpay is the default provider. Stripe remains optional.
- Checkout, collection, entitlement and reconciliation are distinct states.
- **No public prices are published until the pricing canon (D-07) is approved.**

### 6. Agents propose; humans approve. Accepted.

**Source.** This makes explicit what `governed-execution-chain` already requires ("human approval"). It was applied to the agent registry on 11 Dec 03:36.

**Decision**

- **No agent's tool scope includes `approve_action`.** An agent never approves its own plan.
- **An agent's autonomy never exceeds its declared maximum.**
- **Proposal hashes bind:**
  - tenant
  - workspace
  - agent
  - tools
  - operation
  - context revision
  - model route

### 7. Definition of done for a module. Proposed.

**Source.** Kimi recommendation, 11 Dec 19:29, in answer to the founder's request to "think the right flow before the full codebase". Not yet ratified by the founder.

**Proposal.** A module is complete only when it has:

1. a versioned contract
2. an authenticated service
3. required persistence and migrations
4. a real UI or API consumer
5. tenant-isolation and failure-path tests
6. SDK or MCP exposure where applicable
7. evidence and observability
8. a documented production gate

A generic placeholder page is not an implementation. Planned modules may be listed but are not presented as functional.

### 8. A shared Docker runtime is not a shared agent sandbox. Proposed.

**Source.** Kimi recommendation, 12 Dec 23:27, answering "docker will be connected sandbox for all agents right". Not yet ratified by the founder.

**Proposal**

- **Platform services share one Docker network,** but agents get no Docker socket, container shells, database passwords or provider tokens.
- **External hosts never join the Docker network.** They reach the platform through MCP and host-observation boundaries.
- **Untrusted code-execution jobs** run in ephemeral, network-isolated, non-root containers with resource limits and explicitly approved inputs and outputs.

## Considered and not added

- **"Prove one governed live loop before expanding."** The conversation repeated this on 11 Dec 01:16 and 19:29 and on 12 Dec 23:04. It is already binding through `docs/planning/BUILD_SEQUENCE.md`: every phase is gated on proof, and Customer Zero completes the full loop before external production. A register entry would duplicate it.

## Consequences

- The register gains eight entries.
- The register test and the Architecture Decisions screen now distinguish accepted from proposed decisions. The screen previously counted every entry as accepted.
- To accept decision 7 or 8, the founder changes its `status` to `accepted`, and this record is amended to name the date.
