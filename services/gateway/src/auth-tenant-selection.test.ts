import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));
// These runtime edges are unrelated to membership selection. No JWT, signing,
// audit, or bootstrap result below is presented as live provider verification.
vi.mock("./lib/safe-error", () => ({ internalErrorResponse: () => Response.json({ error: "unavailable" }, { status: 503 }) }));
vi.mock("./lib/jwt", () => ({ signJWT: vi.fn(), verifyJWT: vi.fn() }));
vi.mock("./effective-config-boot", () => ({ resolveIdentityProjectIdForRuntime: () => null }));

import { routeAuthRequest } from "./auth";
import { resolveRequestAuthority } from "./request-authority";
import type { Env } from "./index";

describe("Neon organization selection against active durable membership", () => {
  let raw: DatabaseSync;
  let env: Env;
  let allowProfileWrites: boolean;
  beforeEach(() => {
    allowProfileWrites = false;
    raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT, plan TEXT, status TEXT NOT NULL DEFAULT 'active');
      CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, email TEXT, name TEXT, role TEXT, status TEXT, metadata TEXT);`);
    raw.exec(`INSERT INTO tenants (id,name,slug,plan) VALUES ('tenant-a', 'Organization A', 'a', 'free'), ('tenant-b', 'Organization B', 'b', 'free'), ('tenant-c', 'Unrelated', 'c', 'free');
      INSERT INTO tenant_users VALUES ('membership-a','person','tenant-a','test@example.test','Person','member','active','{}'),
      ('membership-b','person','tenant-b','test@example.test','Person','admin','active','{"work_profile":{"role":"sales-manager"}}'),
      ('membership-c','someone-else','tenant-c','other@example.test','Other','owner','active','{}');`);
    raw.exec("ALTER TABLE tenant_users ADD COLUMN updated_at TEXT");
    const statement = (sql: string, params: unknown[] = []) => ({
      bind: (...args: unknown[]) => statement(sql, args),
      async all<T>() { return { results: raw.prepare(sql).all(...params as string[]) as T[] }; },
      async first<T>() { return raw.prepare(sql).get(...params as string[]) as T ?? null; },
      async run() {
        if (!allowProfileWrites) throw new Error("Selection must never write membership");
        return { meta: { changes: Number(raw.prepare(sql).run(...params as string[]).changes) } };
      },
    });
    env = { NEON_AUTH_URL: "https://auth.example.test/neondb/auth", DB: { prepare: (sql: string) => statement(sql) } } as unknown as Env;
    identity.resolve.mockResolvedValue({ userId: "person", email: "test@example.test", tenantId: "", membershipTenantIds: [], roles: [], needsTenantSelection: false, surface: "spineworkspace-web" });
  });
  afterEach(() => { raw.close(); vi.clearAllMocks(); });
  const request = (tenant?: string) => new Request("https://gateway.example.test/api/v1/auth/me", { headers: { authorization: "Bearer verified.fixture.signature", ...(tenant ? { "x-tenant-id": tenant } : {}) } });
  const profileRequest = (tenant?: string, role = "sales-manager") => new Request("https://gateway.example.test/api/v1/auth/update", {
    method: "PATCH",
    headers: { authorization: "Bearer verified.fixture.signature", "content-type": "application/json", ...(tenant ? { "x-tenant-id": tenant } : {}) },
    body: JSON.stringify({ work_profile: { role } }),
  });

  it("returns only this principal's active organization choices without selecting the first row", async () => {
    const response = await routeAuthRequest(request(), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: true, tenants: [{ id: "tenant-a", name: "Organization A" }, { id: "tenant-b", name: "Organization B" }] });
  });

  it("uses the selected membership's stored role/profile for identity and request authority", async () => {
    const response = await routeAuthRequest(request("tenant-b"), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tenant_id: "tenant-b", needsTenantSelection: false, user: { id: "person", role: "admin" }, work_profile: { role: "sales-manager" } });
    expect(await resolveRequestAuthority(request("tenant-b"), env)).toMatchObject({ ok: true, tenantId: "tenant-b", role: "admin", userId: "person" });
  });

  it("rejects an unrelated choice and rechecks revocation on every read", async () => {
    expect((await routeAuthRequest(request("tenant-c"), env)).status).toBe(403);
    raw.exec("UPDATE tenant_users SET status='revoked' WHERE tenant_id='tenant-b'");
    expect((await routeAuthRequest(request("tenant-b"), env)).status).toBe(403);
    expect(await resolveRequestAuthority(request("tenant-b"), env)).toMatchObject({ ok: false, status: 403 });
    const choices = await (await routeAuthRequest(request(), env)).json();
    expect(choices).toMatchObject({ tenant_id: "tenant-a", needsTenantSelection: false });
  });

  it("does not authorize a colliding legacy membership id bound to another principal", async () => {
    raw.exec("DELETE FROM tenant_users WHERE principal_id='person'; UPDATE tenant_users SET id='person' WHERE tenant_id='tenant-c'");
    expect((await routeAuthRequest(request("tenant-c"), env)).status).toBe(403);
    expect(await resolveRequestAuthority(request("tenant-c"), env)).toMatchObject({ ok: false, status: 403 });
  });

  it("retains true legacy rows only when the explicit principal binding is absent", async () => {
    raw.exec("DELETE FROM tenant_users WHERE principal_id='person'; UPDATE tenant_users SET id='person', principal_id=NULL WHERE tenant_id='tenant-c'");
    expect((await routeAuthRequest(request("tenant-c"), env)).status).toBe(200);
    expect(await resolveRequestAuthority(request("tenant-c"), env)).toMatchObject({ ok: true, tenantId: "tenant-c", role: "owner" });
  });

  it("distinguishes a new principal from an unauthorized requested tenant", async () => {
    raw.exec("DELETE FROM tenant_users WHERE principal_id='person'");
    expect((await routeAuthRequest(request("tenant-c"), env)).status).toBe(403);
    const response = await routeAuthRequest(request(), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: false });
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users WHERE principal_id='person'").get()).toEqual({ n: 0 });
  });

  it("preserves unresolved IdP ambiguity without offering claim-only choices or provisioning", async () => {
    raw.exec("DELETE FROM tenant_users WHERE principal_id='person'");
    identity.resolve.mockResolvedValue({ userId: "person", email: "test@example.test", tenantId: "", membershipTenantIds: ["tenant-a", "tenant-b"], roles: ["member"], needsTenantSelection: true });
    const response = await routeAuthRequest(request(), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: true, tenants: [], allowed_domains: [] });
    expect((await routeAuthRequest(request("tenant-a"), env)).status).toBe(403);
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users WHERE principal_id='person'").get()).toEqual({ n: 0 });
  });

  it("fails closed for rejected identity and unavailable membership store", async () => {
    identity.resolve.mockResolvedValueOnce(null);
    expect((await routeAuthRequest(request(), env)).status).toBe(401);
    expect((await routeAuthRequest(request("tenant-b"), { ...env, DB: undefined } as unknown as Env)).status).toBe(503);
  });

  it("saves a profile only in the selected active membership and confirms it on a fresh read", async () => {
    allowProfileWrites = true;
    raw.exec("UPDATE tenant_users SET metadata='{}' WHERE tenant_id='tenant-b'");
    const beforeA = raw.prepare("SELECT * FROM tenant_users WHERE tenant_id='tenant-a'").get();
    const saved = await routeAuthRequest(profileRequest("tenant-b"), env);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ success: true, work_profile: { role: "sales-manager", projectionId: "sales" } });
    expect(await (await routeAuthRequest(request("tenant-b"), env)).json()).toMatchObject({ tenant_id: "tenant-b", needs_work_profile: false, work_profile: { role: "sales-manager" } });
    expect(raw.prepare("SELECT * FROM tenant_users WHERE tenant_id='tenant-a'").get()).toEqual(beforeA);
  });

  it("accepts an active explicit profile selection even when IdP claims are ambiguous", async () => {
    allowProfileWrites = true;
    identity.resolve.mockResolvedValue({ userId: "person", email: "test@example.test", tenantId: "", membershipTenantIds: ["tenant-a", "tenant-b"], roles: ["owner"], needsTenantSelection: true });
    expect((await routeAuthRequest(profileRequest(), env)).status).toBe(409);
    expect((await routeAuthRequest(profileRequest("tenant-b"), env)).status).toBe(200);
  });

  it("rejects unrelated, revoked, and legacy-collision profile selections without changing any profile", async () => {
    allowProfileWrites = true;
    raw.exec("UPDATE tenant_users SET status='revoked' WHERE tenant_id='tenant-b'; UPDATE tenant_users SET id='person' WHERE tenant_id='tenant-c'");
    const before = raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all();
    expect((await routeAuthRequest(profileRequest("tenant-c"), env)).status).toBe(403);
    expect((await routeAuthRequest(profileRequest("tenant-b"), env)).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all()).toEqual(before);
  });

  it("uses the selected stored membership role, never another membership or the claimed role", async () => {
    allowProfileWrites = true;
    identity.resolve.mockResolvedValue({ userId: "person", email: "test@example.test", tenantId: "tenant-b", membershipTenantIds: ["tenant-a", "tenant-b"], roles: ["owner"], needsTenantSelection: false });
    expect((await routeAuthRequest(profileRequest("tenant-a", "founder"), env)).status).toBe(403);
    expect(raw.prepare("SELECT metadata FROM tenant_users WHERE tenant_id='tenant-a'").get()).toEqual({ metadata: "{}" });
  });

  it("rejects a disabled tenant for session renewal and profile updates", async () => {
    allowProfileWrites = true;
    raw.exec("UPDATE tenants SET status='suspended' WHERE id='tenant-b'");
    const before = raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all();
    expect((await routeAuthRequest(request("tenant-b"), env)).status).toBe(403);
    expect((await routeAuthRequest(profileRequest("tenant-b"), env)).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all()).toEqual(before);
  });

  it("keeps a Gateway-issued session's tenant binding pinned when the browser requests another tenant", async () => {
    allowProfileWrites = true;
    identity.resolve.mockResolvedValue(null);
    const { verifyJWT } = await import("./lib/jwt");
    vi.mocked(verifyJWT).mockResolvedValue({ valid: true, payload: {
      iss: "https://auth.example.test", aud: "https://app.example.test", sub: "person", tenant_id: "tenant-a",
      role: "member", scope: "", exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000),
    } });
    const before = raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all();
    expect((await routeAuthRequest(profileRequest("tenant-b"), { ...env, NEON_AUTH_URL: undefined })).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users ORDER BY tenant_id").all()).toEqual(before);
  });
});
