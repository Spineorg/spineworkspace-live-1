import { describe, expect, it } from "vitest";
import worker from "./index";

describe("Deployment MCP invoke authorization", () => {
  it("fails closed in production when neither SERVICE_SECRET nor MCP_POOL_API_KEY is set", async () => {
    const res = await worker.fetch(
      new Request("https://deployment-mcp/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability: "deployment.status", args: { deployment_id: "dep_1" } }),
      }),
      { ENVIRONMENT: "production" } as any
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "deployment_auth_unconfigured" });
  });

  it("rejects missing or wrong bearer token with 401/403", async () => {
    const env = { ENVIRONMENT: "production", MCP_POOL_API_KEY: "pool-secret" } as any;
    const unauth = await worker.fetch(
      new Request("https://deployment-mcp/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability: "deployment.status", args: { deployment_id: "dep_1" } }),
      }),
      env
    );
    expect(unauth.status).toBe(401);

    const wrong = await worker.fetch(
      new Request("https://deployment-mcp/invoke", {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: "Bearer bad" },
        body: JSON.stringify({ capability: "deployment.status", args: { deployment_id: "dep_1" } }),
      }),
      env
    );
    expect(wrong.status).toBe(403);
  });

  it("rejects non-operator tenants even when internal bearer auth succeeds", async () => {
    const env = {
      ENVIRONMENT: "production",
      MCP_POOL_API_KEY: "pool-secret",
      PLATFORM_TENANT_ID: "iw-platform-operator",
    } as any;
    const res = await worker.fetch(
      new Request("https://deployment-mcp/invoke", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer pool-secret",
          "x-tenant-id": "customer-tenant-1",
          "x-actor-id": "user-1",
        },
        body: JSON.stringify({
          capability: "deployment.status",
          args: { deployment_id: "dep_1" },
          context: { tenantId: "customer-tenant-1", userId: "user-1" },
        }),
      }),
      env
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "operator_tenant_required" });
  });
});
