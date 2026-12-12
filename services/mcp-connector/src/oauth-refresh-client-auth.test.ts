import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compileTestOnboardingSchema } from "./test-support/onboarding-schema";
import app from "./worker";
import { hashClientSecret } from "./lib/oauth-clients";
import { issueRefreshToken } from "./lib/oauth-refresh";

const AUTH = "https://auth.test.spineworkspace.com";
const CLIENT = "fixture-refresh-client";
const SECRET = "fixture-only-refresh-client-secret";
const databases: DatabaseSync[] = [];

afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
});

async function fixture(confidential = true) {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(compileTestOnboardingSchema().sql);
  sql.exec(`INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Synthetic','synthetic');
    INSERT INTO tenant_users(id,principal_id,tenant_id,email,name,role,status)
      VALUES('membership-a','person-a','tenant-a','a@example.test','A','member','active');
    INSERT INTO workspaces(id,tenant_id,name,created_at)
      VALUES('workspace-a','tenant-a','Work','2026-01-01');`);
  const insertClient = async (id: string, secret: string) => {
    sql
      .prepare(
        `INSERT INTO oauth_clients
      (client_id,client_secret_hash,client_name,redirect_uris,allowed_scopes,tenant_id,grant_types,is_active)
      VALUES(?,?,?,'["https://client.example.test/callback"]','["continuity:read","continuity:write"]','tenant-a','["authorization_code"]',1)`
      )
      .run(id, secret ? await hashClientSecret(secret) : "", id);
  };
  await insertClient(CLIENT, confidential ? SECRET : "");
  const writes: string[] = [];
  const DB = {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          values = args;
          return this;
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) || null;
        },
        async all() {
          return { results: sql.prepare(query).all(...(values as never[])) };
        },
        async run() {
          writes.push(query);
          const result = sql.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      };
    },
  } as unknown as D1Database;
  const env = {
    DB,
    ENVIRONMENT: "test",
    MCP_EXTERNAL_OAUTH_ENABLED: "true",
    OAUTH_ISSUER: AUTH,
    OAUTH_RESOURCE: "https://mcp.test.spineworkspace.com",
    OAUTH_HS256_SECRET: "fixture-only-refresh-signing-secret".repeat(2),
  };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const refresh = (
    token: string,
    extra: Record<string, string> = {},
    headers: Record<string, string> = {}
  ) =>
    app.request(
      AUTH + "/oauth/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: CLIENT,
          refresh_token: token,
          ...extra,
        }),
      },
      env as never
    );
  const issue = async () => {
    const token = await issueRefreshToken(DB, {
      client_id: CLIENT,
      tenant_id: "tenant-a",
      user_id: "person-a",
      scopes: "continuity:read continuity:write",
    });
    writes.length = 0;
    return token;
  };
  const snapshot = () => ({
    total: Number(sql.prepare("SELECT count(*) AS n FROM oauth_refresh_tokens").get()!.n),
    active: Number(
      sql.prepare("SELECT count(*) AS n FROM oauth_refresh_tokens WHERE revoked=0").get()!.n
    ),
    audit: Number(sql.prepare("SELECT count(*) AS n FROM oauth_revocations").get()!.n),
  });
  return { sql, DB, env, refresh, issue, insertClient, writes, snapshot };
}

const basic = (id = CLIENT, secret = SECRET) => ({
  Authorization: `Basic ${btoa(`${id}:${secret}`)}`,
});

describe("refresh authenticates the bound client before token consumption", () => {
  it.each<Record<string, string>>([
    {},
    { client_id: "" },
    { client_secret: "wrong-fixture-secret" },
    { client_id: "", client_secret: SECRET },
  ])("denies missing/conflicting confidential credentials without consuming: %j", async (extra) => {
    const f = await fixture();
    const token = await f.issue();
    expect((await f.refresh(token, extra)).status).toBe(401);
    expect(f.writes).toEqual([]);
    expect(f.snapshot()).toEqual({ total: 1, active: 1, audit: 0 });
    expect((await f.refresh(token, { client_secret: SECRET })).status).toBe(200);
  });

  it.each(["post", "basic"])(
    "accepts correct confidential %s authentication and rejects replay",
    async (method) => {
      const f = await fixture();
      const token = await f.issue();
      const params: Record<string, string> =
        method === "post" ? { client_secret: SECRET } : { client_id: "" };
      const headers: Record<string, string> = method === "basic" ? basic() : {};
      const response = await f.refresh(token, params, headers);
      expect(response.status).toBe(200);
      const next = (await response.json()) as { access_token: string; refresh_token: string };
      const claims = JSON.parse(
        Buffer.from(next.access_token.split(".")[1], "base64url").toString()
      );
      expect(claims).toMatchObject({
        sub: "person-a",
        tenant_id: "tenant-a",
        role: "Member",
        scope: "continuity:read continuity:write",
        iss: AUTH,
        aud: "https://mcp.test.spineworkspace.com",
      });
      expect(f.snapshot()).toEqual({ total: 2, active: 1, audit: 1 });
      expect((await f.refresh(token, params, headers)).status).toBe(400);
      expect((await f.refresh(next.refresh_token, params, headers)).status).toBe(200);
    }
  );

  it("rejects wrong registered client, mismatched Basic identity and mixed methods without consuming", async () => {
    const f = await fixture();
    const token = await f.issue();
    await f.insertClient("fixture-other-client", "fixture-other-secret");
    expect(
      (
        await f.refresh(token, {
          client_id: "fixture-other-client",
          client_secret: "fixture-other-secret",
        })
      ).status
    ).toBe(400);
    expect((await f.refresh(token, { client_id: "fixture-other-client" }, basic())).status).toBe(
      401
    );
    expect((await f.refresh(token, { client_secret: SECRET }, basic())).status).toBe(401);
    expect((await f.refresh(token, {}, { Authorization: "Basic !malformed!" })).status).toBe(401);
    expect(f.writes).toEqual([]);
    expect(f.snapshot()).toEqual({ total: 1, active: 1, audit: 0 });
    expect((await f.refresh(token, { client_secret: SECRET })).status).toBe(200);
  });

  it("checks the current confidential secret before rotation", async () => {
    const f = await fixture();
    const token = await f.issue();
    f.sql
      .prepare("UPDATE oauth_clients SET client_secret_hash=? WHERE client_id=?")
      .run(await hashClientSecret("fixture-new-secret"), CLIENT);
    expect((await f.refresh(token, { client_secret: SECRET })).status).toBe(401);
    expect(f.writes).toEqual([]);
    expect((await f.refresh(token, { client_secret: "fixture-new-secret" })).status).toBe(200);
  });

  it("requires public client identity and rejects secret/Basic without consuming", async () => {
    const f = await fixture(false);
    const token = await f.issue();
    expect((await f.refresh(token, { client_id: "" })).status).toBe(401);
    expect((await f.refresh(token, { client_secret: "unrequested-secret" })).status).toBe(401);
    expect((await f.refresh(token, {}, basic(CLIENT, ""))).status).toBe(401);
    expect(f.writes).toEqual([]);
    expect(f.snapshot()).toEqual({ total: 1, active: 1, audit: 0 });
    expect((await f.refresh(token)).status).toBe(200);
  });

  it.each(["client", "membership", "tenant"])(
    "preserves %s revocation after valid confidential authentication",
    async (reason) => {
      const f = await fixture();
      const token = await f.issue();
      if (reason === "client") f.sql.exec("UPDATE oauth_clients SET is_active=0");
      if (reason === "membership") f.sql.exec("UPDATE tenant_users SET status='revoked'");
      if (reason === "tenant") f.sql.exec("UPDATE oauth_clients SET tenant_id='different-tenant'");
      expect((await f.refresh(token, { client_secret: SECRET })).status).toBe(400);
      expect(f.snapshot().total).toBe(1);
    }
  );

  it.each([
    { scopes: [] as string[] },
    { scopes: ["continuity:read"] },
    { scopes: ["continuity:read", "continuity:write", "continuity:approve"] },
  ])("intersects refreshed scopes with the current allowlist: %j", async ({ scopes }) => {
    const f = await fixture();
    const token = await f.issue();
    f.sql.prepare("UPDATE oauth_clients SET allowed_scopes=?").run(JSON.stringify(scopes));
    const response = await f.refresh(token, { client_secret: SECRET });
    expect(response.status).toBe(200);
    const next = (await response.json()) as { access_token: string };
    const claims = JSON.parse(Buffer.from(next.access_token.split(".")[1], "base64url").toString());
    expect(claims.scope).toBe(
      scopes.includes("continuity:write")
        ? "continuity:read continuity:write"
        : scopes.includes("continuity:read")
          ? "continuity:read"
          : ""
    );
    expect(claims.scope).not.toContain("continuity:approve");
  });
});
