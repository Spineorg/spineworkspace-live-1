import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { ALL_DEPARTMENTS } from "./domain-grants";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
import { signJWT } from "./lib/jwt";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));

/** The IdP is a fixture; membership persistence and public Gateway routing are real. */
describe("public auth/me selected-tenant first login", () => {
  let raw: DatabaseSync;
  let env: Env;
  let tenantId: string;
  let principalId: string;
  let email: string;
  let rejectWrites: boolean;
  const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    tenantId = randomUUID(); principalId = randomUUID(); email = "invited@example.test";
    rejectWrites = false;
    raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active', settings TEXT DEFAULT '{}',
        metadata TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
        email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
        metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT, updated_at TEXT,
        UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
        type TEXT DEFAULT 'production', settings TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);`);
    raw.prepare("INSERT INTO tenants (id, name, slug) VALUES (?, 'Inviting organization', ?)").run(tenantId, tenantId);
    raw.prepare("INSERT INTO workspaces (id, tenant_id, name) VALUES (?, ?, 'Existing workspace')")
      .run(`workspace-${tenantId}`, tenantId);
    const statement = (sql: string, params: Array<string | number | null> = []) => ({
      bind: (...args: unknown[]) => statement(sql, args as Array<string | number | null>),
      async first<T>() { return (raw.prepare(sql).get(...params) as T | undefined) ?? null; },
      async all<T>() { return { results: raw.prepare(sql).all(...params) as T[] }; },
      async run() {
        if (rejectWrites) throw new Error("fixture_membership_write_failed");
        return { meta: { changes: Number(raw.prepare(sql).run(...params).changes) } };
      },
    });
    env = {
      ENVIRONMENT: "test", DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management",
      ALLOWED_ORIGINS: "https://app.spineworkspace.com", DB: { prepare: (sql: string) => statement(sql) },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    } as unknown as Env;
    identity.resolve.mockResolvedValue({
      userId: principalId, email, tenantId, membershipTenantIds: [tenantId], roles: ["member"],
      needsTenantSelection: false, surface: "spineworkspace-web",
    });
  });
  afterEach(() => { raw.close(); vi.clearAllMocks(); });

  function get(path = "/api/v1/auth/me", headers: Record<string, string> = {}) {
    return gateway.fetch(new Request(`https://gateway.test.spineworkspace.com${path}`, {
      headers: { Authorization: "Bearer verified-fixture", Origin: "https://app.spineworkspace.com", ...headers },
    }), env, ctx);
  }
  function seedMembership(status = "active", memberPrincipal = principalId, role = "admin") {
    raw.prepare(`INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata)
      VALUES (?, ?, ?, ?, 'Invited member', ?, ?, ?)`)
      .run(randomUUID(), tenantId, memberPrincipal, email, role, status,
        JSON.stringify({ work_profile: { role: "sales-manager" }, preference: "saved" }));
  }

  it("syncs an invited first login before returning the membership that session exchange reads", async () => {
    const response = await get("/api/v1/auth/me?tenant_id=browser-forgery", {
      "x-user-role": "owner",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { id: principalId, role: "member" }, tenant: { id: tenantId, name: "Inviting organization" },
      tenant_id: tenantId, profile: { tenant_id: tenantId }, allowed_domains: ["personal"], needs_work_profile: true,
    });
    expect(raw.prepare("SELECT tenant_id, principal_id, role, status FROM tenant_users").all()).toEqual([
      { tenant_id: tenantId, principal_id: principalId, role: "member", status: "active" },
    ]);
    const entry = await get("/api/v1/entry");
    expect(entry.status).toBe(200);
    expect(await entry.json()).toMatchObject({
      decision: "resume", active_tenant: tenantId, active_workspace: `workspace-${tenantId}`,
    });
  });

  it("rejects a requested tenant outside active membership without creating or relinking a row", async () => {
    const response = await get("/api/v1/auth/me", { "x-tenant-id": "browser-forgery", "x-user-role": "owner" });
    expect(response.status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").all()).toEqual([]);
  });

  it("leaves an existing active membership's role and profile unchanged", async () => {
    seedMembership();
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    rejectWrites = true;
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { role: "admin" }, allowed_domains: [...ALL_DEPARTMENTS], work_profile: { role: "sales-manager" },
    });
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it.each(["revoked", "suspended"])("does not restore a %s membership during first-login sync", async (status) => {
    seedMembership(status);
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    expect((await get()).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("denies an email collision with a different principal and leaves the membership untouched", async () => {
    seedMembership("active", randomUUID());
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    expect((await get()).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("does not treat a legacy row id as authority over a different explicit principal", async () => {
    seedMembership("active", randomUUID());
    raw.prepare("UPDATE tenant_users SET id = ? WHERE tenant_id = ?").run(principalId, tenantId);
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    expect((await get()).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("denies a legacy row id collision when identity is verified by a Gateway-issued session", async () => {
    seedMembership("active", randomUUID());
    raw.prepare("UPDATE tenant_users SET id = ? WHERE tenant_id = ?").run(principalId, tenantId);
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    identity.resolve.mockResolvedValue(null);
    env.OAUTH_HS256_SECRET = "x".repeat(48);
    const bearer = await signJWT({
      iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com",
      sub: principalId, email, tenant_id: tenantId, role: "owner", scope: "",
      exp: Math.floor(Date.now() / 1000) + 600,
    }, undefined, env.OAUTH_HS256_SECRET);
    expect((await get("/api/v1/auth/me", { Authorization: `Bearer ${bearer}` })).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("fails explicitly when verified membership cannot be persisted", async () => {
    rejectWrites = true;
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "MEMBERSHIP_SYNC_FAILED" });
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("does not sync a selected tenant absent from the verified IdP membership set", async () => {
    identity.resolve.mockResolvedValue({
      userId: principalId, email, tenantId, membershipTenantIds: [], roles: ["owner"], needsTenantSelection: false,
    });
    expect((await get()).status).toBe(403);
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("keeps a new identity without an IdP tenant available for dynamic workspace provisioning", async () => {
    identity.resolve.mockResolvedValue({
      userId: principalId, email, tenantId: "", membershipTenantIds: [], roles: ["member"], needsTenantSelection: false,
    });
    const response = await get("/api/v1/auth/me?tenant_id=browser-forgery");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { id: principalId }, tenant_id: null, needsTenantSelection: false, allowed_domains: [],
    });
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("leaves an ambiguous IdP membership set unselected and creates no membership", async () => {
    identity.resolve.mockResolvedValue({
      userId: principalId, email, tenantId: "", membershipTenantIds: [tenantId, randomUUID()],
      roles: ["member"], needsTenantSelection: true,
    });
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: true, tenants: [], allowed_domains: [] });
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("handles new user without tenant in JWT fallback path without throwing 500", async () => {
    identity.resolve.mockResolvedValue(null);
    env.OAUTH_HS256_SECRET = "x".repeat(48);
    const bearer = await signJWT({
      iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com",
      sub: principalId, email, role: "member", scope: "",
      exp: Math.floor(Date.now() / 1000) + 600,
    }, undefined, env.OAUTH_HS256_SECRET);
    const response = await get("/api/v1/auth/me", { Authorization: `Bearer ${bearer}` });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { id: principalId },
      tenant: null,
      tenant_id: null,
      needsTenantSelection: false,
      default_next: "/onboarding/welcome",
    });
  });

  it("resolves single existing membership in JWT fallback path when token omits tenant", async () => {
    seedMembership("active", principalId, "owner");
    identity.resolve.mockResolvedValue(null);
    env.OAUTH_HS256_SECRET = "x".repeat(48);
    const bearer = await signJWT({
      iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com",
      sub: principalId, email, role: "owner", scope: "",
      exp: Math.floor(Date.now() / 1000) + 600,
    }, undefined, env.OAUTH_HS256_SECRET);
    const response = await get("/api/v1/auth/me", { Authorization: `Bearer ${bearer}` });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      user: { id: principalId, role: "owner" },
      tenant: { id: tenantId },
      tenant_id: tenantId,
      work_profile: { role: "sales-manager" },
      needs_work_profile: false,
    });
  });
});
