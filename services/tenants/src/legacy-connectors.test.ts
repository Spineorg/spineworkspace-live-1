import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import app from "./index";
import type { Env } from "./context";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.unstubAllGlobals();
});
function fixture() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  for (const name of ["0001_init_tenants.sql", "0006_connectors.sql"])
    db.exec(readFileSync(new NodeURL(`../migrations/${name}`, import.meta.url), "utf8"));
  db.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  db.exec(
    readFileSync(
      new NodeURL("../migrations/0018_legacy_connection_revocations.sql", import.meta.url),
      "utf8"
    )
  );
  db.exec(`INSERT INTO tenants (id,name,slug) VALUES ('tenant-a','A','a'),('tenant-b','B','b');
    INSERT INTO tenant_users (id,tenant_id,email,principal_id) VALUES ('a','tenant-a','a@fixture.test','user-a'),('b','tenant-b','b@fixture.test','user-a'),('c','tenant-a','c@fixture.test','user-b');
    INSERT INTO connectors (id,user_id,tenant_id,provider,access_token,refresh_token,metadata,created_at,updated_at)
    VALUES ('owned','user-a','tenant-a','hubspot','fixture-token','fixture-refresh','{"enc_client_secret":"fixture-app-secret","private":"fixture-private"}','2026-11-10','2026-11-10'),
      ('other-tenant','user-a','tenant-b','hubspot','foreign-token','foreign-refresh','{}','2026-11-10','2026-11-10'),
      ('other-user','user-b','tenant-a','hubspot','other-token','other-refresh','{}','2026-11-10','2026-11-10');`);
  const state: { failRead: boolean; beforeWrite?: () => void } = { failRead: false };
  const storage = {
    prepare(sql: string) {
      const statement = (args: SQLInputValue[]) => ({
        first: async () => db.prepare(sql).get(...args) ?? null,
        all: async () =>
          state.failRead && sql.includes("FROM connectors")
            ? { success: false, results: [] }
            : { success: true, results: db.prepare(sql).all(...args) },
        run: async () => {
          state.beforeWrite?.();
          return { success: true, meta: { changes: db.prepare(sql).run(...args).changes } };
        },
      });
      return { ...statement([]), bind: (...args: SQLInputValue[]) => statement(args) };
    },
  } as unknown as D1Database;
  const env = {
    DB: storage,
    NEON_AUTH_URL: "https://identity.fixture.example",
    CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET,
  } as Env;
  const request = async (
    suffix: string,
    options: { raw?: boolean; method?: string; body?: unknown; claimPath?: string } = {}
  ) => {
    const path = `/v1/connectors/${suffix}`,
      method = options.method ?? "GET",
      text = options.body === undefined ? "" : JSON.stringify(options.body);
    const headers: Record<string, string> = {
      "x-tenant-id": "tenant-a",
      "x-user-id": "user-a",
      "content-type": "application/json",
    };
    if (!options.raw)
      headers["x-iw-gateway-assertion"] = await assertionFor("tenant-a", "user-a", {
        method,
        path: options.claimPath ?? path,
        bodyDigest: await digestContextRequestBody(text),
      });
    return app.request(path, { method, headers, ...(text ? { body: text } : {}) }, env);
  };
  return { db, state, request };
}
describe("legacy connector authority and retirement", () => {
  it.each(["list", "hubspot/status", "hubspot/disconnect"])(
    "rejects raw identity headers at %s",
    async (path) => {
      const f = fixture();
      const response = await f.request(path, {
        raw: true,
        method: path.endsWith("disconnect") ? "POST" : "GET",
      });
      expect(response.status).toBe(401);
    }
  );
  it.each([
    "hubspot/authorize?origin=https://evil.example",
    "hubspot/callback?code=synthetic-code&state=synthetic-state",
  ])("retires credential exchange at %s", async (path) => {
    const f = fixture(),
      network = vi.fn();
    vi.stubGlobal("fetch", network);
    expect((await f.request(path, { raw: true })).status).toBe(410);
    expect(network).not.toHaveBeenCalled();
    expect(f.db.prepare("SELECT count(*) n FROM connectors").get()).toEqual({ n: 3 });
  });
  it("selects exact tenant and owner and excludes secrets and raw provider errors", async () => {
    const f = fixture();
    f.db.exec("UPDATE connectors SET sync_error='private provider diagnostic' WHERE id='owned'");
    const response = await f.request("list"),
      text = await response.text();
    expect(response.status).toBe(200);
    expect(JSON.parse(text).connectors.map((row: { id: string }) => row.id)).toEqual(["owned"]);
    for (const value of [
      "fixture-token",
      "fixture-refresh",
      "fixture-app-secret",
      "fixture-private",
      "foreign-token",
      "private provider diagnostic",
    ])
      expect(text).not.toContain(value);
  });
  it("does not report failed reads as no connections", async () => {
    const f = fixture();
    f.state.failRead = true;
    expect((await f.request("list")).status).toBe(503);
  });
  it("revokes local credentials atomically, retains an immutable receipt and supports exact replay", async () => {
    const f = fixture(),
      body = { requestKey: "fixture_revoke_0001" };
    const first = await f.request("hubspot/disconnect", { method: "POST", body });
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody).toMatchObject({ localAccessRevoked: true, providerConsentRevoked: false });
    const replay = await f.request("hubspot/disconnect", { method: "POST", body });
    expect(await replay.json()).toEqual(firstBody);
    expect(
      f.db
        .prepare(
          "SELECT access_token,refresh_token,status,sync_enabled FROM connectors WHERE id='owned'"
        )
        .get()
    ).toEqual({ access_token: null, refresh_token: null, status: "paused", sync_enabled: 0 });
    expect(
      f.db.prepare("SELECT access_token FROM connectors WHERE id='other-tenant'").get()
    ).toEqual({ access_token: "foreign-token" });
    expect(f.db.prepare("SELECT access_token FROM connectors WHERE id='other-user'").get()).toEqual(
      { access_token: "other-token" }
    );
    expect(f.db.prepare("SELECT count(*) n FROM legacy_connection_revocations").get()).toEqual({
      n: 1,
    });
    expect(() => f.db.exec("DELETE FROM legacy_connection_revocations")).toThrow(/immutable/);
    expect((await f.request("slack/disconnect", { method: "POST", body })).status).toBe(409);
  });
  it("membership revocation at commit cannot clear credentials or create a receipt", async () => {
    const f = fixture();
    f.state.beforeWrite = () => f.db.exec("UPDATE tenant_users SET status='revoked' WHERE id='a'");
    expect(
      (
        await f.request("hubspot/disconnect", {
          method: "POST",
          body: { requestKey: "fixture_revoke_0002" },
        })
      ).status
    ).toBe(503);
    expect(f.db.prepare("SELECT access_token FROM connectors WHERE id='owned'").get()).toEqual({
      access_token: "fixture-token",
    });
    expect(f.db.prepare("SELECT count(*) n FROM legacy_connection_revocations").get()).toEqual({
      n: 0,
    });
  });
  it("rejects revoked memberships, inactive tenants and assertions for another route", async () => {
    const f = fixture();
    expect((await f.request("list", { claimPath: "/v1/connectors/hubspot/status" })).status).toBe(
      401
    );
    f.db.exec("UPDATE tenants SET status='inactive' WHERE id='tenant-a'");
    expect((await f.request("list")).status).toBe(403);
    f.db.exec(
      "UPDATE tenants SET status='active';UPDATE tenant_users SET status='revoked' WHERE id='a'"
    );
    expect((await f.request("hubspot/status")).status).toBe(403);
  });
});
