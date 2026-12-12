import { HubSpotConnector } from "@spineworkspace/connectors";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import worker from "./index";
import type { Env } from "./types";
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function fixture() {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  // Use the edge connection table's actual constraints, then its authorization axis.
  for (const migration of [
    "017_tenant_connections_single_home.sql",
    "014_connection_binding_authorization_status.sql",
  ]) {
    sql.exec(
      readFileSync(new URL(`../../../sql-migrations/d1/${migration}`, import.meta.url), "utf8")
    );
  }
  sql.exec(readFileSync(new URL("../../tenants/migrations/0006_connectors.sql", import.meta.url), "utf8"));
  sql.exec(`CREATE TABLE workspaces(id TEXT,tenant_id TEXT); INSERT INTO workspaces VALUES('workspace-a','tenant-a');
    CREATE TABLE tenant_spine_config(tenant_id TEXT,connector_configs TEXT,allowed_entity_types TEXT,connected_connectors TEXT,updated_at TEXT);
    INSERT INTO tenant_spine_config VALUES('tenant-a','{}','["account"]','[]','');`);
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          if (args.includes(undefined)) throw new Error("D1 rejects undefined");
          values = args;
          return this;
        },
        async run() {
          sql.prepare(query).run(...(values as never[]));
          return { success: true };
        },
        async all() {
          return { results: sql.prepare(query).all(...(values as never[])) };
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) || null;
        },
      };
    },
  };
  const sync = vi.fn(),
    enqueue = vi.fn();
  const env = {
    EDGE_DB: db,
    NANGO_WEBHOOK_SECRET: "fixture-signing-key",
    NANGO_SECRET_KEY: "fixture-broker",
    NANGO_BASE_URL: "https://nango.test",
    CONNECTOR_SYNC: { fetch: sync },
    PIPELINE_QUEUE: { send: enqueue },
  } as unknown as Env;
  const confirm = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    return Response.json({
      connection_id: url.pathname.split("/").at(-1),
      provider_config_key: url.searchParams.get("provider_config_key"),
      credentials: { type: "OAUTH2", access_token: "fixture-access", scopes: ["read"] },
    });
  });
  vi.stubGlobal("fetch", confirm);
  const request = (
    type = "auth",
    signature = true,
    tenantId = "tenant-a",
    provider = "hubspot",
    success = true,
    tags?: Record<string, string>
  ) => {
    const body = JSON.stringify({
      type,
      success,
      operation: "creation",
      connectionId: tenantId,
      providerConfigKey: provider,
      tags,
    });
    return new Request("https://loader/nango/webhook", {
      method: "POST",
      body,
      headers: {
        "x-nango-signature": signature
          ? createHmac("sha256", "fixture-signing-key").update(body).digest("hex")
          : "invalid",
      },
    });
  };
  return { sql, env, sync, enqueue, request, confirm };
}
it("registers a signed connection once with workspace authority, without a parallel unbound extraction", async () => {
  const f = fixture();
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  const firstProjection = f.sql.prepare("SELECT id FROM connectors").get();
  f.sql.exec("UPDATE tenant_connections SET updated_at='2026-10-01T00:00:00Z'");
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  expect(f.sql.prepare("SELECT id FROM connectors").all()).toEqual([firstProjection]);
  expect(f.sql.prepare("SELECT updated_at FROM tenant_connections").get()).toMatchObject({
    updated_at: "2026-10-01T00:00:00Z",
  });
  expect(
    f.sql
      .prepare("SELECT id,workspace_id,authorization_status,owner_actor_id FROM tenant_connections")
      .all()
  ).toEqual([
    {
      id: "nango:hubspot:tenant-a",
      workspace_id: "workspace-a",
      authorization_status: "active",
      owner_actor_id: null,
    },
  ]);
  expect(f.sync).not.toHaveBeenCalled();
  expect(f.enqueue).not.toHaveBeenCalled();
});
it("does not promote a personal HubSpot webhook into a workspace-wide binding", async () => {
  const f = fixture();
  const response = await worker.fetch(f.request("auth", true, "tenant-a", "hubspot", true, {
    end_user_id: "personal-subject", spine_connection_mode: "personal",
  }), f.env);
  expect(response.status).toBe(200);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
});

it("records scopes from the HubSpot token response when admitting a workspace connection", async () => {
  const f = fixture();
  f.confirm.mockResolvedValueOnce(Response.json({
    connection_id: "tenant-a",
    provider_config_key: "hubspot",
    credentials: {
      access_token: "fixture",
      raw: { scopes: ["crm.objects.companies.write", "crm.objects.companies.read"] },
    },
  }));
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  expect(f.sql.prepare("SELECT granted_scopes FROM tenant_connections").get()).toMatchObject({
    granted_scopes: '["crm.objects.companies.read","crm.objects.companies.write"]',
  });
});

it("ignores untagged events for the dedicated personal HubSpot integration", async () => {
  const f = fixture();
  f.env.HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID = "hubspot-personal-test";
  const response = await worker.fetch(f.request("auth", true, "tenant-a", "hubspot-personal-test"), f.env);
  expect(response.status).toBe(200);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
});

it("checks broker-confirmed tags before registering a workspace binding", async () => {
  const f = fixture();
  f.confirm.mockResolvedValue(Response.json({
    connection_id: "tenant-a",
    provider_config_key: "hubspot",
    credentials: { access_token: "fixture" },
    tags: { spine_connection_mode: "personal" },
  }));
  const response = await worker.fetch(f.request(), f.env);
  expect(response.status).toBe(200);
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
});

it("does not activate a failed authorization event", async () => {
  const f = fixture();
  const response = await worker.fetch(f.request("auth", true, "tenant-a", "hubspot", false), f.env);
  expect(response.status).toBe(200);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
});

it.each([
  { connection_id: "tenant-b", provider_config_key: "hubspot" },
  { connection_id: "tenant-a", provider_config_key: "salesforce" },
])("withholds binding and projection writes when the broker identity does not match %j", async (connection) => {
  const f = fixture();
  f.confirm.mockResolvedValue(Response.json({ ...connection, credentials: { access_token: "fixture" } }));
  const response = await worker.fetch(f.request(), f.env);
  expect(response.status).toBe(409);
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
  expect(f.sql.prepare("SELECT count(*) AS n FROM connectors").get()).toMatchObject({ n: 0 });
});

it("leaves an unconfirmed connection inactive and allows delivery retry", async () => {
  const f = fixture();
  f.confirm.mockResolvedValueOnce(new Response("broker payload", { status: 503 }));
  const failed = await worker.fetch(f.request(), f.env);
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ error: "connection_confirmation_unavailable" });
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({ n: 0 });
  const retried = await worker.fetch(f.request(), f.env);
  expect(retried.status).toBe(200);
  expect(f.sql.prepare("SELECT granted_scopes FROM tenant_connections").get()).toMatchObject({ granted_scopes: '["read"]' });
});

it("retries an interrupted projection write without re-registering the binding", async () => {
  const f = fixture();
  f.sql.exec(`CREATE TRIGGER projection_unavailable BEFORE INSERT ON connectors
    BEGIN SELECT RAISE(ABORT, 'fixture projection unavailable'); END`);
  const interrupted = await worker.fetch(f.request(), f.env);
  expect(interrupted.status).toBe(503);
  expect(await interrupted.json()).toEqual({ error: "connection_projection_unavailable" });
  const binding = f.sql.prepare("SELECT id, updated_at FROM tenant_connections").get();

  f.sql.exec("DROP TRIGGER projection_unavailable");
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  expect(f.sql.prepare("SELECT id, updated_at FROM tenant_connections").all()).toEqual([binding]);
  expect(f.sql.prepare("SELECT count(*) AS n FROM connectors").get()).toMatchObject({ n: 1 });
});

it("never moves a registered connection into another workspace on replay", async () => {
  const f = fixture();
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  f.sql.exec("UPDATE workspaces SET id='workspace-b' WHERE tenant_id='tenant-a'");
  const replay = await worker.fetch(f.request(), f.env);
  expect(replay.status).toBe(409);
  expect(await replay.json()).toEqual({ error: "connection_binding_conflict" });
  expect(f.sql.prepare("SELECT workspace_id FROM tenant_connections").get()).toMatchObject({ workspace_id: "workspace-a" });
});

it.each(["auth.revoked", "auth.deleted"])(
  "%s persists revocation, denies bound sync and tolerates replay without affecting other connections",
  async (eventType) => {
    const f = fixture();
    f.sql.exec(`INSERT INTO workspaces VALUES('workspace-b','tenant-b');
      INSERT INTO tenant_spine_config VALUES('tenant-b','{}','["account"]','[]','');`);
    for (const [tenantId, provider] of [
      ["tenant-a", "hubspot"],
      ["tenant-a", "salesforce"],
      ["tenant-b", "hubspot"],
    ]) {
      expect((await worker.fetch(f.request("auth", true, tenantId, provider), f.env)).status).toBe(
        200
      );
    }
    f.env.NANGO_SECRET_KEY = "fixture-broker";
    const broker = vi.fn(async () => new Response("temporary outage", { status: 503 }));
    vi.stubGlobal("fetch", broker);
    const syncRequest = () =>
      new Request("https://loader/api/v1/connector/sync/hubspot/account", {
        method: "POST",
        headers: { "x-tenant-id": "tenant-a", "content-type": "application/json" },
        body: JSON.stringify({
          connection_id: "nango:hubspot:tenant-a",
          workspace_id: "workspace-a",
          phase: "creamy",
        }),
      });
    // The active binding reaches the broker; a provider outage remains retryable.
    expect((await worker.fetch(syncRequest(), f.env)).status).toBe(503);
    expect(broker).toHaveBeenCalledTimes(1);

    for (let delivery = 0; delivery < 2; delivery++) {
      const response = await worker.fetch(f.request(eventType), f.env);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true });
      expect(
        f.sql
          .prepare("SELECT id,status,authorization_status FROM tenant_connections ORDER BY id")
          .all()
      ).toEqual([
        { id: "nango:hubspot:tenant-a", status: "revoked", authorization_status: "revoked" },
        { id: "nango:hubspot:tenant-b", status: "healthy", authorization_status: "active" },
        { id: "nango:salesforce:tenant-a", status: "healthy", authorization_status: "active" },
      ]);
      expect(
        f.sql
          .prepare("SELECT tenant_id,provider,status FROM connectors ORDER BY tenant_id,provider")
          .all()
      ).toEqual([
        { tenant_id: "tenant-a", provider: "hubspot", status: "disconnected" },
        { tenant_id: "tenant-a", provider: "salesforce", status: "connected" },
        { tenant_id: "tenant-b", provider: "hubspot", status: "connected" },
      ]);
      expect(
        f.sql
          .prepare(
            "SELECT tenant_id,connected_connectors FROM tenant_spine_config ORDER BY tenant_id"
          )
          .all()
      ).toEqual([
        { tenant_id: "tenant-a", connected_connectors: '["salesforce"]' },
        { tenant_id: "tenant-b", connected_connectors: '["hubspot"]' },
      ]);
      // Exercise admission after persistence, not a mocked authorization result.
      expect((await worker.fetch(syncRequest(), f.env)).status).toBe(403);
      expect(broker).toHaveBeenCalledTimes(1);
      expect(f.sync).not.toHaveBeenCalled();
      expect(f.enqueue).not.toHaveBeenCalled();
    }
  }
);
it("refuses unsigned registration or ambiguous workspace ownership", async () => {
  const f = fixture();
  expect((await worker.fetch(f.request("auth", false), f.env)).status).toBe(401);
  f.sql.exec("INSERT INTO workspaces VALUES('workspace-b','tenant-a')");
  expect((await worker.fetch(f.request(), f.env)).status).toBe(409);
  expect(f.sql.prepare("SELECT count(*) AS n FROM tenant_connections").get()).toMatchObject({
    n: 0,
  });
});
it("preserves retryable broker errors at the real bound-sync HTTP boundary", async () => {
  const f = fixture();
  await worker.fetch(f.request(), f.env);
  f.env.NANGO_SECRET_KEY = "fixture-broker";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("temporary outage", { status: 503 }))
  );
  const request = () =>
    new Request("https://loader/api/v1/connector/sync/hubspot/account", {
      method: "POST",
      headers: { "x-tenant-id": "tenant-a", "content-type": "application/json" },
      body: JSON.stringify({
        connection_id: "nango:hubspot:tenant-a",
        workspace_id: "workspace-a",
        phase: "creamy",
      }),
    });
  expect((await worker.fetch(request(), f.env)).status).toBe(503);
  f.sql.exec("UPDATE tenant_connections SET authorization_status='revoked'");
  expect((await worker.fetch(request(), f.env)).status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("stamps workspace provenance only on service-authenticated bound company intake", async () => {
  const f = fixture();
  f.env.SERVICE_SECRET = "fixture-service";
  const broker = {
    connection_id: "tenant-a",
    provider_config_key: "hubspot",
    credentials: {
      access_token: "fixture",
      raw: { scopes: ["crm.objects.companies.read"] },
    },
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    expect(new URL(String(input)).origin).toBe("https://nango.test");
    return Response.json(broker);
  });
  vi.spyOn(HubSpotConnector.prototype, "getCompanies").mockResolvedValue({
    results: [{ id: "42", properties: { name: "Fixture company" } }],
  });
  expect((await worker.fetch(f.request(), f.env)).status).toBe(200);
  const request = (secret?: string) => new Request("https://loader/api/v1/connector/sync/hubspot/account", {
    method: "POST",
    headers: { "x-tenant-id": "tenant-a", ...(secret ? { "x-service-secret": secret } : {}) },
    body: JSON.stringify({
      connection_id: "nango:hubspot:tenant-a", workspace_id: "workspace-a", phase: "creamy",
      workspace_hydration: { workspaceId: "forged-workspace" },
    }),
  });
  expect((await worker.fetch(request(), f.env)).status).toBe(200);
  expect(f.enqueue.mock.lastCall?.[0].metadata.workspace_hydration).toBeUndefined();
  expect((await worker.fetch(request(f.env.SERVICE_SECRET), f.env)).status).toBe(200);
  expect(f.enqueue.mock.lastCall?.[0].metadata.workspace_hydration).toEqual({
    bindingId: "nango:hubspot:tenant-a", workspaceId: "workspace-a", bindingRevision: expect.any(String),
  });
});
