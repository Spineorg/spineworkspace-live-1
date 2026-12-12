import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { routeAuthRequest } from "./auth";
import { verifyJWT } from "./lib/jwt";

describe("unauthenticated signup identity isolation", () => {
  let raw: DatabaseSync;
  let env: Parameters<typeof routeAuthRequest>[1];
  const secret = "fixture-secret-for-signup-tests-only-2026";
  beforeEach(() => {
    raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY,name TEXT,slug TEXT UNIQUE,plan TEXT,status TEXT,settings TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,created_at TEXT,updated_at TEXT,last_seen_at TEXT,UNIQUE(tenant_id,principal_id),UNIQUE(tenant_id,email));
      CREATE TABLE workspaces (id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,type TEXT,settings TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE audit_logs (id TEXT,tenant_id TEXT,user_id TEXT,action TEXT,resource TEXT,detail TEXT,ip_address TEXT,created_at TEXT);`);
    const stmt = (sql: string, params: unknown[] = []) => ({
      async first() {
        return raw.prepare(sql).get(...(params as string[])) ?? null;
      },
      async all() {
        return { results: raw.prepare(sql).all(...(params as string[])) };
      },
      async run() {
        return raw.prepare(sql).run(...(params as string[]));
      },
    });
    const db = {
      prepare(sql: string) {
        return { ...stmt(sql), bind: (...args: unknown[]) => stmt(sql, args) };
      },
      async batch(statements: Array<{ run(): Promise<unknown> }>) {
        raw.exec("BEGIN");
        try {
          const results = [];
          for (const s of statements) results.push(await s.run());
          raw.exec("COMMIT");
          return results;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        }
      },
    };
    env = { DB: db, OAUTH_HS256_SECRET: secret } as unknown as typeof env;
  });
  afterEach(() => raw.close());
  const signup = (email: string, extra: Record<string, unknown> = {}) =>
    routeAuthRequest(
      new Request("https://gateway.test/api/v1/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "new-password-fixture",
          name: "New Person",
          slug: "new-workspace",
          ...extra,
        }),
      }),
      env
    );
  it.each(["member@example.test", "MEMBER@EXAMPLE.TEST", "  member@example.test  "])(
    "rejects duplicate %s before issuing a token or creating membership",
    async (email) => {
      raw
        .prepare(
          "INSERT INTO tenant_users (id,tenant_id,principal_id,email,role,status) VALUES ('membership','existing-org','existing-principal','member@example.test','owner','active')"
        )
        .run();
      const response = await signup(email);
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body).toMatchObject({ error: "account_exists_sign_in_required" });
      expect(body).not.toHaveProperty("token");
      expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users").get()).toEqual({ n: 1 });
      for (const table of ["tenants", "workspaces", "audit_logs"])
        expect(raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  );
  it.each(["revoked", "suspended"])(
    "does not reuse a %s principal, including when Descope is configured",
    async (status) => {
      env.DESCOPE_PROJECT_ID = "fixture-project";
      raw
        .prepare(
          "INSERT INTO tenant_users (id,tenant_id,principal_id,email,role,status) VALUES ('membership','existing-org','existing-principal',' Member@example.test ','owner',?)"
        )
        .run(status);
      expect((await signup("member@example.test")).status).toBe(409);
      expect(raw.prepare("SELECT principal_id,status FROM tenant_users").get()).toEqual({
        principal_id: "existing-principal",
        status,
      });
    }
  );
  it("creates a distinct principal for a new email and signs only that organization", async () => {
    raw.exec(
      "INSERT INTO tenant_users (id,tenant_id,principal_id,email,role,status) VALUES ('membership','existing-org','existing-principal','member@example.test','owner','active')"
    );
    const response = await signup("  New@Example.test  ");
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      token: string;
      user: { id: string; email: string };
      tenant: { id: string };
      dataLoad: { phase: string; creamyStartedAt: string; fullSyncDueAt: string; fullSyncDelayHours: number };
    };
    const verified = await verifyJWT(
      body.token,
      "https://auth.spineworkspace.com",
      "https://app.spineworkspace.com",
      undefined,
      secret
    );
    expect(verified.valid).toBe(true);
    expect(verified.payload?.sub).toBe(body.user.id);
    expect(body.user.id).not.toBe("existing-principal");
    expect(verified.payload?.tenant_id).toBe(body.tenant.id);
    expect(body.user.email).toBe("new@example.test");
    expect(body.dataLoad).toMatchObject({ phase: "creamy", fullSyncDelayHours: 12 });
    expect(Date.parse(body.dataLoad.fullSyncDueAt) - Date.parse(body.dataLoad.creamyStartedAt)).toBe(
      12 * 60 * 60 * 1000
    );
    expect(JSON.parse((raw.prepare("SELECT metadata FROM tenants").get() as { metadata: string }).metadata).data_load.phase).toBe("creamy");
    expect(
      raw
        .prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE principal_id='existing-principal'")
        .get()
    ).toEqual({ n: 1 });
  });
  it.each([false, true])(
    "signs back into the same principal with mixed-case email (legacy stored casing: %s)",
    async (legacy) => {
      const created = (await (await signup("  New@Example.test  ")).json()) as {
        user: { id: string };
        tenant: { id: string };
      };
      if (legacy) raw.exec("UPDATE tenant_users SET email='  New@Example.test  '");
      const response = await routeAuthRequest(
        new Request("https://gateway.test/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "  New@Example.test  ", password: "new-password-fixture" }),
        }),
        env
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as { token: string };
      const verified = await verifyJWT(
        body.token,
        "https://auth.spineworkspace.com",
        "https://app.spineworkspace.com",
        undefined,
        secret
      );
      expect(verified.valid).toBe(true);
      expect(verified.payload).toMatchObject({
        sub: created.user.id,
        tenant_id: created.tenant.id,
      });
    }
  );
});
