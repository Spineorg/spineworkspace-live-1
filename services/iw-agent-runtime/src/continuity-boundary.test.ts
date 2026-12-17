import { describe, it, expect, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({
  getAgent: vi.fn(),
  routeAgent: vi.fn(),
  state: vi.fn(async () => ({ owner: "u1" })),
  init: vi.fn(),
}));
vi.mock("agents", () => ({ getAgentByName: mocks.getAgent, routeAgentRequest: mocks.routeAgent }));
vi.mock("./twin-agent", () => ({ TwinAgent: class {} }));
vi.mock("./agents/discovery-agent", () => ({ DiscoveryAgent: class {} }));
vi.mock("./agents/schema-agent", () => ({ SchemaAgent: class {} }));
vi.mock("./agents/triage-agent", () => ({ TriageAgent: class {} }));
vi.mock("./agents/collaboration-log-agent", () => ({ CollaborationLogAgent: class {} }));
vi.mock("./agents/adaptive-autotuner-agent", () => ({ AdaptiveAutotunerAgent: class {} }));
vi.mock("./agents/configuration-agent", () => ({ ConfigurationAgent: class {} }));
vi.mock("./tenant-brain-do", () => ({ TenantBrainDO: class {} }));
vi.mock("./runtime", () => ({ AISDKRuntime: class {} }));
import worker from "./index";
import { assembleContinuity } from "./ecosystem/continuity";
import { emitTriageInput } from "./ecosystem/memory-pipeline";
import { recallHistoricalContext } from "./ecosystem/supermemory-recall";
import type { Env } from "./types";
const SECRET = "local-only-runtime-assertion";
const headers = {
  "cf-worker": "gateway",
  "x-iw-gateway-auth": SECRET,
  "x-tenant-id": "t1",
  "x-user-id": "u1",
};
const env = { GATEWAY_CONNECTOR_AUTH_SECRET: SECRET, TWIN_AGENT: {} } as Env;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAgent.mockResolvedValue({ getState: mocks.state, initTwin: mocks.init });
});
describe("real runtime HTTP boundary (DO fixture)", () => {
  const request = (path: string, h: Record<string, string> = headers, e: Env = env) =>
    worker.fetch(new Request(`http://local${path}`, { headers: h }), e);
  it("routes verified owner state only", async () => {
    const r = await request("/v1/twin/u1/state");
    expect(r.status).toBe(200);
    expect(mocks.getAgent).toHaveBeenCalledWith(env.TWIN_AGENT, "t1_u1");
    expect(mocks.init).toHaveBeenCalledWith("u1", "t1");
  });
  it.each([
    {},
    { ...headers, "x-iw-gateway-auth": "wrong" },
    { "x-tenant-id": "t1", "x-user-id": "u1", Authorization: "Bearer forged" },
  ])("rejects unverified headers %j", async (h) => {
    expect((await request("/v1/twin/u1/state", h)).status).toBe(401);
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
  it("fails closed if the shared assertion is unconfigured", async () => {
    expect((await request("/v1/twin/u1/state", headers, {} as Env)).status).toBe(503);
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
  it.each(["u2", "u%32"])("rejects substituted Twin %s", async (user) => {
    expect((await request(`/v1/twin/${user}/state`)).status).toBe(403);
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
  it("rejects actorless trusted requests", async () => {
    expect((await request("/v1/twin/u1/state", { ...headers, "x-user-id": "" })).status).toBe(403);
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
  it("does not bypass middleware through the SDK router", async () => {
    expect((await request("/agents/twin-agent/t2_u2", {})).status).toBe(401);
    expect((await request("/agents/twin-agent/t1_u1")).status).toBe(403);
    expect(mocks.routeAgent).not.toHaveBeenCalled();
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
  it("does not expose generic Twin RPC initialization", async () => {
    expect((await request("/v1/twin/u1/rpc")).status).toBe(404);
    expect(mocks.getAgent).not.toHaveBeenCalled();
  });
});
describe("authenticated Continuity clients", () => {
  it("forwards the private assertion and actor when assembling context", async () => {
    const fetch = vi.fn(async () => Response.json({ tenantId: "t1" }));
    await assembleContinuity({ ...env, CONTINUITY: { fetch } } as unknown as Env, "t1", {
      userId: "u1",
      role: "FINANCE",
    });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("x-iw-gateway-auth")).toBe(SECRET);
    expect(new Headers(init.headers).get("x-user-id")).toBe("u1");
    expect(new URL(url).searchParams.has("role")).toBe(false);
  });
  it("does not issue a request without service authentication", async () => {
    const fetch = vi.fn();
    expect(
      await assembleContinuity({ CONTINUITY: { fetch } } as unknown as Env, "t1", { userId: "u1" })
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("writes AI continuity in its own participant namespace", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ success: true, data: { event_id: "e", session_id: "s" } })
    );
    await emitTriageInput({ ...env, CONTINUITY: { fetch } } as unknown as Env, "t1", {
      agent_id: "twin:u1",
      session_id: "s",
      content: "context",
    });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("x-user-id")).toBe("twin:u1");
    expect(JSON.parse(String(init.body)).user_id).toBe("twin:u1");
  });
  it.each([401, 403, 503])(
    "does not bypass Continuity denial %s using a provider key",
    async (status) => {
      const external = vi.fn();
      vi.stubGlobal("fetch", external);
      try {
        const result = await recallHistoricalContext(
          {
            ...env,
            CONTINUITY: { fetch: vi.fn(async () => new Response(null, { status })) },
            SUPERMEMORY_API_KEY: "not-used",
          },
          "t1",
          "context",
          "u1"
        );
        expect(result.skipped).toBe(true);
        expect(result.hits).toEqual([]);
        expect(external).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );
});

describe("legacy handoff completion cannot claim business outcomes", () => {
  it.each([
    {},
    { status: "completed" },
    { receipt: { valid: true, cryptographicallyVerified: true, reconciled: true } },
  ])("rejects unbound completion assertions without writing status or memory: %j", async (body) => {
    const prepare = vi.fn();
    const result = await worker.fetch(
      new Request("http://local/v1/execution-packages/pkg-1/complete", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { ...env, D1: { prepare } } as unknown as Env
    );
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({
      success: false,
      error: "governed_completion_receipt_required",
    });
    expect(prepare).not.toHaveBeenCalled();
  });
});
