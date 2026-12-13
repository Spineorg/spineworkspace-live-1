const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it, vi } from "vitest";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";
import { signJWT } from "./lib/jwt";
import gateway from "./index";

/**
 * Seeded-UAT any-user path: a non-Customer-Zero identity (via verified identity
 * session) must land in its OWN tenant + workspace through onboarding,
 * never in Customer Zero. Store shape mirrors the live test D1.
 */
const DDL = `
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active',
  settings TEXT NOT NULL DEFAULT '{}', metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, tenant_id TEXT);
CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
  email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active', metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_seen_at TEXT,
  UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));
CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'production', settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, domains TEXT, industry TEXT,
  department TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), schema_version TEXT DEFAULT 'v1',
  connected_connectors TEXT DEFAULT '[]', subscription_tier TEXT DEFAULT 'free');
`;

type Param = string | number | null;

function sqliteDb(): SqliteDatabase {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(DDL);
  return raw;
}

function d1(raw: SqliteDatabase) {
  const statement = (sql: string, params: Param[]) => ({
    async first<T>() {
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: raw.prepare(sql).all(...params) as T[] };
    },
    async run() {
      const result = raw.prepare(sql).run(...params);
      return { meta: { changes: Number(result.changes) } };
    },
  });
  return {
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      raw.exec("BEGIN");
      try {
        const results = [];
        for (const item of statements) results.push(await item.run());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    prepare(sql: string) {
      return {
        ...statement(sql, []),
        bind: (...args: unknown[]) => statement(sql, args as Param[]),
      };
    },
  };
}

const SECRET = "x".repeat(48);
// SHA-256 of the exact authenticated fixture principal "demo-uat-acme".
const EXPECTED_TENANT = "tenant-cd8232c439351a61b91f214c06cce4c83cfdc12aa086ff7a52ad489996ad82c9";
const EXPECTED_WORKSPACE = `ws-${EXPECTED_TENANT}`;

async function demoToken(sub: string, email: string): Promise<string> {
  return signJWT(
    {
      iss: "https://auth.test.spineworkspace.com",
      aud: "https://app.test.spineworkspace.com",
      sub,
      email,
      tenant_id: "",
      role: "member",
      scope: "",
      exp: Math.floor(Date.now() / 1000) + 600,
    },
    undefined,
    SECRET
  );
}

function env(raw: SqliteDatabase) {
  return {
    ENVIRONMENT: "test",
    OAUTH_HS256_SECRET: SECRET,
    DB: d1(raw),
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    ALLOWED_ORIGINS: "http://localhost:3099",
  } as any;
}

const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;

function call(path: string, token: string, method = "GET") {
  return new Request(`https://gateway.test.spineworkspace.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
}

describe.skipIf(!DatabaseSync)("verified identity onboarding: non-Customer-Zero identity → own tenant + workspace", () => {
  it("onboards into its own tenant, and the actor carries the provisioned workspace id", async () => {
    const raw = sqliteDb();
    const token = await demoToken("demo-uat-acme", "owner@demo-uat-acme.example");

    const before = await gateway.fetch(call("/api/v1/workbench/actor", token), env(raw), ctx);
    expect(before.status).toBe(403); // no tenant yet → onboarding

    const onboard = await gateway.fetch(call("/api/v1/onboarding/workspace", token, "POST"), env(raw), ctx);
    expect(onboard.status).toBe(201);
    expect(await onboard.json()).toEqual({
      tenant_id: EXPECTED_TENANT,
      workspace_id: EXPECTED_WORKSPACE,
      created: true,
      role: "owner",
      // This fixture has no tenant_view_registry: Base Workbench provisioning
      // is best effort and never blocks onboarding.
      base_workbench_provisioned: false,
      workbench_state: "new_workspace",
      // No HYPERDRIVE in this fixture: canonical registration is reported, never faked.
      canonical_tenant: "unbound",
    });

    const actor = await gateway.fetch(call("/api/v1/workbench/actor", token), env(raw), ctx);
    expect(actor.status).toBe(200);
    expect(await actor.json()).toEqual({
      actor_id: "demo-uat-acme",
      actor_type: "human",
      tenant_id: EXPECTED_TENANT,
      workspace_id: EXPECTED_WORKSPACE,
      roles: ["owner"],
    });

    const again = await gateway.fetch(call("/api/v1/onboarding/workspace", token, "POST"), env(raw), ctx);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ tenant_id: EXPECTED_TENANT, created: false });

    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE tenant_id = 'iw-customer-zero'").get()
    ).toEqual({ n: 0 });
  });

  it("does not bind a Customer Zero email onto that tenant without membership", async () => {
    const raw = sqliteDb();
    const token = await demoToken("demo-cz", "demo@spineworkspace.com");
    const actor = await gateway.fetch(call("/api/v1/workbench/actor", token), env(raw), ctx);
    expect(actor.status).toBe(403);
    expect(await actor.json()).toMatchObject({ code: "TENANT_REQUIRED" });
  });

  it("uses Customer Zero only when membership and a workspace exist", async () => {
    const raw = sqliteDb();
    raw.exec(`
      INSERT INTO tenants (id, name, slug, plan, status, settings, metadata, created_at, updated_at)
      VALUES ('iw-customer-zero', 'CZ', 'cz', 'free', 'active', '{}', '{}', 'x', 'x');
      INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
      VALUES ('demo-cz', 'iw-customer-zero', 'demo-cz', 'demo@spineworkspace.com', 'demo', 'owner', 'active', '{}', 'x', 'x');
      INSERT INTO workspaces (id, tenant_id, name, created_at, updated_at)
      VALUES ('ws-iw-customer-zero', 'iw-customer-zero', 'Primary', 'x', 'x');
    `);
    const token = await demoToken("demo-cz", "demo@spineworkspace.com");
    const actor = await gateway.fetch(call("/api/v1/workbench/actor", token), env(raw), ctx);
    expect(actor.status).toBe(200);
    expect(await actor.json()).toMatchObject({
      tenant_id: "iw-customer-zero",
      workspace_id: "ws-iw-customer-zero",
    });
  });
});
