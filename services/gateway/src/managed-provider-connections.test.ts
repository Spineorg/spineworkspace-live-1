import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  routeManagedProviders,
  MANAGED_PROVIDER_PATH as BASE,
} from "./managed-provider-connections";
import { getConnectorCatalog } from "./workspace-spine";
import { getSerializableCatalog } from "@spineworkspace/connectors/catalog";

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,role TEXT,status TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
    INSERT INTO tenant_users VALUES('membership-a','person-a','tenant-a','Admin','active'),('membership-b','person-b','tenant-a','member','active');
    INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-b');`);
  raw.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/031_managed_connection_intents.sql", import.meta.url),
      "utf8"
    )
  );
  for (const file of [
    "038_managed_connection_authorizations.sql",
    "044_managed_connection_revocations.sql",
  ])
    raw.exec(readFileSync(new NodeURL(`../../../sql-migrations/d1/${file}`, import.meta.url), "utf8"));
  const db = {
    prepare(query: string) {
      return {
        bind(...values: (string | number | null)[]) {
          return {
            async first() {
              return raw.prepare(query).get(...values) ?? null;
            },
            async all() {
              return { success: true, results: raw.prepare(query).all(...values) };
            },
            async run() {
              return { meta: { changes: Number(raw.prepare(query).run(...values).changes) } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  const actor = {
    actorType: "human" as const,
    tenantId: "tenant-a",
    workspaceId: "workspace-a",
    actorId: "person-a",
  };
  let configurationVersion = `nango-personal-v1:${"a".repeat(64)}`;
  let onBroker = (_action: string) => {};
  let pending = 0;
  let maximum = 0;
  let allProviders = false;
  const calls: Array<{ action: string; body: Record<string, unknown> }> = [];
  const config = {
    environment: "development",
    secret: "gateway-private",
    connector: {
      async fetch(request: Request) {
        expect(request.headers.get("x-iw-gateway-auth")).toBe("gateway-private");
        const action = new URL(request.url).pathname.split("/").pop()!;
        const body = (await request.json()) as Record<string, unknown>;
        calls.push({ action, body });
        if (action === "catalog")
          return Response.json({
            providers: allProviders
              ? (body.providers as string[]).map((id) => ({ id, configurationVersion }))
              : [{ id: "github", configurationVersion }],
          });
        pending++;
        maximum = Math.max(maximum, pending);
        await new Promise((resolve) => setTimeout(resolve, 1));
        onBroker(action);
        pending--;
        return Response.json(
          action === "authorize"
            ? {
                token: "ephemeral-browser-token",
                expiresAt: "2099-01-01T00:00:00Z",
                configurationVersion: body.configurationVersion,
              }
            : {
                state: "authorized",
                configurationVersion: body.configurationVersion,
                credentials: { access_token: "NEVER-PUBLIC" },
              }
        );
      },
    },
  };
  const call = (
    suffix = "",
    options: {
      method?: string;
      body?: unknown;
      authority?: typeof actor;
      runtime?: typeof config;
    } = {}
  ) =>
    routeManagedProviders(
      new Request(`https://gateway.test${BASE}${suffix}`, {
        method: options.method ?? "GET",
        headers: { "content-type": "application/json" },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      }),
      db,
      options.authority ?? actor,
      options.runtime ?? config
    );
  const authorize = () => call("/github/authorize", { method: "POST", body: {} });
  return {
    raw,
    db,
    actor,
    config,
    call,
    authorize,
    calls,
    setOnBroker: (fn: typeof onBroker) => (onBroker = fn),
    changeConfig: () => (configurationVersion = `nango-personal-v1:${"b".repeat(64)}`),
    maximum: () => maximum,
    enableAll: () => (allProviders = true),
  };
}

describe("personal provider intent authority", () => {
  it("stores the exact verified owner/scope and exposes only transient browser authorization", async () => {
    const f = fixture();
    const response = await f.authorize();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      token: "ephemeral-browser-token",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    expect(
      f.raw
        .prepare(
          "SELECT tenant_id,workspace_id,owner_actor_id,provider_key,environment,version FROM managed_connection_intents"
        )
        .get()
    ).toEqual({
      tenant_id: "tenant-a",
      workspace_id: "workspace-a",
      owner_actor_id: "person-a",
      provider_key: "nango:github",
      environment: "development",
      version: 1,
    });
    expect(f.calls.find((call) => call.action === "authorize")?.body).not.toHaveProperty(
      "tenantId"
    );
  });
  it("reads authorization independently and never fabricates intake, execution or persistence", async () => {
    const f = fixture();
    await f.authorize();
    const body = (await (await f.call()).json()) as { accounts: Record<string, unknown>[] };
    expect(body.accounts[0]).toMatchObject({
      providerId: "github",
      state: "authorized",
      connectionScope: "personal",
      authorizationOnly: true,
    });
    expect(JSON.stringify(body)).not.toMatch(
      /NEVER-PUBLIC|ephemeral-browser-token|credentials|ingestible|executable|persistent/
    );
    expect(f.calls.some((call) => call.action === "status")).toBe(true);
  });
  it("isolates another actor, workspace and environment", async () => {
    const f = fixture();
    await f.authorize();
    expect(
      await (await f.call("", { authority: { ...f.actor, actorId: "person-b" } })).json()
    ).toEqual({ accounts: [] });
    expect(
      (await f.call("", { authority: { ...f.actor, workspaceId: "workspace-b" } })).status
    ).toBe(403);
    expect(
      await (await f.call("", { runtime: { ...f.config, environment: "preview" } })).json()
    ).toEqual({ accounts: [] });
  });
  it.each(["membership", "role", "workspace", "version", "disable", "configuration"])(
    "discards an in-flight token after %s changes",
    async (change) => {
      const f = fixture();
      f.setOnBroker((action) => {
        if (action !== "authorize") return;
        if (change === "membership")
          f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='person-a'");
        if (change === "role")
          f.raw.exec("UPDATE tenant_users SET role='guest' WHERE principal_id='person-a'");
        if (change === "workspace")
          f.raw.exec("UPDATE workspaces SET tenant_id='tenant-b' WHERE id='workspace-a'");
        if (change === "version")
          f.raw.exec("UPDATE managed_connection_intents SET version=version+1");
        if (change === "disable")
          f.raw.exec("UPDATE managed_connection_intents SET enabled=0,version=version+1");
        if (change === "configuration") f.changeConfig();
      });
      const response = await f.authorize();
      expect([403, 409]).toContain(response.status);
      expect(await response.text()).not.toContain("ephemeral-browser-token");
    }
  );
  it("removes only Spine access with version CAS and does not call broker deletion", async () => {
    const f = fixture();
    await f.authorize();
    const before = f.calls.length;
    const response = await f.call("/github/disable", { method: "POST", body: { version: 1 } });
    expect(response.status).toBe(200);
    expect(f.calls).toHaveLength(before);
    expect(
      ((await response.json()) as { account: { state: string; version: number } }).account
    ).toMatchObject({ state: "disabled", version: 2 });
    expect((await f.call("/github/disable", { method: "POST", body: { version: 1 } })).status).toBe(
      409
    );
    expect((await f.authorize()).status).toBe(200);
    expect(f.raw.prepare("SELECT version,enabled FROM managed_connection_intents").get()).toEqual({
      version: 3,
      enabled: 1,
    });
  });
  it("does not route unsupported providers or special HubSpot authority through generic OAuth", async () => {
    const f = fixture();
    for (const provider of ["unknown", "hubspot", "openai"])
      expect((await f.call(`/${provider}/authorize`, { method: "POST", body: {} })).status).toBe(
        409
      );
    expect(f.calls).toHaveLength(0);
  });
  it("rejects caller-injected identity fields", async () => {
    const f = fixture();
    expect(
      (await f.call("/github/authorize", { method: "POST", body: { actorId: "foreign" } })).status
    ).toBe(400);
    expect(f.raw.prepare("SELECT count(*) AS count FROM managed_connection_intents").get()).toEqual(
      { count: 0 }
    );
  });
  it("returns the complete marketplace with readiness only from configured owner evidence", async () => {
    const f = fixture();
    const body = (await (
      await getConnectorCatalog({ DB: f.db } as never, undefined, {
        marketplace: true,
        managedProviders: f.config,
      })
    ).json()) as {
      connectors: Array<{ id: string; authorizationReady: boolean; connectionScope: string }>;
      total: number;
      catalogSize: number;
    };
    expect(body.total).toBe(body.catalogSize);
    expect(body.total).toBeGreaterThan(50);
    expect(
      body.connectors.filter((item) => item.authorizationReady).map((item) => item.id)
    ).toEqual(["github"]);
    expect(
      body.connectors.filter((item) => item.id !== "iw-spine-network").every((item) => item.connectionScope === "personal")
    ).toBe(true);
    expect(body.connectors.find((item) => item.id === "iw-spine-network")).toMatchObject({
      name: "Spine Network MCP",
      status: "available",
      authorizationReady: false,
      connectionMethod: "mcp",
      connectionScope: "published",
      providerKey: "iw-spine-network",
      key: "iw-spine-network",
      endpoint: "https://mcp.spineworkspace.com/mcp",
    });
    const localCatalog = (await (
      await getConnectorCatalog(
        { DB: f.db, SPINE_NETWORK_MCP_URL: "http://127.0.0.1:3000/mcp" } as never,
        undefined,
        { marketplace: true, managedProviders: f.config }
      )
    ).json()) as { connectors: Array<{ id: string; endpoint?: string }> };
    expect(localCatalog.connectors.find((item) => item.id === "iw-spine-network")?.endpoint).toBe(
      "http://127.0.0.1:3000/mcp"
    );
    const unavailable = await getConnectorCatalog({ DB: f.db } as never, undefined, {
      marketplace: true,
    });
    expect(unavailable.status).toBe(503);
  });
  it("reports readiness service failures instead of claiming that every tool needs setup, and recovers on refresh", async () => {
    const f = fixture();
    for (const response of [
      Response.json({}, { status: 503 }),
      Response.json({ providers: "invalid" }),
    ]) {
      const unavailable = await getConnectorCatalog({ DB: f.db } as never, undefined, {
        marketplace: true,
        managedProviders: {
          ...f.config,
          connector: { fetch: async () => response } as unknown as Fetcher,
        },
      });
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toEqual({
        error: "Connection availability could not be checked. Refresh to try again.",
      });
    }
    const recovered = await getConnectorCatalog({ DB: f.db } as never, undefined, {
      marketplace: true,
      managedProviders: f.config,
    });
    expect(recovered.status).toBe(200);
    expect(
      (
        (await recovered.json()) as {
          connectors: Array<{ id: string; authorizationReady: boolean }>;
        }
      ).connectors.find((item) => item.id === "github")?.authorizationReady
    ).toBe(true);
    const publicCatalog = await getConnectorCatalog({ DB: f.db } as never);
    expect(publicCatalog.status).toBe(200);
  });
  it("bounds independent account checks to four concurrent broker requests", async () => {
    const f = fixture();
    f.enableAll();
    const ids = getSerializableCatalog()
      .filter((item) => item.authType === "oauth" && !/^hubspot/.test(item.id))
      .slice(0, 7)
      .map((item) => item.id);
    for (const id of ids)
      expect((await f.call(`/${id}/authorize`, { method: "POST", body: {} })).status).toBe(200);
    expect((await f.call()).status).toBe(200);
    expect(f.maximum()).toBe(4);
  });
});

it("serializes concurrent first Connect requests without changing the current intent version", async () => {
  const f = fixture();
  const responses = await Promise.all([f.authorize(), f.authorize()]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  expect(f.calls.filter((call) => call.action === "authorize")).toHaveLength(1);
  expect(f.raw.prepare("SELECT version FROM managed_connection_intents").get()).toEqual({
    version: 1,
  });
  const blocked = responses.find((response) => response.status === 409)!;
  expect(await blocked.json()).toMatchObject({
    error: "connection_authorization_in_progress",
    retryAt: expect.any(String),
  });
  expect((await f.authorize()).status).toBe(409);
  expect(f.calls.filter((call) => call.action === "authorize")).toHaveLength(1);
  expect(
    JSON.stringify(f.raw.prepare("SELECT * FROM managed_connection_authorizations").all())
  ).not.toContain("ephemeral-browser-token");
});
it("keeps an uncertain issuance closed until its durable window expires", async () => {
  const f = fixture();
  let fail = true;
  f.setOnBroker((action) => {
    if (action === "authorize" && fail) throw new Error("lost token acknowledgement");
  });
  expect((await f.authorize()).status).toBe(503);
  fail = false;
  expect((await f.authorize()).status).toBe(409);
  f.raw.prepare("UPDATE managed_connection_authorizations SET expires_at='2020-01-01'").run();
  expect((await f.authorize()).status).toBe(200);
  expect(f.raw.prepare("SELECT version FROM managed_connection_intents").get()).toEqual({
    version: 1,
  });
  expect(f.calls.filter((call) => call.action === "authorize")).toHaveLength(2);
});
it("fails closed before token issuance when the durable authorization schema is absent", async () => {
  const f = fixture();
  f.raw.exec("DROP TABLE managed_connection_authorizations");
  expect((await f.authorize()).status).toBe(503);
  expect(f.calls.filter((call) => call.action === "authorize")).toHaveLength(0);
});
