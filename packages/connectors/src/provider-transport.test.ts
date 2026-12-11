import { describe, expect, it, vi } from "vitest";
import { ConnectorBindingError, PROVIDER_CLASS, createProviderConnector } from "./provider-factory";
import type { ProviderRequest, ProviderTransport } from "./provider-transport";

/** Non-credential metadata some adapters need to build provider URLs. */
const URL_METADATA = {
  instance_url: "https://acme.my.salesforce.com",
  subdomain: "acme",
  domain: "acme.freshdesk.com",
  phone_number_id: "1234567890",
};

function recordingTransport(status = 200, data: unknown = { results: [] }) {
  const requests: ProviderRequest[] = [];
  const transport: ProviderTransport = vi.fn(async (request) => {
    requests.push(request);
    return { status, data, headers: { "content-type": "application/json" } };
  });
  return { requests, transport };
}

function client(connector: unknown) {
  return (connector as { client: (config: object) => Promise<{ status: number; data: unknown }> })
    .client;
}

describe("provider transport", () => {
  it("builds every registered adapter from a transport alone", () => {
    const { transport } = recordingTransport();
    for (const provider of Object.keys(PROVIDER_CLASS)) {
      expect(
        createProviderConnector(provider, { metadata: URL_METADATA, transport }),
        provider
      ).not.toBeNull();
    }
  });

  it("still requires the metadata that builds provider URLs", () => {
    const { transport } = recordingTransport();
    expect(() => createProviderConnector("salesforce", { transport })).toThrow(
      ConnectorBindingError
    );
    expect(() => createProviderConnector("zendesk", { transport })).toThrow(/subdomain/);
  });

  it("refuses an adapter with neither a token nor a transport", () => {
    expect(() => createProviderConnector("hubspot", {})).toThrow(ConnectorBindingError);
  });

  it("sends the adapter's request through the transport without credential headers", async () => {
    const { requests, transport } = recordingTransport(200, { results: [{ id: "1" }] });
    const hubspot = createProviderConnector("hubspot", { transport });
    const response = await client(hubspot)({
      method: "post",
      url: "/crm/v3/objects/contacts/search",
      params: { archived: false },
      data: { limit: 1 },
      headers: { "x-api-key": "should-not-leave" },
    });
    expect(response.data).toEqual({ results: [{ id: "1" }] });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: "POST",
      url: "https://api.hubapi.com/crm/v3/objects/contacts/search?archived=false",
      body: { limit: 1 },
    });
    expect(Object.keys(requests[0].headers)).not.toContain("authorization");
    expect(Object.keys(requests[0].headers)).not.toContain("x-api-key");
    expect(requests[0].headers["content-type"]).toMatch(/application\/json/);
  });

  it("keeps the tenant-specific base URL for instance-scoped providers", async () => {
    const { requests, transport } = recordingTransport();
    const salesforce = createProviderConnector("salesforce", {
      metadata: { instance_url: "https://acme.my.salesforce.com" },
      transport,
    });
    await client(salesforce)({ method: "get", url: "/sobjects" });
    expect(new URL(requests[0].url).origin).toBe("https://acme.my.salesforce.com");
  });

  it("rejects a provider error status so the adapter's own error handling runs", async () => {
    const { transport } = recordingTransport(401, { message: "expired" });
    const hubspot = createProviderConnector("hubspot", { transport });
    await expect(
      client(hubspot)({ method: "get", url: "/crm/v3/objects/contacts" })
    ).rejects.toMatchObject({
      name: "ConnectorError",
      message: "HubSpot authentication failed",
      cause: { response: { status: 401 } },
    });
  });

  it("does not use a transport when a token is supplied without one", () => {
    const hubspot = createProviderConnector("hubspot", { accessToken: "fixture" });
    expect(
      (hubspot as unknown as { client: { defaults: { adapter: unknown } } }).client.defaults.adapter
    ).not.toBeTypeOf("function");
  });
});
