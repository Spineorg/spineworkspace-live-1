import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../index";
import { configurationVersion } from "../lib/composio";
import { CURRENT_RECORD_FOR_TEST, pseudonymousUser, resetComposioSyncCache } from "./composio-sync";

const ENVIRONMENT = "development";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  connectionId: "composio:intent-1",
  provider: "hubspot",
};

interface Fixture {
  record: { owner_actor_id: string; configuration_version: string | null; version?: number } | null;
  accounts: Record<string, unknown>[];
  account: Record<string, unknown>;
  proxyAnswer: Record<string, unknown>;
}

const binds: unknown[][] = [];
const composioCalls: { method: string; path: string; body: unknown }[] = [];
let fixture: Fixture;

function db() {
  return {
    prepare: () => ({
      bind: (...args: unknown[]) => {
        binds.push(args);
        return { first: async () => fixture.record };
      },
    }),
  } as unknown as D1Database;
}

const env = (overrides: Record<string, unknown> = {}) =>
  ({
    SERVICE_SECRET: "service-test",
    COMPOSIO_API_KEY: "ak_composio_test",
    COMPOSIO_BASE_URL: "https://composio.test/api/v3.1",
    MANAGED_CONNECTION_ENVIRONMENT: ENVIRONMENT,
    EDGE_DB: db(),
    ...overrides,
  }) as unknown as Parameters<typeof worker.fetch>[1];

function send(
  path: string,
  body: unknown,
  overrides: Record<string, unknown> = {},
  secret = "service-test"
) {
  return worker.fetch(
    new Request(`https://connector.test/internal/composio/sync/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-service-secret": secret },
      body: JSON.stringify(body),
    }),
    env(overrides),
    {} as ExecutionContext
  );
}

async function versionFor(toolkit: string, authConfigId: string) {
  return configurationVersion(ENVIRONMENT, toolkit, { authConfigId, scheme: "OAUTH2" });
}

beforeEach(async () => {
  resetComposioSyncCache();
  binds.length = 0;
  composioCalls.length = 0;
  fixture = {
    record: {
      owner_actor_id: "person-1",
      configuration_version: await versionFor("hubspot", "ac_hubspot1"),
      version: 3,
    },
    accounts: [
      {
        id: "ca_1",
        status: "ACTIVE",
        toolkit: { slug: "hubspot" },
        auth_config: { id: "ac_hubspot1" },
      },
    ],
    account: { id: "ca_1", status: "ACTIVE", state: { val: { access_token: "token-fixture" } } },
    proxyAnswer: { status: 200, data: { results: [{ id: "1" }] }, headers: { "x-hubspot": "1" } },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("x-api-key")).toBe("ak_composio_test");
      const url = new URL(typeof input === "string" ? input : input.url);
      const path = url.pathname.replace("/api/v3.1", "");
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      composioCalls.push({ method: init?.method ?? "GET", path: `${path}${url.search}`, body });
      if (path === "/auth_configs") {
        const slug = url.searchParams.get("toolkit_slug");
        return Response.json({
          items: [
            { id: `ac_${slug}1`, status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug } },
          ],
        });
      }
      if (path === "/connected_accounts") return Response.json({ items: fixture.accounts });
      if (path.startsWith("/connected_accounts/")) return Response.json(fixture.account);
      if (path === "/tools/execute/proxy") return Response.json(fixture.proxyAnswer);
      return new Response("unexpected", { status: 500 });
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("composio sync binding", () => {
  it("requires the service secret", async () => {
    expect((await send("binding", scope, {}, "wrong")).status).toBe(401);
    expect((await send("binding", scope, { SERVICE_SECRET: "" })).status).toBe(401);
    expect(composioCalls).toHaveLength(0);
  });

  it("refuses a connection that is not the caller's current record", async () => {
    fixture.record = null;
    const response = await send("binding", scope);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "sync_binding_denied" });
    expect(binds[0]).toEqual([
      "intent-1",
      "tenant-a",
      "workspace-a",
      "composio:hubspot",
      ENVIRONMENT,
    ]);
    expect(composioCalls).toHaveLength(0);
  });

  it("answers proxy mode for an adapter-backed provider without any credential", async () => {
    const response = await send("binding", scope);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ mode: "proxy", metadata: {} });
    const user = await pseudonymousUser(ENVIRONMENT, "tenant-a", "workspace-a", "person-1");
    const list = composioCalls.find((call) => call.path.startsWith("/connected_accounts?"));
    expect(new URLSearchParams(list!.path.split("?")[1]).get("user_ids")).toBe(user);
  });

  it("answers token mode with a short-lived token for other providers", async () => {
    fixture.record!.configuration_version = await versionFor("github", "ac_github1");
    fixture.accounts = [
      {
        id: "ca_1",
        status: "ACTIVE",
        toolkit: { slug: "github" },
        auth_config: { id: "ac_github1" },
      },
    ];
    const response = await send("binding", { ...scope, provider: "github" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      mode: "token",
      metadata: {},
      accessToken: "token-fixture",
    });
  });

  it("fails closed when Composio returns no usable token", async () => {
    fixture.record!.configuration_version = await versionFor("github", "ac_github1");
    fixture.accounts = [
      {
        id: "ca_1",
        status: "ACTIVE",
        toolkit: { slug: "github" },
        auth_config: { id: "ac_github1" },
      },
    ];
    fixture.account = { id: "ca_1", status: "ACTIVE", state: { val: { access_token: "abcd..." } } };
    const response = await send("binding", { ...scope, provider: "github" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "token_unavailable" });
  });

  it("asks for reauthorization when the auth config changed since the person connected", async () => {
    fixture.record!.configuration_version = "composio-personal-v1:" + "0".repeat(64);
    expect(await (await send("binding", scope)).json()).toEqual({
      error: "reauthorization_required",
    });
  });

  it("reports not connected when Composio has no active account", async () => {
    fixture.accounts = [];
    expect(await (await send("binding", scope)).json()).toEqual({ error: "not_connected" });
  });

  it("is unavailable without the Composio key", async () => {
    expect((await send("binding", scope, { COMPOSIO_API_KEY: "" })).status).toBe(503);
  });
});

describe("composio sync proxy", () => {
  const request = {
    method: "POST",
    url: "https://api.hubapi.com/crm/v3/objects/contacts/search?archived=false",
    headers: { "content-type": "application/json", authorization: "Bearer leak", cookie: "x" },
    body: { limit: 1 },
  };

  it("executes the provider request through Composio with the account's credential", async () => {
    const response = await send("proxy", { ...scope, request });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(fixture.proxyAnswer);
    const call = composioCalls.find((item) => item.path === "/tools/execute/proxy");
    expect(call?.body).toEqual({
      connected_account_id: "ca_1",
      endpoint: request.url,
      method: "POST",
      body: { limit: 1 },
      parameters: [{ name: "content-type", value: "application/json", type: "header" }],
    });
  });

  describe("a cached binding never outlives Spine's authorization", () => {
    const proxied = () => composioCalls.filter((item) => item.path === "/tools/execute/proxy").length;
    const lookups = () => composioCalls.filter((item) => item.path.startsWith("/connected_accounts")).length;

    it("reuses the Composio lookup only while the same intent version stays enabled", async () => {
      expect((await send("proxy", { ...scope, request })).status).toBe(200);
      const first = lookups();
      expect((await send("proxy", { ...scope, request })).status).toBe(200);
      // Cached: no new account lookup, but Spine's record was read again for the second dispatch.
      expect(lookups()).toBe(first);
      expect(binds.length).toBe(2);
      expect(proxied()).toBe(2);
    });

    it("refuses the next dispatch once revocation begins, even with a fresh cached binding", async () => {
      expect((await send("proxy", { ...scope, request })).status).toBe(200);
      // Revocation began: the Gateway's single write disabled the intent, so D1 no longer
      // returns it as the caller's current enabled record.
      fixture.record = null;
      const refused = await send("proxy", { ...scope, request });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ error: "sync_binding_denied" });
      expect(proxied()).toBe(1);
      // And the binding is gone: restoring a row with a new version resolves from scratch.
      fixture.record = { owner_actor_id: "person-1", configuration_version: await versionFor("hubspot", "ac_hubspot1"), version: 5 };
      const before = lookups();
      expect((await send("proxy", { ...scope, request })).status).toBe(200);
      expect(lookups()).toBeGreaterThan(before);
    });

    it("re-resolves when the intent version moved, even if a new enabled record exists", async () => {
      expect((await send("proxy", { ...scope, request })).status).toBe(200);
      const before = lookups();
      fixture.record = { ...fixture.record!, version: 4 };
      fixture.accounts = [];
      const answer = await send("proxy", { ...scope, request });
      // The cached account from version 3 is not reused for version 4.
      expect(answer.status).toBe(409);
      expect(await answer.json()).toEqual({ error: "not_connected" });
      expect(lookups()).toBeGreaterThan(before);
      expect(proxied()).toBe(1);
    });

    it("only an enabled record authorizes: the per-dispatch query requires enabled = 1", () => {
      // The Gateway's revocation write sets enabled = 0 in the same statement that moves the
      // version, so this predicate is what closes execution the moment revocation begins.
      expect(CURRENT_RECORD_FOR_TEST).toMatch(/enabled = 1/);
      expect(CURRENT_RECORD_FOR_TEST).toMatch(/SELECT owner_actor_id, configuration_version, version /);
    });
  });

  it("never proxies to a host outside the provider's API", async () => {
    for (const url of [
      "https://evil.example/crm/v3/objects/contacts",
      "http://api.hubapi.com/crm/v3/objects/contacts",
      "https://user:pass@api.hubapi.com/x",
    ]) {
      const response = await send("proxy", { ...scope, request: { ...request, url } });
      expect(response.status, url).toBe(403);
    }
    expect(composioCalls.some((item) => item.path === "/tools/execute/proxy")).toBe(false);
  });

  it("pins tenant-scoped hosts to the account's own settings", async () => {
    fixture.record!.configuration_version = await versionFor("zendesk", "ac_zendesk1");
    fixture.accounts = [
      {
        id: "ca_1",
        status: "ACTIVE",
        toolkit: { slug: "zendesk" },
        auth_config: { id: "ac_zendesk1" },
      },
    ];
    fixture.account = { id: "ca_1", status: "ACTIVE", state: { val: { subdomain: "acme" } } };
    const zendesk = { ...scope, provider: "zendesk" };
    const own = await send("proxy", {
      ...zendesk,
      request: { ...request, url: "https://acme.zendesk.com/api/v2/tickets" },
    });
    expect(own.status).toBe(200);
    const other = await send("proxy", {
      ...zendesk,
      request: { ...request, url: "https://other.zendesk.com/api/v2/tickets" },
    });
    expect(other.status).toBe(403);
  });

  it("does not proxy for token-mode providers", async () => {
    fixture.record!.configuration_version = await versionFor("github", "ac_github1");
    fixture.accounts = [
      {
        id: "ca_1",
        status: "ACTIVE",
        toolkit: { slug: "github" },
        auth_config: { id: "ac_github1" },
      },
    ];
    const response = await send("proxy", {
      ...scope,
      provider: "github",
      request: { ...request, url: "https://api.github.com/user" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "proxy_not_supported" });
  });

  it("rejects malformed requests", async () => {
    expect(
      (await send("proxy", { ...scope, request: { ...request, method: "TRACE" } })).status
    ).toBe(400);
    expect(
      (await send("proxy", { ...scope, connectionId: "nango:hubspot:tenant-a", request })).status
    ).toBe(400);
  });
});

describe("pseudonymous user", () => {
  it("derives the user exactly as the Gateway does", async () => {
    const { readFileSync } = await import("node:fs");
    const gateway = readFileSync(
      new URL("../../../gateway/src/managed-provider-connections.ts", import.meta.url),
      "utf8"
    );
    expect(gateway).toContain(
      'JSON.stringify(["sw1", environment, actor.tenantId, actor.workspaceId, actor.actorId])'
    );
    expect(gateway).toContain(".slice(0, 40)}`");
    expect(await pseudonymousUser("development", "t", "w", "p")).toMatch(/^sw1_[a-f0-9]{40}$/);
  });
});
