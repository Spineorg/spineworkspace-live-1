import { describe, expect, it, vi } from "vitest";
import { handleDataQualityGateway } from "./data-quality";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "member", productSessionVerified: true };
const evidence = {
  version: "data-quality.v1",
  scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
  observedAt: "2026-12-08T12:00:00.000Z",
  totals: { currentEntities: 12, retiredEntities: 3, intakeEvents: 40, evolvedEntities: 2, entitiesWithoutRelationships: 5 },
  latestIntakeAt: "2026-12-08T11:00:00.000Z",
};
const request = (headers: Record<string, string> = {}) =>
  new Request("https://gateway/api/v1/data-quality", { headers: { "x-expected-workspace-id": scope.workspaceId, ...headers } });
describe("Data Quality Gateway", () => {
  it("relays the scoped projection with the service secret", async () => {
    const fetch = vi.fn(async (_request: Request) => Response.json(evidence));
    const result = await handleDataQualityGateway(request(), scope, { pipeline: { fetch }, serviceSecret: "fixture" });
    expect(result.status).toBe(200);
    const body = (await result.json()) as { totals?: { currentEntities?: number } };
    expect(body.totals?.currentEntities).toBe(12);
    expect(fetch.mock.calls[0][0].headers.get("x-service-secret")).toBe("fixture");
    expect(fetch.mock.calls[0][0].headers.get("x-workspace-id")).toBe(scope.workspaceId);
  });
  it("refuses unverified sessions, denied roles, changed workspaces and unknown queries before reading", async () => {
    const fetch = vi.fn(); const deps = { pipeline: { fetch }, serviceSecret: "fixture" };
    expect((await handleDataQualityGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handleDataQualityGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handleDataQualityGateway(request({ "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409);
    const queried = await handleDataQualityGateway(new Request("https://gateway/api/v1/data-quality?x=1", { headers: { "x-expected-workspace-id": scope.workspaceId } }), scope, deps);
    expect(queried.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never converts a missing or foreign projection into data", async () => {
    expect((await handleDataQualityGateway(request(), scope, {})).status).toBe(503);
    const foreign = await handleDataQualityGateway(request(), scope, { pipeline: { fetch: async () => Response.json({ ...evidence, scope: { ...evidence.scope, workspaceId: "other" } }) }, serviceSecret: "fixture" });
    expect(foreign.status).toBe(503);
    const down = await handleDataQualityGateway(request(), scope, { pipeline: { fetch: async () => { throw new Error("down"); } }, serviceSecret: "fixture" });
    expect(down.status).toBe(503);
  });
});
