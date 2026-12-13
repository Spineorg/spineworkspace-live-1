import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { signJWT, verifyJWT } from "./lib/jwt";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";

const identity = vi.hoisted(() => ({ resolve: vi.fn<(...args: unknown[]) => Promise<any>>(async () => null) }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));

const secret = "fixture-only-app-issuance-environment-secret";
const password = "fixture-only-password";
const context = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

function deploymentVars(lane: "test" | "prod"): Record<string, string> {
  const config = readFileSync(new NodeURL("../wrangler.toml", import.meta.url), "utf8");
  const body = config.split(`[env.${lane}.vars]\n`)[1]?.split(/^\[/m)[0] ?? "";
  const keys = new Set(["ENVIRONMENT", "AUTH_ISSUER", "AUTH_AUDIENCE", "OAUTH_ISSUER", "OAUTH_RESOURCE"]);
  return Object.fromEntries([...body.matchAll(/^([A-Z_]+)\s*=\s*"([^"]*)"/gm)]
    .filter(([, key]) => keys.has(key)).map(([, key, value]) => [key, value]));
}

describe("actual app signup/login token compatibility with Spine Network entry", () => {
  let sqlite: DatabaseSync;
  let db: D1Database;
  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    identity.resolve.mockClear();
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY,name TEXT,slug TEXT UNIQUE,plan TEXT,status TEXT,settings TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,created_at TEXT,updated_at TEXT,last_seen_at TEXT,UNIQUE(tenant_id,principal_id),UNIQUE(tenant_id,email));
      CREATE TABLE workspaces (id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,type TEXT,settings TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE audit_logs (id TEXT,tenant_id TEXT,user_id TEXT,action TEXT,resource TEXT,detail TEXT,ip_address TEXT,created_at TEXT);`);
    const statement = (sql: string, values: SQLInputValue[] = []) => ({
      bind: (...args: SQLInputValue[]) => statement(sql, args),
      async first() { return sqlite.prepare(sql).get(...values) ?? null; },
      async all() { return { results: sqlite.prepare(sql).all(...values) }; },
      async run() { return { meta: sqlite.prepare(sql).run(...values) }; },
    });
    db = {
      prepare: (sql: string) => statement(sql),
      async batch(statements: Array<{ run(): Promise<unknown> }>) {
        sqlite.exec("BEGIN");
        try {
          const results = [];
          for (const query of statements) results.push(await query.run());
          sqlite.exec("COMMIT");
          return results;
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    } as unknown as D1Database;
  });
  afterEach(() => { sqlite.close(); vi.restoreAllMocks(); });

  function environment(vars: Record<string, string>) {
    return {
      ...vars, DB: db, OAUTH_HS256_SECRET: secret,
      MCP_EXTERNAL_OAUTH_ENABLED: "true", MCP_OAUTH_REQUIRED: "true",
      GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-only-connector-assertion",
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
      MCP_CONNECTOR: { fetch: vi.fn(async (input: Request | string, init?: RequestInit) => {
        const headers = input instanceof Request ? input.headers : new Headers(init?.headers);
        return Response.json({ forwarded: true, headers: Object.fromEntries(headers) });
      }) },
    } as unknown as Env;
  }

  async function issue(env: Env, endpoint: "signup" | "login", host: string) {
    const response = await gateway.fetch(new Request(`${host}/api/v1/auth/${endpoint}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.test", password, name: "New Member", slug: "new-organization" }),
    }), env, context);
    expect(response.status).toBe(endpoint === "signup" ? 201 : 200);
    return await response.json() as { token: string; user: { id: string }; tenant: { id: string }; workspace?: { id: string } };
  }

  it("declares TEST app audiences explicitly alongside its OAuth resource", () => {
    expect(deploymentVars("test")).toMatchObject({
      AUTH_ISSUER: "https://auth.test.spineworkspace.com",
      AUTH_AUDIENCE: "https://app.test.spineworkspace.com",
    });
  });

  it.each(["test-config", "test-oauth-defaults", "test-environment-defaults", "production-config"] as const)(
    "accepts real signup and login tokens from %s without admitting them to public MCP or the other deployment",
    async (mode) => {
      const isTest = mode !== "production-config";
      const vars = deploymentVars(isTest ? "test" : "prod");
      if (mode.includes("defaults")) { delete vars.AUTH_ISSUER; delete vars.AUTH_AUDIENCE; }
      if (mode === "test-environment-defaults") { delete vars.OAUTH_ISSUER; delete vars.OAUTH_RESOURCE; }
      const env = environment(vars);
      const suffix = isTest ? "test.spineworkspace.com" : "spineworkspace.com";
      const host = `https://gateway.${suffix}`;
      const created = await issue(env, "signup", host);
      const loggedIn = await issue(env, "login", host);
      expect(loggedIn.user.id).toBe(created.user.id);
      expect(loggedIn.tenant.id).toBe(created.tenant.id);

      for (const issued of [created, loggedIn]) {
        const verified = await verifyJWT(issued.token, `https://auth.${suffix}`, `https://app.${suffix}`, undefined, secret);
        expect(verified.valid).toBe(true);
        expect(verified.payload).toMatchObject({
          iss: `https://auth.${suffix}`, aud: `https://app.${suffix}`,
          sub: created.user.id, tenant_id: created.tenant.id, scope: "full",
        });
        const headers = { Authorization: `Bearer ${issued.token}` };
        const accepted = await gateway.fetch(new Request(`${host}/api/v1/spine-network/resolve`, {
          method: "POST", headers: { ...headers, "x-tenant-id": "forged-tenant", "x-user-id": "forged-user" },
        }), env, context);
        expect(accepted.status).toBe(200);
        expect(await accepted.json()).toMatchObject({ headers: {
          "x-tenant-id": created.tenant.id, "x-user-id": created.user.id,
        } });
        expect((await gateway.fetch(new Request(`${host}/mcp`, { headers }), env, context)).status).toBe(401);
        const other = environment(deploymentVars(isTest ? "prod" : "test"));
        const otherHost = isTest ? "https://gateway.spineworkspace.com" : "https://gateway.test.spineworkspace.com";
        expect((await gateway.fetch(new Request(`${otherHost}/api/v1/spine-network/resolve`, {
          method: "POST", headers,
        }), other, context)).status).toBe(401);
        expect(other.MCP_CONNECTOR!.fetch).not.toHaveBeenCalled();
      }
      expect(env.MCP_CONNECTOR!.fetch).toHaveBeenCalledTimes(2);
    }
  );

  it("classifies a real TEST login as an app session before Descope and resolves current membership for semantic tools", async () => {
    const vars = deploymentVars("test");
    delete vars.AUTH_ISSUER; delete vars.AUTH_AUDIENCE;
    const env = environment(vars);
    env.DESCOPE_PROJECT_ID = "fixture-descope-project";
    const created = await issue(env, "signup", "https://gateway.test.spineworkspace.com");
    const loggedIn = await issue(env, "login", "https://gateway.test.spineworkspace.com");
    const call = () => gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/spine-network/tools/store_in_spine", {
      method: "POST", headers: { Authorization: `Bearer ${loggedIn.token}`, "content-type": "application/json", "x-oauth-scope": "internal continuity:approve" },
      body: JSON.stringify({ arguments: { title: "Local fixture observation" } }),
    }), env, context);
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ headers: {
      "x-tenant-id": created.tenant.id, "x-user-id": created.user.id,
      "x-workspace-id": created.workspace!.id,
      "x-oauth-scope": "continuity:read continuity:write",
    } });
    expect(identity.resolve).not.toHaveBeenCalled();
    sqlite.prepare("UPDATE tenant_users SET status='revoked' WHERE principal_id=?").run(created.user.id);
    expect((await call()).status).toBe(403);
    expect(env.MCP_CONNECTOR!.fetch).toHaveBeenCalledOnce();
  });

  it.each(["test", "prod"] as const)("keeps the default social callback and state in %s", async (lane) => {
    const vars = deploymentVars(lane);
    delete vars.AUTH_ISSUER; delete vars.AUTH_AUDIENCE;
    const env = { ...environment(vars), GOOGLE_CLIENT_ID: "fixture-google-client" } as Env;
    const suffix = lane === "test" ? "test.spineworkspace.com" : "spineworkspace.com";
    const response = await gateway.fetch(new Request(`https://gateway.${suffix}/api/v1/auth/oauth/google/start`), env, context);
    expect(response.status).toBe(302);
    const state = new URL(response.headers.get("location")!).searchParams.get("state")!;
    const verified = await verifyJWT(state, `https://auth.${suffix}`, `https://app.${suffix}`, undefined, secret);
    expect(verified.payload).toMatchObject({ iss: `https://auth.${suffix}`, aud: `https://app.${suffix}`,
      app_redirect: `https://app.${suffix}/auth/callback`, scope: "oauth-state" });
  });

  it.each([false, true])("rejects production MCP credentials on TEST semantic tools with absent OAuth vars (Descope=%s)", async (withDescope) => {
    const env = environment({ ENVIRONMENT: "test" });
    if (withDescope) env.DESCOPE_PROJECT_ID = "fixture-descope-project";
    const created = await issue(env, "signup", "https://gateway.test.spineworkspace.com");
    const call = (token: string) => gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/spine-network/tools/store_in_spine", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ arguments: { title: "Local fixture observation" } }),
    }), env, context);
    const claims = { sub: created.user.id, tenant_id: created.tenant.id, role: "owner", scope: "continuity:read", exp: Math.floor(Date.now() / 1000) + 60 };
    for (const [iss, aud] of [
      ["https://auth.spineworkspace.com", "https://mcp.spineworkspace.com"],
      ["https://auth.spineworkspace.com", "https://mcp.test.spineworkspace.com"],
      ["https://auth.test.spineworkspace.com", "https://mcp.spineworkspace.com"],
    ]) {
      const foreign = await signJWT({ ...claims, iss, aud }, undefined, secret);
      expect((await call(foreign)).status).toBe(401);
    }
    expect(env.MCP_CONNECTOR!.fetch).not.toHaveBeenCalled();
    const native = await signJWT({ ...claims, iss: "https://auth.test.spineworkspace.com", aud: "https://mcp.test.spineworkspace.com" }, undefined, secret);
    const delegated = await call(native);
    expect(delegated.status).toBe(200);
    expect(await delegated.json()).toMatchObject({ headers: {
      "x-tenant-id": created.tenant.id, "x-user-id": created.user.id,
      "x-workspace-id": created.workspace!.id, "x-oauth-scope": "continuity:read",
    } });
    const application = await call(created.token);
    expect(application.status).toBe(200);
    expect(await application.json()).toMatchObject({ headers: { "x-oauth-scope": "continuity:read continuity:write" } });
    expect(env.MCP_CONNECTOR!.fetch).toHaveBeenCalledTimes(2);
  });

  it("preserves configured identity verification for opaque access keys", async () => {
    const env = environment({ ...deploymentVars("test"), DESCOPE_PROJECT_ID: "fixture-descope-project" });
    const created = await issue(env, "signup", "https://gateway.test.spineworkspace.com");
    identity.resolve.mockResolvedValueOnce({ userId: created.user.id, email: "new@example.test",
      tenantId: created.tenant.id, membershipTenantIds: [created.tenant.id], roles: ["owner"],
      needsTenantSelection: false, surface: "spineworkspace-web" });
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/spine-network/tools/store_in_spine", {
      method: "POST", headers: { Authorization: "Bearer opaque-fixture-access-key", "content-type": "application/json" },
      body: JSON.stringify({ arguments: { title: "Local fixture observation" } }),
    }), env, context);
    expect(response.status).toBe(200);
    expect(identity.resolve).toHaveBeenCalledWith("opaque-fixture-access-key", expect.anything());
    expect(env.MCP_CONNECTOR!.fetch).toHaveBeenCalledOnce();
  });
});
