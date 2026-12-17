import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./request-context", () => ({
  resolveRequestContext: vi.fn(async () => ({
    userId: "neon-user-1",
    tenantId: "tenant-a",
    roles: ["member"],
    permissions: [],
    allowedDomains: [],
    allowedConnectors: [],
    connectedConnectors: [],
    profile: "external",
    authMethod: "oauth",
    authProvider: "neon-auth",
    requestId: "request-1",
  })),
}));
vi.mock("./router", () => ({ routeCapability: vi.fn() }));
vi.mock("../proxy/upstream", () => ({ handleUpstreamProxy: vi.fn() }));

import { handleMCPRequest } from "./server";
import { routeCapability } from "./router";
import { handleUpstreamProxy } from "../proxy/upstream";

function rpc(method: string): Request {
  return new Request("https://mcp.example.test/mcp", {
    method: "POST",
    headers: { Authorization: "Bearer verified-neon-jwt" },
    body: JSON.stringify({ jsonrpc: "2.0", method, id: 1, params: { name: "spine_entity_get" } }),
  });
}

describe("Neon session discovery boundary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns tenant identity with no implied capabilities", async () => {
    const response = await handleMCPRequest(
      new Request("https://mcp.example.test/mcp/discover", { headers: { Authorization: "Bearer verified-neon-jwt" } }),
      {},
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      capabilities: [],
      principal: { userId: "neon-user-1", tenantId: "tenant-a" },
    });
    const tools = await handleMCPRequest(rpc("tools/list"), {});
    expect(tools.status).toBe(200);
    expect(await tools.json()).toMatchObject({ result: { tools: [] } });
  });

  it.each(["tools/call", "resources/list", "resources/read"])(
    "blocks %s until a separate capability grant",
    async (method) => {
      const response = await handleMCPRequest(rpc(method), {});
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { message: "Capability grant required" } });
      expect(routeCapability).not.toHaveBeenCalled();
    },
  );

  it.each(["/mcp/connector/github", "/mcp/upstream-host"])(
    "blocks direct route %s before proxying",
    async (path) => {
      const response = await handleMCPRequest(
        new Request(`https://mcp.example.test${path}`, { headers: { Authorization: "Bearer verified-neon-jwt" } }),
        {},
      );
      expect(response.status).toBe(403);
      expect(handleUpstreamProxy).not.toHaveBeenCalled();
    },
  );
});
