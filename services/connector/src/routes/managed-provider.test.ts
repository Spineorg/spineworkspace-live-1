import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../index";

const env = {
  GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-test",
  NANGO_SECRET_KEY: "nango-secret",
  NANGO_BASE_URL: "https://broker.test",
  MANAGED_CONNECTION_ENVIRONMENT: "development",
} as unknown as Parameters<typeof worker.fetch>[1];
const subject = "12345678-1234-4123-8123-123456789abc";
function send(action: string, body: unknown, secret = "gateway-test") {
  return worker.fetch(
    new Request(`https://connector.test/internal/nango/managed/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-iw-gateway-auth": secret },
      body: JSON.stringify(body),
    }),
    env,
    {} as ExecutionContext
  );
}
function fixture() {
  let configured = true;
  let updated = "2026-01-01T00:00:00Z";
  let mode = "OAUTH2";
  let tags: Record<string, string> = {};
  let records: unknown[] | undefined;
  let onAuthorize = () => {};
  const fetcher = vi.fn(async (input: string | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe("manual");
    const url = new URL(typeof input === "string" ? input : input.url);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer nango-secret");
    if (url.pathname === "/integrations")
      return Response.json({
        data: [
          {
            unique_key: "github",
            provider: "github",
            updated_at: updated,
            missing_fields: configured ? [] : ["oauth_client_secret"],
            credentials: { client_secret: "NEVER-RETURN" },
          },
        ],
      });
    if (url.pathname === "/providers")
      return Response.json({ data: [{ name: "github", auth_mode: mode }] });
    if (["/connect/sessions", "/connect/sessions/reconnect"].includes(url.pathname)) {
      const body = JSON.parse(String(init?.body));
      if (url.pathname.endsWith("/reconnect")) {
        expect(body.integration_id).toBe("github");
        expect(body.connection_id).toBe("private-broker-account");
      } else expect(body.allowed_integrations).toEqual(["github"]);
      expect(body.end_user).toBeUndefined();
      tags = body.tags;
      onAuthorize();
      return Response.json({
        data: {
          token: "short-connect-token",
          expires_at: "2099-01-01T00:00:00Z",
          access_token: "NEVER-RETURN",
        },
      });
    }
    if (url.pathname === "/connections") {
      expect(url.searchParams.get("limit")).toBe("2");
      for (const [key, value] of Object.entries(tags))
        expect(url.searchParams.get(`tags[${key}]`)).toBe(value);
      return Response.json({
        connections:
          records ??
          (Object.keys(tags).length
            ? [
                {
                  connection_id: "private-broker-account",
                  provider_config_key: "github",
                  provider: "github",
                  tags,
                  errors: [],
                  credentials: { access_token: "NEVER-RETURN" },
                },
              ]
            : []),
      });
    }
    throw new Error("unexpected broker request");
  });
  vi.stubGlobal("fetch", fetcher);
  async function owner() {
    const response = await send("catalog", { providers: ["github"], environment: "development" });
    const body = (await response.json()) as { providers: Array<{ configurationVersion: string }> };
    return {
      providerId: "github",
      environment: "development",
      subject,
      version: 3,
      configurationVersion: body.providers[0].configurationVersion,
    };
  }
  return {
    fetcher,
    owner,
    setConfigured: (v: boolean) => (configured = v),
    setMode: (v: string) => (mode = v),
    setRecords: (v: unknown[]) => (records = v),
    onAuthorize: (fn: () => void) => (onAuthorize = fn),
    changeConfig: () => (updated = "2026-02-01T00:00:00Z"),
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("generic personal provider broker boundary", () => {
  it("requires the private Gateway assertion before broker I/O", async () => {
    const f = fixture();
    expect(
      (await send("catalog", { providers: ["github"], environment: "development" }, "forged"))
        .status
    ).toBe(403);
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("rejects broker redirects without following or exposing their destination", async () => {
    const fetcher = vi.fn(async (_input: string | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      return new Response(null, {
        status: 302,
        headers: { location: "https://untrusted.example/private" },
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await send("catalog", { providers: ["github"], environment: "development" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "personal_provider_unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      fetcher.mock.calls.every(([url]) => String(url).startsWith("https://broker.test/"))
    ).toBe(true);
  });
  it("requires both configured credentials and a real OAuth provider definition", async () => {
    const f = fixture();
    for (const mode of ["API_KEY", "APP", "NONE"]) {
      f.setMode(mode);
      expect(
        await (await send("catalog", { providers: ["github"], environment: "development" })).json()
      ).toEqual({ providers: [{ id: "github" }] });
    }
    f.setMode("OAUTH2");
    f.setConfigured(false);
    expect(
      await (await send("catalog", { providers: ["github"], environment: "development" })).json()
    ).toEqual({ providers: [{ id: "github" }] });
  });
  it("mints only a transient token bound to opaque intent, version, configuration and environment", async () => {
    const f = fixture();
    const owner = await f.owner();
    const response = await send("authorize", owner);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toMatch(/NEVER-RETURN|client_secret|access_token|private-broker-account/);
    expect(JSON.parse(text)).toEqual({
      token: "short-connect-token",
      expiresAt: "2099-01-01T00:00:00Z",
      configurationVersion: owner.configurationVersion,
    });
    const call = f.fetcher.mock.calls.find(([url]) => String(url).endsWith("/connect/sessions"));
    expect(JSON.parse(String(call?.[1]?.body)).tags).toEqual({
      end_user_id: subject,
      spine_connection_mode: "personal",
      spine_intent_version: "3",
      spine_configuration: owner.configurationVersion,
      spine_environment: "development",
    });
  });
  it("independently confirms exact matching broker ownership without exposing the connection", async () => {
    const f = fixture();
    const owner = await f.owner();
    await send("authorize", owner);
    expect(await (await send("status", owner)).json()).toEqual({
      state: "authorized",
      configurationVersion: owner.configurationVersion,
    });
  });
  it("rejects environment and configuration swaps", async () => {
    const f = fixture();
    const owner = await f.owner();
    expect((await send("authorize", { ...owner, environment: "production" })).status).toBe(409);
    f.changeConfig();
    expect((await send("authorize", owner)).status).toBe(409);
  });
  it("discards a token if configuration changes while broker authorization runs", async () => {
    const f = fixture();
    const owner = await f.owner();
    f.onAuthorize(f.changeConfig);
    const response = await send("authorize", owner);
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("short-connect-token");
  });
  it("invalidates an intent when the provider's OAuth definition changes", async () => {
    const f = fixture();
    const owner = await f.owner();
    f.setMode("OAUTH1");
    expect((await send("authorize", owner)).status).toBe(409);
  });
  it.each(["wrong-tags", "ambiguous"])("withholds %s broker results", async (variant) => {
    const f = fixture();
    const owner = await f.owner();
    await send("authorize", owner);
    const row = {
      connection_id: "private",
      provider_config_key: "github",
      provider: "github",
      tags: {},
      errors: [],
    };
    f.setRecords(variant === "ambiguous" ? [row, row] : [row]);
    expect(((await (await send("status", owner)).json()) as { state: string }).state).toBe(
      "unavailable"
    );
  });
  it("resolves the onedrive catalog id to the configured one-drive OAuth provider", async () => {
    const fetcher = vi.fn(async (input: string | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname === "/integrations")
        return Response.json({
          data: [
            {
              unique_key: "one-drive",
              provider: "one-drive",
              updated_at: "2026-01-01T00:00:00Z",
              missing_fields: [],
            },
          ],
        });
      if (url.pathname === "/providers")
        return Response.json({ data: [{ name: "one-drive", auth_mode: "OAUTH2" }] });
      throw new Error("unexpected broker request");
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await send("catalog", {
      providers: ["onedrive"],
      environment: "development",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      providers: Array<{ id: string; integrationId: string; provider: string; configurationVersion: string }>;
    };
    expect(body.providers).toHaveLength(1);
    expect(body.providers[0]).toMatchObject({
      id: "onedrive",
      integrationId: "one-drive",
      provider: "one-drive",
    });
    expect(body.providers[0].configurationVersion).toMatch(/^nango-personal-v1:[a-f0-9]{64}$/);
  });
  it("keeps special HubSpot ownership out of generic authorization", async () => {
    fixture();
    expect(
      await (await send("catalog", { providers: ["hubspot"], environment: "development" })).json()
    ).toEqual({ providers: [{ id: "hubspot" }] });
  });
});
it("reconnects the exact existing current-intent account without creating a duplicate", async () => {
  const f = fixture(),
    owner = await f.owner();
  expect((await send("authorize", owner)).status).toBe(200);
  expect((await send("authorize", owner)).status).toBe(200);
  expect(
    f.fetcher.mock.calls.filter(([url]) => new URL(String(url)).pathname === "/connect/sessions")
  ).toHaveLength(1);
  expect(
    f.fetcher.mock.calls.filter(
      ([url]) => new URL(String(url)).pathname === "/connect/sessions/reconnect"
    )
  ).toHaveLength(1);
  expect(await (await send("status", owner)).json()).toMatchObject({ state: "authorized" });
});
it("does not mint any session when lookup finds an ambiguous or foreign account", async () => {
  const f = fixture(),
    owner = await f.owner();
  f.setRecords([
    {
      connection_id: "foreign",
      provider_config_key: "github",
      provider: "github",
      tags: { end_user_id: "another-user" },
      errors: [],
    },
  ]);
  expect((await send("authorize", owner)).status).toBe(409);
  expect(
    f.fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname.startsWith("/connect/"))
  ).toBe(false);
});
