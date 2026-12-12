import { describe, expect, it, vi } from "vitest";
import { createPlatformClient } from "./index";

describe("@spineworkspace/sdk public capability client", () => {
  it("uses only the governed Gateway plan-and-approve routes", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            activeContext: { contextId: "ctx_1", route: "/", viewId: "sales" },
            capabilities: [],
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "pending_approval",
            plan: {
              id: "wcp_1",
              status: "pending_approval",
              capabilityId: "slack.message.send",
              title: "Send Slack message",
              provider: "slack",
              risk: "medium",
              review: {},
              context: { contextId: "ctx_1", route: "/", viewId: "sales" },
              expiresAt: "2026-07-22T12:00:00.000Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "executed", planId: "wcp_1", result: {} }), {
          headers: { "Content-Type": "application/json" },
        })
      );
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com/",
      getAccessToken: () => "session-token",
      fetch,
    });

    await client.capability.resolve();
    await client.capability.prepare("slack.message.send", { channel: "#sales", text: "Ready" });
    await client.capability.approve("wcp_1");

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://gateway.spineworkspace.com/api/v1/workbench/capabilities/resolve",
      "https://gateway.spineworkspace.com/api/v1/workbench/capabilities/slack.message.send/invoke",
      "https://gateway.spineworkspace.com/api/v1/workbench/capability-plans/wcp_1/approve",
    ]);
    expect(fetch.mock.calls[2]?.[1]).toMatchObject({ body: '{"confirmation":"approve"}' });
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("authorization")).toBe(
      "Bearer session-token"
    );
  });

  it("fails before a request when no authenticated session is available", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com",
      getAccessToken: () => null,
      fetch,
    });

    await expect(client.capability.resolve()).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      code: "unauthorized",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the explicit cancellation confirmation for the reviewed plan", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ status: "cancelled" }));
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com",
      getAccessToken: () => "session-token",
      fetch,
    });

    await client.capability.cancel("wcp_1");

    expect(fetch).toHaveBeenCalledWith(
      "https://gateway.spineworkspace.com/api/v1/workbench/capability-plans/wcp_1/cancel",
      expect.objectContaining({ method: "POST", body: '{"confirmation":"cancel"}' })
    );
  });

  it("reads saved plans with the required capability and current view selectors", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ plans: [] }));
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com",
      getAccessToken: () => "session-token",
      fetch,
    });
    await client.capability.pending({ capabilityId: "slack.message.send", viewId: "sales" });
    await client.capabilities.pending({
      capabilityId: "slack.message.send", viewId: "sales", entityId: "account&1", cursor: "next+/=",
    });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://gateway.spineworkspace.com/api/v1/workbench/capability-plans?capabilityId=slack.message.send&viewId=sales",
      "https://gateway.spineworkspace.com/api/v1/workbench/capability-plans?capabilityId=slack.message.send&viewId=sales&entityId=account%261&cursor=next%2B%2F%3D",
    ]);
    expect(fetch.mock.calls.every(([, init]) => init?.method === "GET" && init.body === undefined)).toBe(true);
  });

  it.each([
    [undefined, "capabilityId"],
    [null, "capabilityId"],
    [{}, "capabilityId"],
    [{ capabilityId: " " }, "capabilityId"],
    [{ capabilityId: 12, viewId: "sales" }, "capabilityId"],
    [{ capabilityId: "slack.message.send" }, "viewId"],
    [{ capabilityId: "slack.message.send", viewId: " " }, "viewId"],
  ])("rejects missing saved-plan selectors locally: %j", async (query, field) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const getAccessToken = vi.fn(() => "session-token");
    const client = createPlatformClient({ baseUrl: "https://gateway.spineworkspace.com", getAccessToken, fetch });

    await expect(Reflect.apply(client.capability.pending, undefined, [query])).rejects.toThrow(`${field} is required.`);
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not forward caller-authored identity fields with saved-plan selectors", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ plans: [] }));
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com", getAccessToken: () => "session-token", fetch,
    });
    await Reflect.apply(client.capability.pending, undefined, [{
      capabilityId: "slack.message.send", viewId: "sales", tenantId: "foreign-tenant", workspaceId: "foreign-workspace",
    }]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("https://gateway.spineworkspace.com/api/v1/workbench/capability-plans?capabilityId=slack.message.send&viewId=sales");
    expect(new Headers(init?.headers).has("x-tenant-id")).toBe(false);
    expect(new Headers(init?.headers).has("x-workspace-id")).toBe(false);
  });

  it("discovers the public Gateway contract without a session or browser credentials", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          version: "spineworkspace-platform-catalog.v1",
          packages: [{ name: "@spineworkspace/sdk", version: "1.0.0", access: "public" }],
        }),
        { headers: { "Content-Type": "application/json" } }
      )
    );
    const client = createPlatformClient({
      baseUrl: "https://gateway.spineworkspace.com",
      fetch,
    });

    const catalogue = await client.platform.packages();

    expect(catalogue.packages[0]?.name).toBe("@spineworkspace/sdk");
    expect(fetch).toHaveBeenCalledWith(
      "https://gateway.spineworkspace.com/api/v1/platform/packages",
      {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "omit",
      }
    );
  });

  it("reads the published marketplace without a session or browser credentials", async () => {
    const marketplace = { version: "spine-marketplace.v1", counts: { apps: 191 } };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ connectors: [], marketplace }), { headers: { "Content-Type": "application/json" } })
    );
    const client = createPlatformClient({ baseUrl: "https://gateway.spineworkspace.com", fetch });

    await expect(client.marketplace()).resolves.toEqual(marketplace);
    expect(fetch).toHaveBeenCalledWith("https://gateway.spineworkspace.com/api/v1/connectors/catalog", {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
    });
  });

  it("decodes the Gateway's published vendor JSON OpenAPI response without credentials", async () => {
    const document = { openapi: "3.1.0", paths: { "/api/v1/platform": { get: { operationId: "platform_catalogue" } } } };
    const getAccessToken = vi.fn(() => "unused");
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json(document, { headers: { "Content-Type": "application/vnd.oai.openapi+json;version=3.1" } })
    );
    const client = createPlatformClient({ baseUrl: "https://gateway.spineworkspace.com", getAccessToken, fetch });

    await expect(client.platform.openApi()).resolves.toEqual(document);
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith("https://gateway.spineworkspace.com/api/v1/platform/openapi.json", {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
    });
  });
});
