import { afterEach, expect, it, vi } from "vitest";
import worker from "../index";

const subject = "12345678-1234-4123-8123-123456789abc";
const tags = { end_user_id: subject, spine_connection_mode: "personal", spine_intent_version: "3" };
const env = {
  GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-fixture",
  HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID: "hubspot-personal-test",
  NANGO_SECRET_KEY: "broker-fixture",
  NANGO_BASE_URL: "https://nango.fixture",
} as unknown as Parameters<typeof worker.fetch>[1];

function call(
  action: "authorize" | "status",
  auth = "gateway-fixture",
  body = { subject, version: 3 } as Record<string, unknown>,
  bindings = env
) {
  return worker.fetch(new Request(`https://connector.test/internal/nango/personal/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-iw-gateway-auth": auth },
    body: JSON.stringify(body),
  }), bindings, {} as ExecutionContext);
}

afterEach(() => vi.unstubAllGlobals());

it("mints the token for one provider and one opaque owner and version", async () => {
  const fetcher = vi.fn(async (url: string) => Response.json(new URL(url).pathname === "/connections"
    ? { connections: [] }
    : { data: { token: "short-session", expires_at: "2099-01-01T00:00:00Z", ignored: "broker-private" } }));
  vi.stubGlobal("fetch", fetcher);
  const response = await call("authorize");
  expect(await response.json()).toEqual({ token: "short-session", expiresAt: "2099-01-01T00:00:00Z" });
  expect(fetcher).toHaveBeenCalledWith("https://nango.fixture/connect/sessions", expect.objectContaining({
    body: JSON.stringify({ allowed_integrations: ["hubspot-personal-test"], tags }),
    redirect: "manual",
  }));
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("reconnects the exact owned connection and independently reads its renewed status", async () => {
  let errors: unknown[] = [{ type: "auth" }];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (new URL(url).pathname === "/connections") return Response.json({ connections: [{
      connection_id: "private-existing-connection", provider_config_key: "hubspot-personal-test",
      provider: "hubspot", tags, errors,
    }] });
    expect(url).toBe("https://nango.fixture/connect/sessions/reconnect");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(JSON.parse(String(init?.body))).toEqual({
      connection_id: "private-existing-connection", integration_id: "hubspot-personal-test", tags,
    });
    return Response.json({ data: { token: "fixture-reconnect-session", expires_at: "2099-01-01T00:00:00Z" } });
  });
  vi.stubGlobal("fetch", fetcher);
  expect(await (await call("status")).json()).toEqual({ state: "reauthorization_required" });
  expect(await (await call("authorize")).json()).toEqual({ token: "fixture-reconnect-session", expiresAt: "2099-01-01T00:00:00Z" });
  expect(await (await call("status")).json()).toEqual({ state: "reauthorization_required" });
  // Only the provider's later credential update changes the independent readback.
  errors = [];
  expect(await (await call("status")).json()).toEqual({ state: "authorized" });
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it.each([
  { tags: { ...tags, end_user_id: "other-owner" } },
  { tags: { ...tags, spine_intent_version: "2" } },
  { tags: { ...tags, spine_connection_mode: "workspace" } },
  { provider_config_key: "another-integration" },
  { provider: "another-provider" },
])("does not reconnect a broker record outside the exact owner configuration: %j", async (override) => {
  const fetcher = vi.fn(async () => Response.json({ connections: [{
    connection_id: "private-existing-connection", provider_config_key: "hubspot-personal-test",
    provider: "hubspot", tags, errors: [], ...override,
  }] }));
  vi.stubGlobal("fetch", fetcher);
  const response = await call("authorize");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "personal_hubspot_connection_unavailable" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("does not choose between ambiguous owned connections or mint another one", async () => {
  const record = { provider_config_key: "hubspot-personal-test", provider: "hubspot", tags, errors: [] };
  const fetcher = vi.fn(async () => Response.json({ connections: [
    { ...record, connection_id: "first" }, { ...record, connection_id: "second" },
  ] }));
  vi.stubGlobal("fetch", fetcher);
  const response = await call("authorize");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "personal_hubspot_connection_unavailable" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("never creates a replacement when broker ownership lookup fails", async () => {
  const fetcher = vi.fn(async () => new Response("private-broker-error", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  const response = await call("authorize");
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "personal_hubspot_unavailable" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("rejects a caller-selected connection identifier before contacting Nango", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await call("authorize", "gateway-fixture", {
    subject, version: 3, connectionId: "another-users-connection",
  })).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["unavailable", "missing_token", "expired"])("denies a %s reconnect session without creating a replacement", async (failure) => {
  const fetcher = vi.fn(async (url: string) => {
    if (new URL(url).pathname === "/connections") return Response.json({ connections: [{
      connection_id: "private-existing-connection", provider_config_key: "hubspot-personal-test",
      provider: "hubspot", tags, errors: [{ type: "auth" }],
    }] });
    if (failure === "unavailable") return new Response("private-provider-detail", { status: 503 });
    return Response.json({ data: failure === "missing_token" ? {} : {
      token: "expired-private-token", expires_at: "2000-01-01T00:00:00Z",
    } });
  });
  vi.stubGlobal("fetch", fetcher);
  const response = await call("authorize");
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "personal_hubspot_unavailable" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe("https://nango.fixture/connect/sessions/reconnect");
});

it("rejects callers outside the Gateway trust boundary", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await call("authorize", "forged")).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

it("reports authorization for one matching error-free broker connection without exposing its ID", async () => {
  const fetcher = vi.fn(async () => Response.json({ connections: [{
    connection_id: "provider-private-id", provider_config_key: "hubspot-personal-test",
    provider: "hubspot", tags, errors: [],
  }] }));
  vi.stubGlobal("fetch", fetcher);
  const response = await call("status");
  expect(await response.json()).toEqual({ state: "authorized" });
  const [url, options] = (fetcher.mock.calls as unknown[][])[0];
  expect(options).toMatchObject({ redirect: "manual" });
  expect(new URL(String(url)).searchParams.get("tags[end_user_id]")).toBe(subject);
  expect(new URL(String(url)).searchParams.get("tags[spine_intent_version]")).toBe("3");
});

it("withholds authorization for broker results with a different owner or version", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ connections: [{
    connection_id: "wrong", provider_config_key: "hubspot-personal-test",
    provider: "hubspot", tags: { ...tags, spine_intent_version: "2" }, errors: [],
  }] })));
  expect(await (await call("status")).json()).toEqual({ state: "unavailable" });
});

it("checks configuration for a first-time user without making a broker request", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(await (await call("status", "gateway-fixture", {})).json()).toEqual({ state: "not_connected" });
  expect((await call("status", "gateway-fixture", {}, {
    ...env, HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID: "hubspot",
  })).status).toBe(503);
  expect((await call("authorize", "gateway-fixture", {})).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

it("withholds an ambiguous broker result even when both connections have matching tags", async () => {
  const match = { provider_config_key: "hubspot-personal-test", provider: "hubspot", tags, errors: [] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ connections: [
    { ...match, connection_id: "first" },
    { ...match, connection_id: "second" },
  ] })));
  expect(await (await call("status")).json()).toEqual({ state: "unavailable" });
});

it.each(["session", "disconnect"])("reserves the personal integration from the legacy %s route", async (action) => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const response = await worker.fetch(new Request(`https://connector.test/internal/nango/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-tenant-id": "tenant-fixture" },
    body: JSON.stringify({ integration_id: "hubspot-personal-test" }),
  }), env, {} as ExecutionContext);
  expect(await response.json()).toEqual({ error: "personal_connection_required" });
  expect(response.status).toBe(409);
  expect(fetcher).not.toHaveBeenCalled();
});
