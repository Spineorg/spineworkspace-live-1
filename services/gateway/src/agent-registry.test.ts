import { describe, expect, it, vi } from "vitest";
import { handleAgentRegistryGateway } from "./agent-registry";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const evidence = {
  version: "agent-registry.v1",
  observedAt: "2026-12-08T12:00:00.000Z",
  agents: [{ id: "orchestrator", name: "Agent Orchestrator", type: "system", description: "Routes tasks.", inputs: ["objective"] }],
};
const request = (headers: Record<string, string> = {}) =>
  new Request("https://gateway/api/v1/agent-registry", { headers: { "x-expected-workspace-id": scope.workspaceId, ...headers } });
describe("Agent Registry Gateway", () => {
  it("reads the runtime registry with the service secret and keeps definitions as published", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(evidence));
    const result = await handleAgentRegistryGateway(request(), scope, { intelligence: { fetch }, serviceSecret: "fixture" });
    expect(result.status).toBe(200);
    const body = (await result.json()) as { agents?: { id: string }[] };
    expect(body.agents?.map((agent) => agent.id)).toEqual(["orchestrator"]);
    expect(fetch.mock.calls[0][0].headers.get("x-service-secret")).toBe("fixture");
  });
  it("refuses unverified sessions, denied roles, changed workspaces and unknown queries before reading", async () => {
    const fetch = vi.fn(); const deps = { intelligence: { fetch }, serviceSecret: "fixture" };
    expect((await handleAgentRegistryGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleAgentRegistryGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleAgentRegistryGateway(request({ "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409);
    const queried = await handleAgentRegistryGateway(new Request("https://gateway/api/v1/agent-registry?x=1", { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, deps);
    expect(queried.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never converts a missing, unreachable or malformed registry into definitions", async () => {
    expect((await handleAgentRegistryGateway(request(), scope, {})).status).toBe(503);
    const throwing = await handleAgentRegistryGateway(request(), scope, { intelligence: { fetch: async () => { throw new Error("down"); } }, serviceSecret: "fixture" });
    expect(throwing.status).toBe(503);
    const failed = await handleAgentRegistryGateway(request(), scope, { intelligence: { fetch: async () => Response.json({}, { status: 403 }) }, serviceSecret: "fixture" });
    expect(failed.status).toBe(502);
    const malformed = await handleAgentRegistryGateway(request(), scope, { intelligence: { fetch: async () => Response.json({ version: "agent-registry.v0" }) }, serviceSecret: "fixture" });
    expect(malformed.status).toBe(502);
  });
});
