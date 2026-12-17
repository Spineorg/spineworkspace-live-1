import { describe, expect, it, vi } from "vitest";
import { handleContinuityConsoleGateway } from "./continuity-console";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const evidence = { version: "continuity-console.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, observedAt: "2026-11-10T12:00:00Z", runs: [], truncated: false };
function request(headers: Record<string, string> = {}) { return new Request("https://gateway/api/v1/continuity-console", { headers: { "x-expected-workspace-id": scope.workspaceId, ...headers } }); }
describe("Continuity Console Gateway", () => {
  it("forwards only fresh verified membership, never a browser-supplied scope", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(evidence));
    const result = await handleContinuityConsoleGateway(request({ "x-actor-role": "owner", "x-workspace-id": "foreign" }), scope, { pipeline: { fetch }, serviceSecret: "fixture" });
    expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toContain("no-store");
    expect(fetch.mock.calls[0][0].headers.get("x-workspace-id")).toBe(scope.workspaceId); expect(fetch.mock.calls[0][0].headers.get("x-actor-role")).toBe("member");
  });
  it("rejects unverified sessions, changed workspaces and denied current memberships before forwarding", async () => {
    const fetch = vi.fn(); const deps = { pipeline: { fetch }, serviceSecret: "fixture" };
    expect((await handleContinuityConsoleGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleContinuityConsoleGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleContinuityConsoleGateway(request({ "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409); expect(fetch).not.toHaveBeenCalled();
  });
  it("never converts unavailable, malformed or foreign continuity evidence into an empty success", async () => {
    for (const response of [Response.json({}, { status: 503 }), Response.json({}), Response.json({ ...evidence, scope: { ...evidence.scope, workspaceId: "foreign" } })]) {
      const result = await handleContinuityConsoleGateway(request(), scope, { serviceSecret: "fixture", pipeline: { fetch: async () => response } }); expect(result.status).toBe(503); expect(await result.json()).not.toHaveProperty("runs");
    }
  });
});
