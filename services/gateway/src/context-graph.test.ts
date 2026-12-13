import { describe, expect, it, vi } from "vitest";
import { handleContextGraphGateway } from "./context-graph";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const evidence = { version: "context-graph.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, observedAt: "2026-11-10T12:00:00Z", nodes: [], edges: [], truncated: false };
function request(headers: Record<string, string> = {}) { return new Request("https://gateway/api/v1/context-graph", { headers: { "x-expected-workspace-id": scope.workspaceId, ...headers } }); }
describe("Context graph Gateway", () => {
  it("forwards only fresh verified membership, never a browser-supplied scope", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(evidence));
    const result = await handleContextGraphGateway(request({ "x-actor-role": "owner", "x-workspace-id": "foreign" }), scope, { pipeline: { fetch }, serviceSecret: "fixture" });
    expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toContain("no-store");
    expect(fetch.mock.calls[0][0].headers.get("x-workspace-id")).toBe(scope.workspaceId); expect(fetch.mock.calls[0][0].headers.get("x-actor-role")).toBe("member");
  });
  it("rejects unverified sessions, changed workspaces and denied current memberships before forwarding", async () => {
    const fetch = vi.fn(); const deps = { pipeline: { fetch }, serviceSecret: "fixture" };
    expect((await handleContextGraphGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleContextGraphGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleContextGraphGateway(request({ "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409); expect(fetch).not.toHaveBeenCalled();
  });
  it("never converts unavailable, malformed or foreign graph evidence into an empty success", async () => {
    for (const response of [Response.json({}, { status: 503 }), Response.json({}), Response.json({ ...evidence, scope: { ...evidence.scope, workspaceId: "foreign" } })]) {
      const result = await handleContextGraphGateway(request(), scope, { serviceSecret: "fixture", pipeline: { fetch: async () => response } }); expect(result.status).toBe(503); expect(await result.json()).not.toHaveProperty("nodes");
    }
  });
  it("opens one admitted record by entity_ref and keeps the scope server-derived", async () => {
    const entity = {
      version: "workspace-entity.v1",
      scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
      observedAt: "2026-11-10T12:00:00Z",
      requestedRef: "canonical-a",
      entity: { id: "canonical-a", label: "Fixture", type: "Account", version: 1, source: "fixture", admittedAt: "2026-11-10T12:00:00Z", evidenceRef: `intake:${"a".repeat(64)}`, data: { name: "Fixture" } },
    };
    const fetch = vi.fn(async (_request: Request) => Response.json(entity));
    const result = await handleContextGraphGateway(new Request("https://gateway/api/v1/context-graph?entity_ref=canonical-a", { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, { pipeline: { fetch }, serviceSecret: "fixture" });
    expect(result.status).toBe(200);
    expect(new URL(fetch.mock.calls[0][0].url).searchParams.get("entity_ref")).toBe("canonical-a");
    const body = (await result.json()) as { entity?: { id?: string } };
    expect(body.entity?.id).toBe("canonical-a");
  });
  it("refuses a not-admitted reference and any query other than entity_ref", async () => {
    const deps = { serviceSecret: "fixture", pipeline: { fetch: async () => Response.json({ error: "workspace_entity_not_admitted" }, { status: 404 }) } };
    const missing = await handleContextGraphGateway(new Request("https://gateway/api/v1/context-graph?entity_ref=missing", { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, deps);
    expect(missing.status).toBe(404); expect(await missing.json()).toEqual({ error: "workspace_entity_not_admitted" });
    for (const search of ["?tenant_id=foreign", "?entity_ref=", "?entity_ref=a&entity_ref=b", "?entity_ref=canonical-a&x=1"]) {
      const refused = await handleContextGraphGateway(new Request(`https://gateway/api/v1/context-graph${search}`, { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, deps);
      expect(refused.status).toBe(404);
    }
  });
});
