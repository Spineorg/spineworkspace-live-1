# ADR-2026-12-13-04: Twin coordinates domain and specialized agents

**Status:** Accepted.
**Date:** 2026-12-13
**Numbering:** The source branch and dated reports refer to this decision as ADR-2026-12-13-03. It was renumbered on integration because ADR-2026-12-13-03 already identifies the portable Workbench decision.
**Related:** [ADR-2026-12-13-02](ADR-2026-12-13-02-continuity-bridge-runtime-flow.md), `model-delegation-and-agent-runtime` in the decision register.

## Context

Twin is often described as if it were the only agent. It is the person's coordinator, not the whole intelligence layer. The repository already registers twelve agents in three families: one coordinator, five domain agents, and six platform or specialized agents. The build sequence and the Agentic Home surface need to reflect that composition explicitly, or the runtime will be built around a single assistant and lose the domain depth.

## Decision

1. **Twin is the coordinator.** Each person has a Twin that resolves their role, workspace, permitted domains and current Work. Twin decomposes an objective, selects eligible domain or specialized agents, and keeps the Work ID and checkpoint.

2. **Domain agents carry business depth.** A domain agent is scoped to one business domain and its canonical entities, KPIs, playbooks and evidence rules. The registered domain agents are Renewal Agent, ChurnShield, SuccessPilot, DealDesk and TemplateForge. A domain agent reads and proposes inside its domain; it does not inherit another domain's scope.

3. **Specialized agents perform bounded functions.** Platform agents own a function rather than a business domain: Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ and Marketplace Onboarding. They are invoked for a defined operation and return evidence or a proposal.

4. **One registry is the source of truth.** `packages/agents/src/registry.ts` defines each agent's identity, family, autonomy, maximum autonomy, allowed public tools, routes, governed operations, skills and model preference. An agent may not use a tool outside its definition. The registry must match the ratified 29-tool public contract.

5. **Autonomy is an explicit ladder.** `read` → `propose` → `governed-act`. An agent may never exceed its registered maximum. No agent approves its own proposal; a governed act still requires an authorized human, an exact plan and independent readback.

6. **Agent output is not canonical truth.** A run produces a proposal, explanation, evidence reference or prepared action. Only validated outcomes change accepted business state.

7. **Agentic Home is the surface.** Twin, domain agents, specialized agents, runs, models, skills, workflows, memory and evaluations are visible in Agentic Home. It consumes the registry and runtime; it does not define a second agent model.

## Consequences

- A new domain agent is a registry entry plus a scoped skill set, not a new service.
- Delegation is explicit: Twin selects an eligible agent for the person and the objective; the run records the agent version and scope.
- Cross-domain work is coordinated by Twin, not by widening a domain agent's permissions.
- Agent evaluations and traces attach to the same Work and run identifiers used by continuity.

## Evidence

- `packages/agents/src/registry.ts` — twelve agents: Twin (coordinator), Renewal Agent, ChurnShield, SuccessPilot, DealDesk, TemplateForge (domain), Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ, Marketplace Onboarding (specialized).
- `services/intelligence` — intelligence workflows.
- `apps/platform` — Agentic Home and Twin surfaces.
- `services/mcp-connector` — the 29-tool public contract the registry validates.

## Pending evidence

- Registry-to-runtime parity: the deployed runtime loads the same agent definitions and rejects unregistered use.
- A Twin run delegates to one domain and one specialized agent, with the run scoped and retrievable.
- A domain agent's KPI and evidence scope is proven to exclude another domain and another tenant.
- An agent's governed act is blocked without human approval, even at maximum autonomy.
