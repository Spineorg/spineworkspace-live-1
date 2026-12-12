import { describe, expect, it } from "vitest";
import { AGENT_REGISTRY_VERSION, parseAgentRegistry } from "./agent-registry";

const base = {
  version: AGENT_REGISTRY_VERSION,
  observedAt: "2026-12-08T12:00:00.000Z",
  agents: [
    { id: "orchestrator", name: "Agent Orchestrator", type: "system", description: "Routes tasks to specialists.", inputs: ["objective", "context"] },
    { id: "research", name: "Research Agent", type: "general", description: "Gathers context.", inputs: ["objective"] },
  ],
};

describe("agent registry contract", () => {
  it("accepts the runtime's registered agent definitions", () => {
    const evidence = parseAgentRegistry(base);
    expect(evidence?.agents.map((agent) => agent.id)).toEqual(["orchestrator", "research"]);
    expect(evidence?.agents[0]?.inputs).toEqual(["objective", "context"]);
  });
  it("refuses malformed or duplicate entries instead of synthesizing a registry", () => {
    expect(parseAgentRegistry({ ...base, agents: [] })).toBeNull();
    expect(parseAgentRegistry({ ...base, agents: [...base.agents, base.agents[0]] })).toBeNull();
    expect(parseAgentRegistry({ ...base, agents: [{ ...base.agents[0], id: "bad id" }] })).toBeNull();
    expect(parseAgentRegistry({ ...base, agents: [{ ...base.agents[0], inputs: [""] }] })).toBeNull();
    expect(parseAgentRegistry({ ...base, observedAt: "yesterday" })).toBeNull();
    expect(parseAgentRegistry({ ...base, version: "agent-registry.v0" })).toBeNull();
    expect(parseAgentRegistry(null)).toBeNull();
  });
});
