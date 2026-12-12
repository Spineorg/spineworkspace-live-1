import { describe, expect, it } from "vitest";
import { parseAgentRegistry } from "@spineworkspace/contracts";
import { AGENT_GARDEN_REGISTRY } from "../agents/registry";
import { handleAgentRegistry } from "./agent-registry";

const get = (headers: Record<string, string> = {}) =>
  new Request("https://intelligence/internal/agents/registry", { headers });
const env = { SERVICE_SECRET: "fixture-secret" };

describe("internal agent registry read", () => {
  it("returns the runtime's registered definitions to a service-secret caller", async () => {
    const response = handleAgentRegistry(get({ "x-service-secret": "fixture-secret" }), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json();
    const evidence = parseAgentRegistry(body);
    expect(evidence).not.toBeNull();
    expect(evidence?.agents).toHaveLength(AGENT_GARDEN_REGISTRY.length);
    expect(evidence?.agents.map((agent) => agent.id)).toContain("orchestrator");
  });
  it("refuses callers without the service secret, other methods and unconfigured secrets", () => {
    expect(handleAgentRegistry(get(), env).status).toBe(403);
    expect(handleAgentRegistry(get({ "x-service-secret": "wrong" }), env).status).toBe(403);
    expect(handleAgentRegistry(new Request("https://intelligence/internal/agents/registry", { method: "POST", headers: { "x-service-secret": "fixture-secret" } }), env).status).toBe(405);
    expect(handleAgentRegistry(get({ "x-service-secret": "fixture-secret" }), {}).status).toBe(403);
  });
});
