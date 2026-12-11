import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAccessMembership } from "./access-membership";
import { checkPermission, verifyAuth } from "../handlers/tools";
import app from "../index";

const access = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock("./access-auth", () => ({
  verifyAccessToken: access.verify,
  extractActorFromAccess: (payload: { sub: string; email?: string }) => ({ user_id: payload.sub, email: payload.email || payload.sub }),
}));

const databases: DatabaseSync[] = [];
afterEach(() => { databases.splice(0).forEach(db => db.close()); vi.clearAllMocks(); });

function fixture(rows: Array<[string, string, string, string, string]> = [["principal-a", "org-a", "person@example.test", "active", "analyst"]]) {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(`CREATE TABLE tenant_users (id TEXT PRIMARY KEY, principal_id TEXT,
    tenant_id TEXT NOT NULL, email TEXT NOT NULL, status TEXT NOT NULL, role TEXT,
    UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));`);
  rows.forEach(([principal, tenant, email, status, role], i) => raw.prepare("INSERT INTO tenant_users VALUES (?, ?, ?, ?, ?, ?)").run(`membership-${i}`, principal, tenant, email, status, role));
  const db = {
    prepare(sql: string) {
      return { bind(...values: Array<string | number | null>) {
        return {
          async all() { return { results: raw.prepare(sql).all(...values) }; },
          async first() { return raw.prepare(sql).get(...values) ?? null; },
        };
      } };
    },
  } as unknown as D1Database;
  return { db, raw };
}

describe("Access membership authority", () => {
  it("resolves the stored canonical principal and role through verified email", async () => {
    const { db } = fixture();
    expect(await resolveAccessMembership(db, { subject: "access-subject", email: " Person@Example.test " })).toEqual({ user_id: "principal-a", tenant_id: "org-a", role: "analyst" });
  });

  it("cannot choose another tenant by header", async () => {
    const { db } = fixture();
    expect(await resolveAccessMembership(db, { subject: "principal-a", requestedTenant: "org-other" })).toBeNull();
  });

  it("requires an authorized selection when the principal has multiple memberships", async () => {
    const { db } = fixture([
      ["principal-a", "org-a", "person@example.test", "active", "owner"],
      ["principal-a", "org-b", "person@example.test", "active", "member"],
    ]);
    expect(await resolveAccessMembership(db, { subject: "principal-a" })).toBeNull();
    expect(await resolveAccessMembership(db, { subject: "principal-a", requestedTenant: " org-b " })).toEqual({ user_id: "principal-a", tenant_id: "org-b", role: "member" });
  });

  it.each(["inactive", "revoked", "suspended"])("denies %s membership", async status => {
    const { db } = fixture([["principal-a", "org-a", "person@example.test", status, "owner"]]);
    expect(await resolveAccessMembership(db, { subject: "principal-a", email: "person@example.test", requestedTenant: "org-a" })).toBeNull();
  });

  it("does not recover an inactive principal through another principal's email membership", async () => {
    const { db } = fixture([
      ["principal-a", "org-a", "person@example.test", "revoked", "owner"],
      ["principal-b", "org-b", "person@example.test", "active", "owner"],
    ]);
    expect(await resolveAccessMembership(db, { subject: "principal-a", email: "person@example.test", requestedTenant: "org-b" })).toBeNull();
  });

  it("denies ambiguous email identities even when a tenant is requested", async () => {
    const { db } = fixture([
      ["principal-a", "org-a", "person@example.test", "active", "owner"],
      ["principal-b", "org-b", "person@example.test", "active", "owner"],
    ]);
    expect(await resolveAccessMembership(db, { subject: "access-subject", email: "person@example.test", requestedTenant: "org-a" })).toBeNull();
  });

  it("never invents tenants for unknown users or unavailable membership storage", async () => {
    const { db } = fixture();
    expect(await resolveAccessMembership(db, { subject: "unknown", email: "unknown@example.test" })).toBeNull();
    expect(await resolveAccessMembership(undefined, { subject: "principal-a", requestedTenant: "org-a" })).toBeNull();
    expect(await resolveAccessMembership({ prepare() { throw new Error("database unavailable"); } } as unknown as D1Database, { subject: "principal-a" })).toBeNull();
  });

  it("uses membership in the actual MCP auth path and ignores forged actor/role headers", async () => {
    const { db } = fixture();
    access.verify.mockResolvedValue({ sub: "access-subject", email: "person@example.test" });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const env = { DB: db, CF_ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com" };
    const authorized = await verifyAuth(null, null, false, log, env, "org-a", "forged-admin", "signed-access", "Admin", "internal");
    expect(authorized).toEqual({ tenant_id: "org-a", user_id: "principal-a", roles: ["analyst"] });
    expect(await verifyAuth(null, null, false, log, env, "org-other", null, "signed-access")).toBeNull();
    expect(await verifyAuth(null, null, false, log, { CF_ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com" }, "org-a", null, "signed-access")).toBeNull();
  });

  it("passes D1 through the protected HTTP middleware and MCP actor resolution", async () => {
    const { db } = fixture();
    access.verify.mockResolvedValue({ sub: "access-subject", email: "person@example.test" });
    const env = { DB: db, CF_ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com", ENVIRONMENT: "test", MCP_OAUTH_REQUIRED: "true" };
    const request = (tenant: string) => app.request("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Access-JWT-Assertion": "signed-access", "x-tenant-id": tenant },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test-access-client", version: "1" } } }),
    }, env);
    const allowed = await request("org-a");
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: expect.any(String) } } });
    expect((await request("org-other")).status).toBe(401);
  });

  it("maps stored roles at the permission boundary without upgrading unknown roles", () => {
    expect(checkPermission("get_my_continuity", ["member"])).toBe(true);
    expect(checkPermission("get_my_continuity", ["analyst"])).toBe(true);
    expect(checkPermission("get_my_continuity", ["owner"])).toBe(true);
    expect(checkPermission("get_my_continuity", ["unknown-role"])).toBe(false);
    expect(checkPermission("get_my_continuity", [""])).toBe(false);
    expect(checkPermission("get_my_continuity", ["viewer"])).toBe(false);
  });

  it("never upgrades a membership with a missing role to Member", async () => {
    const { db, raw } = fixture();
    raw.exec("UPDATE tenant_users SET role=NULL");
    expect(await resolveAccessMembership(db, { subject: "principal-a" })).toMatchObject({ role: "Viewer" });
  });

  it("does not authenticate a membership-row ID after its principal was relinked", async () => {
    const { db } = fixture();
    expect(await resolveAccessMembership(db, { subject: "membership-0", email: "former@example.test" })).toBeNull();
  });

  it.each([null, ""])("supports legacy row-ID identity with absent principal %s", async principal => {
    const { db, raw } = fixture();
    raw.prepare("UPDATE tenant_users SET principal_id=?").run(principal);
    expect(await resolveAccessMembership(db, { subject: "membership-0" })).toMatchObject({ user_id: "membership-0", tenant_id: "org-a" });
  });

  it("keeps protected writes restricted after role normalization", () => {
    expect(checkPermission("kb.write_session_summary", ["member"])).toBe(false);
    expect(checkPermission("kb.write_session_summary", ["analyst"])).toBe(false);
    expect(checkPermission("kb.write_session_summary", ["owner"])).toBe(true);
    expect(checkPermission("kb.write_session_summary", ["TriageBot"])).toBe(true);
    expect(checkPermission("kb.write_session_summary", ["unknown-role"])).toBe(false);
  });
});
