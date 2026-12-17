import { describe, expect, it, vi } from "vitest";

import { buildTwinContext } from "./context";
import type { Env } from "./types";

function env(overrides: Partial<Env> = {}): Env {
  return {
    TWIN_STATE: {} as Env["TWIN_STATE"],
    INTELLIGENCE: { fetch: vi.fn() } as unknown as Fetcher,
    MCP_CONNECTOR: { fetch: vi.fn() } as unknown as Fetcher,
    PIPELINE: { fetch: vi.fn() } as unknown as Fetcher,
    CONTINUITY: { fetch: vi.fn() } as unknown as Fetcher,
    PROPOSAL_QUEUE: {} as Env["PROPOSAL_QUEUE"],
    ACT_QUEUE: {} as Env["ACT_QUEUE"],
    CACHE: { get: vi.fn(async () => null), put: vi.fn() } as unknown as KVNamespace,
    D1: {} as D1Database,
    TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
    GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-connector-secret",
    GATEWAY: {
      fetch: vi.fn(async () =>
        new Response(
          JSON.stringify({
            contextId: "ctx-1",
            tenantId: "tenant-founder",
            memory: { results: [{ id: "m1" }] },
            evidence: { signals: [{ id: "s1" }] },
            capabilities: [],
            knowledge: { items: [] },
            freshness: { status: "fresh" },
          })
        )
      ),
    } as unknown as Fetcher,
    ...overrides,
  };
}

describe("buildTwinContext", () => {
  it("fails closed without a tenant", async () => {
    await expect(buildTwinContext(env(), "  ")).rejects.toThrow(/TENANT_REQUIRED/);
  });

  it("fails closed without a bound service principal", async () => {
    await expect(
      buildTwinContext(env({ TWIN_SERVICE_PRINCIPAL_ID: "" }), "tenant-founder")
    ).rejects.toThrow(/PRINCIPAL_REQUIRED/);
  });

  it("assembles Orient context only through Gateway context:fetch", async () => {
    const mcp = { fetch: vi.fn() } as unknown as Fetcher;
    const pipeline = { fetch: vi.fn() } as unknown as Fetcher;
    const gatewayFetch = vi.fn(
      async (request: Request) =>
        new Response(
          JSON.stringify({
            contextId: "ctx-1",
            tenantId: "tenant-founder",
            memory: { results: [{ id: "m1" }] },
            evidence: { signals: [{ id: "s1" }] },
            capabilities: [],
            knowledge: { items: [] },
            freshness: { status: "fresh" },
          })
        )
    );
    const context = await buildTwinContext(
      env({
        MCP_CONNECTOR: mcp,
        PIPELINE: pipeline,
        GATEWAY: { fetch: gatewayFetch } as unknown as Fetcher,
      }),
      "tenant-founder"
    );

    expect(mcp.fetch).not.toHaveBeenCalled();
    expect(pipeline.fetch).not.toHaveBeenCalled();
    expect(gatewayFetch).toHaveBeenCalledOnce();
    const forwarded = gatewayFetch.mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/internal/v1/twin/context:fetch");
    expect(forwarded.headers.get("x-iw-gateway-auth")).toBe("gateway-connector-secret");
    expect(context.signals).toEqual([{ id: "s1" }]);
    expect(context.assembled?.contextId).toBe("ctx-1");
  });
});
