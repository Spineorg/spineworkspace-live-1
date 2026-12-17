import { describe, expect, it, vi } from "vitest";

import { handleOperationsServicesGateway } from "./operations-services";

const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "admin",
  productSessionVerified: true,
};

function request(init: { headers?: Record<string, string>; method?: string; url?: string } = {}) {
  return new Request(init.url ?? "https://gateway/api/v1/operations/services", {
    method: init.method ?? "GET",
    headers: { "x-expected-workspace-id": scope.workspaceId, ...init.headers },
  });
}

describe("Operations services Gateway", () => {
  it("serves the repository inventory and says it is not a runtime observation", async () => {
    const response = await handleOperationsServicesGateway(request(), scope);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = (await response.json()) as Record<string, unknown> & { services: Array<Record<string, unknown>> };

    expect(body.contract).toBe("operations-services.v1");
    expect(body.scope).toEqual({ tenantId: scope.tenantId, workspaceId: scope.workspaceId });
    expect(body.runtimeVerification).toContain("unverified");
    expect(body.source).toContain("wrangler");
    expect(body.services.length).toBeGreaterThan(40);

    // Nothing in the payload may look like health, version, uptime or a fabricated status.
    for (const service of body.services) {
      for (const forbidden of ["health", "status", "uptime", "deployedVersion", "version"]) {
        expect(service, `${String(service.id)} exposes ${forbidden}`).not.toHaveProperty(forbidden);
      }
      expect(service.runtimeVerification).toBe("unverified");
    }
  });

  it("refuses anyone who is not a verified platform administrator", async () => {
    expect((await handleOperationsServicesGateway(request(), { ...scope, productSessionVerified: false })).status).toBe(401);
    expect((await handleOperationsServicesGateway(request(), { ...scope, actorId: "" })).status).toBe(401);
    for (const role of ["member", "guest", "operator", "integrator"]) {
      expect((await handleOperationsServicesGateway(request(), { ...scope, membershipRole: role })).status, role).toBe(403);
    }
  });

  it("never answers a changed workspace, another route or a write", async () => {
    const moved = await handleOperationsServicesGateway(request({ headers: { "x-expected-workspace-id": "foreign" } }), scope);
    expect(moved.status).toBe(409);

    const other = await handleOperationsServicesGateway(request({ url: "https://gateway/api/v1/operations/services/x" }), scope);
    expect(other.status).toBe(404);

    const query = await handleOperationsServicesGateway(request({ url: "https://gateway/api/v1/operations/services?all=1" }), scope);
    expect(query.status).toBe(404);

    const write = await handleOperationsServicesGateway(request({ method: "POST" }), scope);
    expect(write.status).toBe(405);
  });

  it("answers the same inventory every time — no clock, no cache, no drift", async () => {
    const first = await (await handleOperationsServicesGateway(request(), scope)).json();
    const second = await (await handleOperationsServicesGateway(request(), scope)).json();
    expect(second).toEqual(first);
    expect(vi.isMockFunction(first)).toBe(false);
  });
});
