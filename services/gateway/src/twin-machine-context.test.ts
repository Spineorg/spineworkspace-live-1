import { describe, expect, it, vi } from "vitest";

import { routeTwinMachineContextFetch } from "./twin-machine-context";

const SECRET = "gateway-connector-secret";

function request(init?: {
  auth?: string;
  tenantId?: string;
  headerTenant?: string;
  method?: string;
}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init?.auth) headers["x-iw-gateway-auth"] = init.auth;
  if (init?.headerTenant) headers["x-tenant-id"] = init.headerTenant;
  return new Request("https://gateway.test.spineworkspace.com/internal/v1/twin/context:fetch", {
    method: init?.method ?? "POST",
    headers,
    body: JSON.stringify({
      tenantId: init?.tenantId ?? "tenant-founder",
      requestedScopes: ["memory", "entity"],
    }),
  });
}

describe("Twin machine context:fetch", () => {
  it("rejects missing gateway auth", async () => {
    const response = await routeTwinMachineContextFetch(request(), {
      GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
      TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
      CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
    });
    expect(response.status).toBe(401);
  });

  it("rejects empty tenant", async () => {
    const response = await routeTwinMachineContextFetch(request({ auth: SECRET, tenantId: "  " }), {
      GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
      TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
      CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
    });
    expect(response.status).toBe(403);
  });

  it("rejects header tenant mismatch", async () => {
    const response = await routeTwinMachineContextFetch(
      request({ auth: SECRET, tenantId: "tenant-a", headerTenant: "tenant-b" }),
      {
        GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
        TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
        CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
      }
    );
    expect(response.status).toBe(403);
  });

  it("does not mistake a bound service principal for workspace read authority", async () => {
    const binding = {
      fetch: vi.fn(
        async () => new Response(JSON.stringify({ contextId: "ctx-1", tenantId: "tenant-founder" }))
      ),
    } as unknown as Fetcher;

    const response = await routeTwinMachineContextFetch(request({ auth: SECRET }), {
      GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
      TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
      CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
      CONTEXT_FETCH: binding,
    });

    expect(response.status).toBe(503);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("does not infer workspace authority for a second tenant from its request body", async () => {
    const binding = {
      fetch: vi.fn(
        async () => new Response(JSON.stringify({ contextId: "ctx-b", tenantId: "tenant-b" }))
      ),
    } as unknown as Fetcher;

    const response = await routeTwinMachineContextFetch(
      request({ auth: SECRET, tenantId: "tenant-b" }),
      {
        GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
        TWIN_SERVICE_PRINCIPAL_ID: "svc:twin-orchestrator",
        CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
        CONTEXT_FETCH: binding,
      }
    );

    expect(response.status).toBe(503);
    expect(binding.fetch).not.toHaveBeenCalled();
  });
});
