import { describe, expect, it, vi } from "vitest";
import { DEFAULT_WORKSPACE_INTELLIGENCE_POLICY } from "@spineworkspace/contracts";
import { handleIntelligenceConsoleGateway, handleWorkspaceTwinChat, handleWorkspaceTwinOperation } from "./intelligence-console";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const evidence = { version: "intelligence-console.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, observedAt: "2026-11-10T12:00:00Z", control: { revision: 0, updatedAt: null, updatedBy: null, policy: DEFAULT_WORKSPACE_INTELLIGENCE_POLICY }, catalogState: "loaded", routes: [], routesTruncated: false, memoryProvider: { id: "supermemory", configured: false, scope: "tenant_workspace_user", canonicalAuthority: false }, previews: [] };

// Faithful unconfigured-membership fixture; the live adapter requires this owner read.
const twinDb = { prepare(sql: string) { return { bind() { return { async first() { return sql.includes("FROM tenant_users") ? { role: "member", metadata: "{}" } : null; } }; } }; } } as unknown as D1Database;
function request(suffix = "", method = "GET", headers: Record<string, string> = {}) { return new Request(`https://gateway/api/v1/intelligence-console${suffix}`, { method, headers: { "x-expected-workspace-id": scope.workspaceId, ...headers }, body: method === "GET" ? undefined : "{}" }); }
describe("Intelligence Gateway authority", () => {
  it("uses fresh membership and removes forged private authority", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(evidence));
    const response = await handleIntelligenceConsoleGateway(request("", "GET", { "x-actor-role": "owner", "x-workspace-id": "other" }), scope, { DB: twinDb, intelligence: { fetch }, serviceSecret: "fixture" });
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
    expect(fetch.mock.calls[0][0].headers.get("x-workspace-id")).toBe(scope.workspaceId); expect(fetch.mock.calls[0][0].headers.get("x-actor-role")).toBe("member");
  });
  it("denies stale scope, missing identity and member mutation before forwarding", async () => {
    const fetch = vi.fn(); const deps = { DB: twinDb, intelligence: { fetch }, serviceSecret: "fixture" };
    expect((await handleIntelligenceConsoleGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleIntelligenceConsoleGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleIntelligenceConsoleGateway(request("", "GET", { "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409);
    expect((await handleIntelligenceConsoleGateway(request("/policy", "PUT"), scope, deps)).status).toBe(403); expect(fetch).not.toHaveBeenCalled();
  });
  it("never turns foreign, malformed or unavailable owner evidence into success", async () => {
    for (const response of [Response.json({}, { status: 503 }), Response.json({}), Response.json({ ...evidence, scope: { ...evidence.scope, principalId: "foreign" } })]) expect((await handleIntelligenceConsoleGateway(request(), scope, { DB: twinDb, serviceSecret: "fixture", intelligence: { fetch: async () => response } })).status).toBe(503);
  });
  it("forwards only exact scoped chat and streams the actual owner's events", async () => {
    const stream = 'data: {"type":"error","code":"workspace_intelligence_unavailable"}\n\n';
    const fetch = vi.fn(async (_request: Request) => new Response(stream, { headers: { "content-type": "text/event-stream" } }));
    const response = await handleWorkspaceTwinChat(new Request("https://gateway/api/v1/cognitive/twin/chat", { method: "POST", body: '{"message":"fixture"}', headers: { "x-expected-workspace-id": scope.workspaceId, "x-actor-id": "forged" } }), scope, { DB: twinDb, serviceSecret: "fixture", intelligence: { fetch } });
    expect(await response.text()).toBe(stream); expect(fetch.mock.calls[0][0].url).toBe("https://intelligence/internal/workspace-twin/chat"); expect(fetch.mock.calls[0][0].headers.get("x-actor-id")).toBe(scope.actorId);
  });

});

it("SDK replacement validates current scope and owner output before returning an answer", async () => {
  const value = { version: "workspace-twin-answer.v1", scope: evidence.scope, response: "Fixture answer", citations: [], canonicalAuthority: false };
  const fetch = vi.fn(async (_request: Request) => Response.json(value));
  const input = new Request("https://gateway/api/v1/cognitive/twin/ask", { method: "POST", body: '{"query":"fixture"}', headers: { "x-actor-id": "forged", "x-expected-workspace-id": scope.workspaceId } });
  const response = await handleWorkspaceTwinOperation(input, scope, { DB: twinDb, intelligence: { fetch }, serviceSecret: "fixture" }); expect(response.status).toBe(200); expect(await response.json()).toEqual(value);
  expect(fetch.mock.calls[0][0].url).toBe("https://intelligence/internal/workspace-twin/ask"); expect(fetch.mock.calls[0][0].headers.get("x-actor-id")).toBe(scope.actorId);
  for (const result of [{ ...value, scope: { ...value.scope, workspaceId: "other" } }, { response: "unverified" }]) expect((await handleWorkspaceTwinOperation(new Request(input.url, { method: "POST", body: "{}", headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, { DB: twinDb, intelligence: { fetch: async () => Response.json(result) }, serviceSecret: "fixture" })).status).toBe(503);
});

it("requires exact expected workspace for every SDK operation before owner dispatch", async () => {
  const fetch = vi.fn(), deps = { DB: twinDb, intelligence: { fetch }, serviceSecret: "fixture" };
  for (const path of ["ask", "assign", "signals", `plans/tpl_${"a".repeat(64)}`]) for (const expected of [null, "other"]) {
    const method = path.startsWith("plans/") ? "GET" : "POST";
    const request = new Request(`https://gateway/api/v1/cognitive/twin/${path}`, { method, headers: expected ? { "x-expected-workspace-id": expected } : {}, body: method === "POST" ? "{}" : undefined });
    expect((await handleWorkspaceTwinOperation(request, scope, deps)).status).toBe(409);
  }
  expect(fetch).not.toHaveBeenCalled();
});
