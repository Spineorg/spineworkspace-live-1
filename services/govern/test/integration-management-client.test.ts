import { describe, expect, it } from "vitest";

import {
  CapabilityRegistryUnavailableError,
  IntegrationManagementRegistryClient,
} from "../src/integration-management-client";

class FakeFetcher {
  readonly requests: Request[] = [];

  async fetch(input: Request | string, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : new Request(String(input), init);
    this.requests.push(request);
    const url = new URL(request.url);

    if (url.pathname.endsWith("/semantic/email.send")) {
      return Response.json({
        found: true,
        capability: {
          id: "email.send",
          domain: "communications",
          name: "Send email",
          description: "Send an email",
          inputSchema: { type: "object" },
        },
      });
    }

    if (url.pathname.endsWith("/semantic/missing.capability")) {
      return Response.json({ found: false, capability: null }, { status: 404 });
    }

    if (url.pathname.endsWith("/semantic/outage.capability")) {
      return Response.json({ error: "capability_registry_unavailable" }, { status: 503 });
    }

    return Response.json({ tools: [], routes: [], bindings: [] });
  }
}

describe("IntegrationManagementRegistryClient", () => {
  it("reads durable metadata through a Cloudflare service binding", async () => {
    const fetcher = new FakeFetcher();
    const client = new IntegrationManagementRegistryClient({
      fetcher,
      serviceSecret: "svc-secret",
    });

    const capability = await client.getSemantic("email.send");

    expect(capability?.id).toBe("email.send");
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0].url).toBe(
      "http://integration-management/api/v1/capability-registry/semantic/email.send"
    );
    expect(fetcher.requests[0].headers.get("x-service-secret")).toBe("svc-secret");
  });

  it("returns undefined only for an authoritative 404", async () => {
    const client = new IntegrationManagementRegistryClient({
      fetcher: new FakeFetcher(),
    });

    await expect(client.getSemantic("missing.capability")).resolves.toBeUndefined();
  });

  it("propagates registry 5xx as authority unavailability instead of no capability", async () => {
    const client = new IntegrationManagementRegistryClient({
      fetcher: new FakeFetcher(),
    });

    await expect(client.getSemantic("outage.capability")).rejects.toBeInstanceOf(
      CapabilityRegistryUnavailableError
    );
  });
});

describe("request-scoped semantic lookups", () => {
  it("issues one service-binding call per capability id, however many providers ask", async () => {
    const fetcher = new FakeFetcher();
    const client = new IntegrationManagementRegistryClient({ fetcher });

    // Five source providers resolve the same capability, concurrently and again afterwards.
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => client.getSemantic("email.send"))
    );
    const sequential = await client.getSemantic("email.send");
    await client.getSemantic("missing.capability");
    await client.getSemantic("missing.capability");

    expect(concurrent.every((capability) => capability?.id === "email.send")).toBe(true);
    expect(sequential?.id).toBe("email.send");
    expect(fetcher.requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/api/v1/capability-registry/semantic/email.send",
      "/api/v1/capability-registry/semantic/missing.capability",
    ]);
  });

  it("never reuses a registry failure as an answer within the request", async () => {
    const fetcher = new FakeFetcher();
    const client = new IntegrationManagementRegistryClient({ fetcher });

    await expect(client.getSemantic("outage.capability")).rejects.toBeInstanceOf(
      CapabilityRegistryUnavailableError
    );
    await expect(client.getSemantic("outage.capability")).rejects.toBeInstanceOf(
      CapabilityRegistryUnavailableError
    );
    expect(fetcher.requests).toHaveLength(2);
  });

  it("does not share lookups between client instances (one client per request)", async () => {
    const fetcher = new FakeFetcher();
    await new IntegrationManagementRegistryClient({ fetcher }).getSemantic("email.send");
    await new IntegrationManagementRegistryClient({ fetcher }).getSemantic("email.send");
    expect(fetcher.requests).toHaveLength(2);
  });
});

describe("malformed registry evidence is never empty availability", () => {
  it.each(["tools", "semantics", "routes", "bindings"])(
    "rejects missing %s arrays",
    async (key) => {
      const client = new IntegrationManagementRegistryClient({
        fetcher: { fetch: async () => Response.json({}) },
      });
      const operation =
        key === "tools"
          ? client.listTools()
          : key === "semantics"
            ? client.listSemantic()
            : key === "routes"
              ? client.listRoutes({
                  tenantId: "t",
                  workspaceId: "w",
                  capabilityId: "crm.account.read",
                })
              : client.listBindings({ tenantId: "t", workspaceId: "w" });
      await expect(operation).rejects.toBeInstanceOf(CapabilityRegistryUnavailableError);
    }
  );
  it("rejects malformed tool authorization fields", async () => {
    const client = new IntegrationManagementRegistryClient({
      fetcher: {
        fetch: async () => Response.json({ tools: [{ id: "forged", enabled: true }] }),
      },
    });
    await expect(client.listTools()).rejects.toBeInstanceOf(CapabilityRegistryUnavailableError);
  });
  it("rejects a successful semantic response for another id", async () => {
    const client = new IntegrationManagementRegistryClient({
      fetcher: { fetch: async () => Response.json({ found: false }) },
    });
    await expect(client.getSemantic("crm.account.read")).rejects.toBeInstanceOf(
      CapabilityRegistryUnavailableError
    );
  });
});
