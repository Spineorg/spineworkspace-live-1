import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MANAGED_CONNECTION_FLOW_TTL_MS,
  MANAGED_CONNECTION_INTENT_PATH as BASE,
  type ManagedConnectionFlowResponse,
  type ManagedConnectionIntent,
} from "@spineworkspace/contracts";
import {
  routeManagedConnectionIntents,
  type ManagedConnectionAuthority,
} from "./managed-connection-intents";

const A: ManagedConnectionAuthority = {
  actorType: "human",
  actorId: "person-a",
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
};
const OTHER_USER = { ...A, actorId: "person-b" };
const OTHER_TENANT = { ...A, tenantId: "tenant-b" };
const OTHER_WORKSPACE = { ...A, workspaceId: "workspace-b" };
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function fixture(withSchema = true) {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec("PRAGMA foreign_keys = ON");
  if (withSchema)
    raw.exec(
      readFileSync(
        new NodeURL(
          "../../../sql-migrations/d1/031_managed_connection_intents.sql",
          import.meta.url
        ),
        "utf8"
      )
    );
  if (withSchema)
    raw.exec(
      readFileSync(
        new NodeURL(
          "../../../sql-migrations/d1/038_managed_connection_authorizations.sql",
          import.meta.url
        ),
        "utf8"
      )
    );
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return {
        bind(...args: Array<string | number | null>) {
          return {
            async first() {
              return raw.prepare(sql).get(...args) ?? null;
            },
            async all() {
              return { success: true, results: raw.prepare(sql).all(...args) };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  let now = Date.parse("2026-11-02T12:00:00Z");
  async function send(path: string, method = "GET", body?: unknown, actor = A) {
    return routeManagedConnectionIntents(
      new Request(`https://gateway.test${BASE}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          // These must never override the verified authority argument.
          "x-tenant-id": "forged-tenant",
          "x-workspace-id": "forged-workspace",
          "x-user-id": "forged-person",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      db,
      actor,
      { now: () => now }
    );
  }
  async function create(actor = A, environment = "production") {
    const response = await send("", "POST", { providerKey: "notion", environment }, actor);
    expect([200, 201]).toContain(response.status);
    return ((await response.json()) as { intent: ManagedConnectionIntent }).intent;
  }
  async function flow(intent: ManagedConnectionIntent, actor = A) {
    const response = await send(`/${intent.id}/flows`, "POST", {}, actor);
    expect(response.status).toBe(201);
    return ((await response.json()) as ManagedConnectionFlowResponse).flow;
  }
  return {
    raw,
    queries,
    db,
    send,
    create,
    flow,
    clock: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("owner-scoped managed connection intents", () => {
  it("keeps each tenant, workspace, person and environment separate", async () => {
    const f = fixture();
    const own = await f.create();
    const variants = await Promise.all([
      f.create(OTHER_USER),
      f.create(OTHER_TENANT),
      f.create(OTHER_WORKSPACE),
      f.create(A, "preview"),
    ]);
    expect(new Set([own, ...variants].map((item) => item.id)).size).toBe(5);
    expect(own).toMatchObject({
      tenantId: A.tenantId,
      workspaceId: A.workspaceId,
      ownerActorId: A.actorId,
      configurationVersion: "notion-mcp-v1",
      enabled: true,
      version: 1,
    });
    expect(await (await f.send("?environment=production")).json()).toEqual({ intents: [own] });
    expect(await (await f.send("?environment=preview")).json()).toEqual({ intents: [variants[3]] });
    const again = await f.create();
    expect(again).toEqual(own);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 5,
    });
  });

  it.each([OTHER_USER, OTHER_TENANT, OTHER_WORKSPACE])(
    "denies every operation for an inaccessible owner %j",
    async (actor) => {
      const f = fixture(),
        own = await f.create(),
        flow = await f.flow(own);
      for (const [path, method, body] of [
        [`/${own.id}`, "GET", undefined],
        [`/${own.id}/enable`, "POST", {}],
        [`/${own.id}/disable`, "POST", {}],
        [`/${own.id}/flows`, "POST", {}],
        [`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce }],
      ] as const) {
        expect((await f.send(path, method, body, actor)).status).toBe(404);
      }
      expect(
        f.raw
          .prepare("SELECT enabled, version FROM managed_connection_intents WHERE id=?")
          .get(own.id)
      ).toEqual({ enabled: 1, version: 1 });
      expect(
        f.raw.prepare("SELECT consumed_at FROM managed_connection_flows WHERE id=?").get(flow.id)
      ).toEqual({ consumed_at: null });
    }
  );

  it.each([
    "tenantId",
    "workspaceId",
    "ownerActorId",
    "subject",
    "connectorUid",
    "installationId",
    "scopes",
    "token",
    "authorizationStatus",
    "configurationVersion",
  ])("rejects caller-supplied %s instead of persisting it", async (field) => {
    const f = fixture();
    const response = await f.send("", "POST", {
      providerKey: "notion",
      environment: "production",
      [field]: "forged",
    });
    expect(response.status).toBe(400);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });

  it.each([
    { providerKey: "unknown", environment: "production" },
    { providerKey: "__proto__", environment: "production" },
    { providerKey: "notion", environment: "arbitrary" },
    { providerKey: "notion" },
    null,
    [],
  ])("rejects unsupported provider/environment or malformed input %j", async (body) => {
    const f = fixture();
    expect((await f.send("", "POST", body)).status).toBe(400);
  });

  it("disables only the selected intent and requires explicit re-enable", async () => {
    const f = fixture(),
      own = await f.create(),
      other = await f.create(OTHER_USER),
      flow = await f.flow(own);
    const disabled = (await (await f.send(`/${own.id}/disable`, "POST", {})).json()) as {
      intent: ManagedConnectionIntent;
    };
    expect(disabled.intent).toMatchObject({ enabled: false, version: 2 });
    expect(await f.create()).toEqual(disabled.intent);
    expect(await (await f.send(`/${own.id}/disable`, "POST", {})).json()).toEqual(disabled);
    expect((await f.send(`/${own.id}/flows`, "POST", {})).status).toBe(409);
    expect(
      (await f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce })).status
    ).toBe(409);
    const enabled = (await (await f.send(`/${own.id}/enable`, "POST", {})).json()) as {
      intent: ManagedConnectionIntent;
    };
    expect(enabled.intent).toMatchObject({ enabled: true, version: 3 });
    expect(
      (await f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce })).status
    ).toBe(409);
    expect(await (await f.send(`/${other.id}`, "GET", undefined, OTHER_USER)).json()).toEqual({
      intent: other,
    });
    const fresh = await f.flow(enabled.intent);
    expect(
      (await f.send(`/${own.id}/flows/${fresh.id}/consume`, "POST", { nonce: fresh.nonce })).status
    ).toBe(200);
  });

  it("never persists a raw nonce and consumes it exactly once under concurrent callbacks", async () => {
    const f = fixture(),
      own = await f.create(),
      flow = await f.flow(own);
    const stored = f.raw.prepare("SELECT * FROM managed_connection_flows WHERE id=?").get(flow.id)!;
    expect(stored.nonce_hash).toBe(createHash("sha256").update(flow.nonce).digest("hex"));
    expect(JSON.stringify(stored)).not.toContain(flow.nonce);
    expect(Date.parse(flow.expiresAt) - Date.parse(own.createdAt)).toBe(
      MANAGED_CONNECTION_FLOW_TTL_MS
    );
    const results = await Promise.all(
      [1, 2].map(() => f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce }))
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const response = (await results.find((result) => result.status === 200)!.json()) as object;
    expect(response).toMatchObject({
      intent: own,
      flow: { id: flow.id, intentId: own.id, consumedAt: own.createdAt },
    });
    expect(JSON.stringify(response)).not.toContain(flow.nonce);
    expect(JSON.stringify(response)).not.toContain("nonce_hash");
  });

  it("rejects a wrong nonce or another owned intent's flow without consuming the valid flow", async () => {
    const f = fixture(),
      own = await f.create(),
      other = await f.create(A, "preview"),
      flow = await f.flow(own);
    expect(
      (await f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: "a".repeat(43) }))
        .status
    ).toBe(409);
    expect(
      (await f.send(`/${other.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce })).status
    ).toBe(409);
    expect(
      (await f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce })).status
    ).toBe(200);
  });

  it("rejects a nonce at its exact expiry without authorizing anything", async () => {
    const f = fixture(),
      own = await f.create(),
      flow = await f.flow(own);
    f.advance(MANAGED_CONNECTION_FLOW_TTL_MS);
    expect(
      (await f.send(`/${own.id}/flows/${flow.id}/consume`, "POST", { nonce: flow.nonce })).status
    ).toBe(409);
    expect(await (await f.send(`/${own.id}`)).json()).toEqual({ intent: own });
    expect(
      f.raw
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all()
        .map((row) => row.name)
    ).toEqual([
      "managed_connection_authorizations",
      "managed_connection_flows",
      "managed_connection_intents",
    ]);
  });

  it("does not extend nonce validity while waiting for a slow request body", async () => {
    const f = fixture(),
      own = await f.create(),
      flow = await f.flow(own);
    const request = new Request(`https://gateway.test${BASE}/${own.id}/flows/${flow.id}/consume`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce: flow.nonce }),
    });
    vi.spyOn(request, "text").mockImplementation(async () => {
      f.advance(MANAGED_CONNECTION_FLOW_TTL_MS);
      return JSON.stringify({ nonce: flow.nonce });
    });
    const response = await routeManagedConnectionIntents(request, f.db, A, { now: f.clock });
    expect(response.status).toBe(409);
    expect(
      f.raw.prepare("SELECT consumed_at FROM managed_connection_flows WHERE id=?").get(flow.id)
    ).toEqual({ consumed_at: null });
  });

  it("preserves historical configuration instead of silently adopting a new connector", async () => {
    const f = fixture(),
      own = await f.create();
    f.raw
      .prepare(
        "UPDATE managed_connection_intents SET configuration_version='old-policy' WHERE id=?"
      )
      .run(own.id);
    for (const path of [`/${own.id}/enable`, `/${own.id}/flows`]) {
      const response = await f.send(path, "POST", {});
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "configuration_changed" });
    }
    expect((await f.send(`/${own.id}/disable`, "POST", {})).status).toBe(200);
    expect(
      (await f.send("", "POST", { providerKey: "notion", environment: "production" })).status
    ).toBe(409);
  });

  it("fails closed on missing schema without request-time DDL or private error details", async () => {
    const f = fixture(false);
    const response = await f.send("?environment=production");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "managed_connection_store_unavailable" });
    expect(f.queries.every((query) => !/CREATE|ALTER|DROP/.test(query))).toBe(true);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each([
    { ...A, actorType: "host" },
    { ...A, actorId: "" },
    { ...A, tenantId: "" },
    { ...A, workspaceId: "" },
  ])("requires complete verified human workspace authority %j", async (actor) => {
    const f = fixture();
    expect(
      (
        await f.send(
          "?environment=production",
          "GET",
          undefined,
          actor as ManagedConnectionAuthority
        )
      ).status
    ).toBe(403);
    expect(f.queries).toEqual([]);
  });

  it("requires a known environment for listing and rejects broad mutation methods", async () => {
    const f = fixture(),
      own = await f.create();
    for (const path of [
      "",
      "?environment=production&environment=preview",
      "?environment=production&tenantId=other",
    ]) {
      expect((await f.send(path)).status).toBe(400);
    }
    expect((await f.send(`/${own.id}`, "DELETE")).status).toBe(405);
    expect((await f.send(`/${own.id}/disable`, "GET")).status).toBe(405);
    expect((await f.send(`/${own.id}/disable`, "POST", { providerKey: "notion" })).status).toBe(
      400
    );
    expect((await f.send("/not-an-id")).status).toBe(404);
  });
});

describe("personal HubSpot authorization issuance window", () => {
  function authorize(f: ReturnType<typeof fixture>, connector: Pick<Fetcher, "fetch">, actor = A) {
    return routeManagedConnectionIntents(
      new Request(`https://gateway.fixture${BASE}/hubspot/authorization`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      f.db,
      actor,
      {
        now: f.clock,
        personalHubSpot: { environment: "development", gatewaySecret: "fixture-secret", connector },
      }
    );
  }
  it("allows one concurrent session and retains the lock across fresh request instances", async () => {
    const f = fixture(),
      fetcher = vi.fn(async () =>
        Response.json({
          token: "ephemeral-session",
          expiresAt: new Date(f.clock() + 30 * 60_000).toISOString(),
        })
      );
    const results = await Promise.all([
      authorize(f, { fetch: fetcher }),
      authorize(f, { fetch: fetcher }),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect((await authorize(f, { fetch: fetcher })).status).toBe(409);
    expect(
      JSON.stringify(f.raw.prepare("SELECT * FROM managed_connection_authorizations").all())
    ).not.toContain("ephemeral-session");
    f.advance(31 * 60_000);
    expect((await authorize(f, { fetch: fetcher })).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("retains uncertain issuance, isolates people and denies a disabled owner at readback", async () => {
    const f = fixture();
    const broken = {
      fetch: vi.fn(async () => {
        throw new Error("lost broker acknowledgement");
      }),
    };
    expect((await authorize(f, broken)).status).toBe(502);
    expect((await authorize(f, broken)).status).toBe(409);
    expect(broken.fetch).toHaveBeenCalledOnce();
    const good = {
      fetch: vi.fn(async () =>
        Response.json({
          token: "ephemeral-session",
          expiresAt: new Date(f.clock() + 30 * 60_000).toISOString(),
        })
      ),
    };
    expect((await authorize(f, good, OTHER_USER)).status).toBe(200);
    f.advance(36 * 60_000);
    const revoke = {
      fetch: vi.fn(async () => {
        f.raw
          .prepare(
            "UPDATE managed_connection_intents SET enabled=0,version=version+1 WHERE owner_actor_id=?"
          )
          .run(A.actorId);
        return Response.json({
          token: "must-not-return",
          expiresAt: new Date(f.clock() + 30 * 60_000).toISOString(),
        });
      }),
    };
    const response = await authorize(f, revoke);
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("must-not-return");
  });
});
