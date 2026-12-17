import { describe, expect, it, vi } from "vitest";
import { routeWorkbenchMcpPoolRequest } from "./workbench-mcp-pool";

const scope = {
  tenantId: "tenant-fixture",
  organizationId: "org-fixture",
  clientId: "spinenetworkMCP",
};
function pool(health: unknown = { status: "ok" }) {
  return {
    fetch: vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/health")
          ? { data: health }
          : {
              data: {
                capabilities: [{ capability: "crm.account.read", serviceId: "svc-1" }],
                services: [{ id: "svc-1", healthy: true }],
              },
            }
      )
    ),
  } as unknown as Fetcher;
}
const request = () =>
  new Request("https://gateway.fixture/api/v1/workbench/mcp-pool", {
    headers: { "x-tenant-id": "forged", "x-organization-id": "forged", "x-client-id": "forged" },
  });

describe("workbench MCP pool evidence", () => {
  it("reports an absent pool as unavailable", async () => {
    expect((await routeWorkbenchMcpPoolRequest(request(), {}, scope))?.status).toBe(503);
  });
  it("requires verified context instead of accepting caller scope headers or a default tenant", async () => {
    expect((await routeWorkbenchMcpPoolRequest(request(), { MCP_POOL: pool() }))?.status).toBe(403);
  });
  it("reports observed capabilities without inventing connected hosts or an endpoint", async () => {
    const mockPool = pool();
    const response = await routeWorkbenchMcpPoolRequest(request(), { MCP_POOL: mockPool }, scope);
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toMatchObject({
      controlPlane: "mcp-registry",
      poolHealthy: true,
      discoveredEnvironments: [],
      capabilities: [{ capability: "crm.account.read" }],
    });
    expect(body).not.toHaveProperty("spineNetworkMcp");
    expect((mockPool.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toMatchObject({
      headers: expect.objectContaining({ "x-tenant-id": "tenant-fixture" }),
    });
  });
  it("uses configured endpoint and verified scope only", async () => {
    const response = await routeWorkbenchMcpPoolRequest(
      request(),
      { MCP_POOL: pool(), IW_MCP_URL: "https://mcp.fixture/mcp" },
      scope
    );
    expect(await response?.json()).toMatchObject({
      spineNetworkMcp: { ...scope, endpoint: "https://mcp.fixture/mcp" },
    });
  });
  it("does not treat a successful envelope as proof of health", async () => {
    const response = await routeWorkbenchMcpPoolRequest(
      request(),
      { MCP_POOL: pool({ success: true }) },
      scope
    );
    expect(await response?.json()).toMatchObject({ poolHealthy: false });
  });
  it("does not render an unreachable pool as an empty healthy inventory", async () => {
    const fetcher = {
      fetch: vi.fn(async () => new Response("unavailable", { status: 503 })),
    } as unknown as Fetcher;
    expect(
      (await routeWorkbenchMcpPoolRequest(request(), { MCP_POOL: fetcher }, scope))?.status
    ).toBe(502);
  });
});
