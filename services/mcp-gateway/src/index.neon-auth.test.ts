import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./gateway/request-context", () => ({
  resolveRequestContext: vi.fn(async () => ({
    userId: "neon-user-1",
    tenantId: "tenant-a",
    roles: ["member"],
    permissions: [],
    authProvider: "neon-auth",
  })),
}));
vi.mock("./gateway/server", () => ({ handleMCPRequest: vi.fn() }));
vi.mock("./tools/dispatch", () => ({
  apiRouteToTool: vi.fn(() => ({ tool: "spine_context" })),
  dispatchTool: vi.fn(async () => ({ data: "legacy-result" })),
  TOOL_CATALOG: [],
  DISPATCHED_TOOLS: new Set(),
}));

import worker from "./index";
import { resolveRequestContext } from "./gateway/request-context";
import { dispatchTool } from "./tools/dispatch";

describe("REST compatibility authorization", () => {
  beforeEach(() => vi.clearAllMocks());

  it("denies a Neon session before dispatch", async () => {
    const response = await worker.fetch(
      new Request("https://mcp.example.test/api/spine/context", { headers: { Authorization: "Bearer verified-neon-jwt" } }),
      {},
      {} as ExecutionContext,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "capability_grant_required" });
    expect(dispatchTool).not.toHaveBeenCalled();
  });

  it("preserves an existing host principal's REST path", async () => {
    vi.mocked(resolveRequestContext).mockResolvedValueOnce({
      userId: "host-principal",
      tenantId: "legacy-tenant",
      authProvider: "descope-accesskey",
    } as never);
    const response = await worker.fetch(
      new Request("https://mcp.example.test/api/spine/context", { headers: { Authorization: "Bearer existing-host-key" } }),
      {},
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: "legacy-result" });
    expect(dispatchTool).toHaveBeenCalledOnce();
  });

  it("denies vault writes from a Neon session before reaching Infisical", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const response = await worker.fetch(
        new Request("https://mcp.example.test/vault/register", {
          method: "POST",
          headers: { Authorization: "Bearer verified-neon-jwt", "Content-Type": "application/json" },
          body: JSON.stringify({ name: "TEST_SECRET", value: "not-written" }),
        }),
        { INFISICAL_TOKEN: "test-vault-token" },
        {} as ExecutionContext,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "capability_grant_required" });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
