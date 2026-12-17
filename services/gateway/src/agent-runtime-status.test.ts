import { describe, expect, it, vi } from "vitest";
import { handleAgentRuntimeStatus } from "./agent-runtime-status";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const healthy = { service: "iw-agent-runtime", status: "ok", environment: "production", INTELLIGENCE: "connected", D1: "available", CACHE: "available" };
const request = (headers: Record<string, string> = {}) =>
  new Request("https://gateway/api/v1/runtime/status", { headers: { "x-expected-workspace-id": scope.workspaceId, ...headers } });
describe("Agent Runtime status Gateway", () => {
  it("relays the runtime's own health map with raw check states", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(healthy));
    const result = await handleAgentRuntimeStatus(request(), scope, { runtime: { fetch } });
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    const body = (await result.json()) as { service?: string; environment?: string; state?: string; checks?: { name: string; state: string }[] };
    expect(body).toMatchObject({ service: "iw-agent-runtime", environment: "production", state: "ok" });
    expect(body.checks).toEqual([
      { name: "INTELLIGENCE", state: "connected" },
      { name: "D1", state: "available" },
      { name: "CACHE", state: "available" },
    ]);
  });
  it("keeps a degraded runtime readable instead of turning it into a refusal", async () => {
    const fetch = vi.fn(async () => Response.json({ ...healthy, status: "degraded", PIPELINE: "unreachable" }, { status: 503 }));
    const result = await handleAgentRuntimeStatus(request(), scope, { runtime: { fetch } });
    expect(result.status).toBe(200);
    const body = (await result.json()) as { state?: string; checks?: { name: string; state: string }[] };
    expect(body.state).toBe("degraded");
    expect(body.checks).toContainEqual({ name: "PIPELINE", state: "unreachable" });
  });
  it("refuses unverified sessions, denied roles, changed workspaces and unknown queries before any read", async () => {
    const fetch = vi.fn(); const deps = { runtime: { fetch } };
    expect((await handleAgentRuntimeStatus(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleAgentRuntimeStatus(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleAgentRuntimeStatus(request({ "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409);
    const queried = await handleAgentRuntimeStatus(new Request("https://gateway/api/v1/runtime/status?tenant_id=foreign", { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, deps);
    expect(queried.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never converts an unreachable or malformed runtime into healthy evidence", async () => {
    const missing = await handleAgentRuntimeStatus(request(), scope, {});
    expect(missing.status).toBe(503);
    const throwing = await handleAgentRuntimeStatus(request(), scope, { runtime: { fetch: async () => { throw new Error("down"); } } });
    expect(throwing.status).toBe(503);
    const wrongStatus = await handleAgentRuntimeStatus(request(), scope, { runtime: { fetch: async () => Response.json({}, { status: 404 }) } });
    expect(wrongStatus.status).toBe(502);
    const malformed = await handleAgentRuntimeStatus(request(), scope, { runtime: { fetch: async () => Response.json({ status: "ok" }) } });
    expect(malformed.status).toBe(502);
  });
});
