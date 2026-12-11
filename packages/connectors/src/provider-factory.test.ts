/**
 * Provider Factory certification tests — the bounded wiring proof for
 * ADR-2026-09-28-02: one CRM adapter (hubspot) and one support adapter
 * (front) constructed from a connection binding and exercised through
 * universalSync → normalized, source-provenanced, account-linked entities.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("axios", () => {
  const client = {
    get: vi.fn(),
    post: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  };
  return {
    default: { create: vi.fn(() => client) },
    create: vi.fn(() => client),
    __client: client,
  };
});

import axios from "axios";
import { createProviderConnector, ConnectorBindingError, hasProviderAdapter } from "./provider-factory";
import { universalSync } from "./sync-adapters";

const client = vi.mocked(axios.create)() as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

const HUBSPOT_CONTACT = {
  id: "c-1",
  properties: { firstname: "Ada", lastname: "Lovelace", email: "ada@acme.example", company: "Acme" },
};
const HUBSPOT_COMPANY = {
  id: "a-1",
  properties: { name: "Acme Corp", domain: "acme.example", annualrevenue: "1200000" },
};
const HUBSPOT_DEAL = {
  id: "d-1",
  properties: { dealname: "Acme Renewal", amount: "48000", dealstage: "contractsent", closedate: "2026-11-01" },
};
const FRONT_CONVERSATION = { id: "cnv_1", subject: "Renewal risk — champion left", status: "open" };
const FRONT_CONTACT = { id: "ctc_1", name: "Grace Hopper", handle: "grace@acme.example" };

function mockHubSpot() {
  client.post.mockResolvedValue({ data: { results: [] } });
  client.get.mockImplementation((url: string) => {
    if (url.includes("contacts")) return Promise.resolve({ data: { results: [HUBSPOT_CONTACT], paging: {} } });
    if (url.includes("companies")) return Promise.resolve({ data: { results: [HUBSPOT_COMPANY], paging: {} } });
    if (url.includes("deals")) return Promise.resolve({ data: { results: [HUBSPOT_DEAL], paging: {} } });
    return Promise.resolve({ data: { results: [] } });
  });
}

function mockFront() {
  client.get.mockImplementation((url: string) => {
    if (url === "/conversations")
      return Promise.resolve({ data: { _results: [FRONT_CONVERSATION], _pagination: {} } });
    if (url === "/contacts")
      return Promise.resolve({ data: { _results: [FRONT_CONTACT], _pagination: {} } });
    return Promise.resolve({ data: { _results: [] } });
  });
}

describe("createProviderConnector", () => {
  it("registers the crm and support classes", () => {
    expect(hasProviderAdapter("hubspot")).toBe(true);
    expect(hasProviderAdapter("front")).toBe(true);
    expect(hasProviderAdapter("zendesk")).toBe(true);
    expect(hasProviderAdapter("github")).toBe(false); // keeps loader method surface
  });

  it("returns null for providers outside the adapter catalog", () => {
    expect(createProviderConnector("google-drive", { accessToken: "t" })).toBeNull();
  });

  it("fails closed when required binding is missing", () => {
    expect(() => createProviderConnector("zendesk", { accessToken: "t", metadata: {} })).toThrow(
      ConnectorBindingError
    );
    try {
      createProviderConnector("zendesk", { accessToken: "t", metadata: {} });
    } catch (e) {
      expect((e as ConnectorBindingError).missing).toEqual(
        expect.arrayContaining(["subdomain", "email"])
      );
    }
  });

  it("fails closed when salesforce lacks instance_url (never targets the placeholder org)", () => {
    expect(() => createProviderConnector("salesforce", { accessToken: "t" })).toThrow(
      ConnectorBindingError
    );
  });

  it.each(["pipedrive", "freshsales", "close"])(
    "fails closed for %s with no token and no alternate credential",
    (provider) => {
      expect(() => createProviderConnector(provider, { accessToken: null, metadata: {} })).toThrow(
        ConnectorBindingError
      );
    }
  );

  it.each([
    ["pipedrive", { api_token: "pd-key" }],
    ["freshsales", { api_key: "fs-key" }],
    ["close", { api_key: "cl-key" }],
  ])("constructs %s from its metadata credential alternate", (provider, metadata) => {
    expect(createProviderConnector(provider, { metadata })).not.toBeNull();
  });

  it.each([
    ["zendesk", { subdomain: "acme", email: "ops@acme.example" }],
    ["freshdesk", { domain: "acme.freshdesk.com" }],
    ["freshworks", { domain: "acme.freshworks.com" }],
  ])(
    "constructs %s when the OAuth token satisfies the credential requirement",
    (provider, metadata) => {
      expect(
        createProviderConnector(provider, { accessToken: "oauth-token", metadata })
      ).not.toBeNull();
    }
  );
});

describe("CRM certification — hubspot fetch → normalized entities", () => {
  it("produces contact, account and deal entities with source provenance", async () => {
    mockHubSpot();
    const connector = createProviderConnector("hubspot", { accessToken: "hs-token" });
    expect(connector).not.toBeNull();

    const result = await universalSync("hubspot", connector, { phase: "creamy" });
    const types = result.entities.map((e) => e.entity_type);

    expect(types).toContain("contact");
    expect(types).toContain("account"); // account anchor — renewal-risk spine linkage
    expect(types).toContain("deal");
    expect(result.entities.every((e) => e.source === "hubspot")).toBe(true);
    expect(result.entities.every((e) => e.source_id.length > 0)).toBe(true);

    const account = result.entities.find((e) => e.entity_type === "account")!;
    expect(account.data.domain).toBe("acme.example");
    const deal = result.entities.find((e) => e.entity_type === "deal")!;
    expect(deal.data.deal_name).toBe("Acme Renewal");
  });

  it("honors entityType scoping", async () => {
    mockHubSpot();
    const connector = createProviderConnector("hubspot", { accessToken: "hs-token" })!;
    const result = await universalSync("hubspot", connector, { entityType: "account" });
    expect(result.entities.every((e) => e.entity_type === "account")).toBe(true);
  });
});

describe("Support certification — front fetch → normalized entities", () => {
  it("produces ticket and contact entities with source provenance", async () => {
    mockFront();
    const connector = createProviderConnector("front", { accessToken: "front-token" });
    expect(connector).not.toBeNull();

    const result = await universalSync("front", connector, { phase: "creamy" });
    const types = result.entities.map((e) => e.entity_type);

    expect(types).toContain("ticket");
    expect(types).toContain("contact");
    expect(result.entities.every((e) => e.source === "front")).toBe(true);

    const ticket = result.entities.find((e) => e.entity_type === "ticket")!;
    expect(ticket.name).toContain("Renewal risk");
  });
});

describe("metadata-driven binding", () => {
  it("constructs zendesk from connection metadata", () => {
    const connector = createProviderConnector("zendesk", {
      metadata: { subdomain: "acme", email: "ops@acme.example", api_token: "zd-token" },
    });
    expect(connector?.getMetadata().id).toBe("zendesk");
  });

  it("constructs salesforce from metadata instance_url", () => {
    const connector = createProviderConnector("salesforce", {
      accessToken: "sf-token",
      metadata: { instance_url: "https://acme.my.salesforce.com", organization_id: "00D123" },
    });
    expect(connector?.getMetadata().id).toBe("salesforce");
  });
});
