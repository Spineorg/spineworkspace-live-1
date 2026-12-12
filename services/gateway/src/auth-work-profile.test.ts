import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeAuthRequest } from "./auth";
import { signJWT } from "./lib/jwt";
import { allowedDomainsForRole } from "./domain-grants";
import { CANONICAL_SOLUTION_ENTRIES } from "@spineworkspace/workbench-config";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));

describe("verified membership work-profile persistence", () => {
  let raw: DatabaseSync;
  let tenantId: string;
  let principalId: string;
  let env: Parameters<typeof routeAuthRequest>[1];
  let beforeWrite: (() => void) | null;
  beforeEach(() => {
    tenantId = randomUUID(); principalId = randomUUID();
    beforeWrite = null;
    raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT, plan TEXT, updated_at TEXT, status TEXT NOT NULL DEFAULT 'active');
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT, principal_id TEXT, email TEXT,
        name TEXT, role TEXT, status TEXT, metadata TEXT, department TEXT, updated_at TEXT);
      CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, domains TEXT, industry TEXT, schema_version TEXT, subscription_tier TEXT, created_at TEXT, updated_at TEXT);`);
    raw.prepare("INSERT INTO tenants (id,name,slug,plan,updated_at) VALUES (?, 'Example organization', 'example', 'free', NULL)").run(tenantId);
    raw.prepare("INSERT INTO tenant_users VALUES (?, ?, ?, 'member@example.test', 'Member', 'owner', 'active', '{}', NULL, NULL)")
      .run(randomUUID(), tenantId, principalId);
    const db = { prepare(sql: string) { return { bind(...args: Array<string | number | null>) { return {
      async first() { return raw.prepare(sql).get(...args) ?? null; },
      async all() { return { results: raw.prepare(sql).all(...args) }; },
      async run() {
        const hook = beforeWrite; beforeWrite = null; hook?.();
        return { meta: { changes: Number(raw.prepare(sql).run(...args).changes) } };
      },
    }; } }; } };
    env = { DB: db, DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management" } as unknown as typeof env;
    identity.resolve.mockResolvedValue({ userId: principalId, email: "member@example.test", tenantId: null, roles: ["member"] });
  });
  afterEach(() => { raw.close(); vi.clearAllMocks(); });
  function update(body: unknown, token = "verified-fixture") {
    return routeAuthRequest(new Request("https://gateway.test/api/v1/auth/update", {
      method: "PATCH", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }), env);
  }
  it("uses the verified principal's existing membership and reads the durable role back", async () => {
    const response = await update({ work_profile: { role: "engineering", projectionId: "finance" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ work_profile: { role: "engineering", projectionId: "productengineering" } });
    const saved = raw.prepare("SELECT role, metadata FROM tenant_users WHERE tenant_id = ? AND principal_id = ?")
      .get(tenantId, principalId) as { role: string; metadata: string };
    expect(saved.role).toBe("owner");
    expect(JSON.parse(saved.metadata).work_profile).toEqual({ role: "engineering", projectionId: "productengineering" });
    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    expect(await me.json()).toMatchObject({ tenant_id: tenantId, allowed_domains: expect.arrayContaining(["productengineering", "personal"]), needs_work_profile: false });
  });
  it("denies a chosen domain outside the active membership grant without changing metadata", async () => {
    raw.prepare("UPDATE tenant_users SET role = 'member'").run();
    expect((await update({ work_profile: { role: "founder" } })).status).toBe(403);
    expect(raw.prepare("SELECT metadata FROM tenant_users").get()).toEqual({ metadata: "{}" });
  });
  it("does not regrant an explicitly revoked domain through profile self-selection", async () => {
    const metadata = { work_profile: { role: "sales-rep" }, allowed_domains: ["sales", "personal"], domain_roles: { version: 1, grants: { sales: { role: "revoked", decisionId: "decision-a", changedAt: "2026-11-11T09:00:00Z", changedBy: "admin-a" } } } };
    raw.prepare("UPDATE tenant_users SET role='member',metadata=?").run(JSON.stringify(metadata));
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(403);
    expect(raw.prepare("SELECT metadata FROM tenant_users").get()).toEqual({ metadata: JSON.stringify(metadata) });
  });
  it("rejects privilege and tenant fields alongside a work role", async () => {
    expect((await update({ work_profile: { role: "sales-rep" }, role: "admin", tenant_id: randomUUID() })).status).toBe(400);
  });
  it("does not choose a tenant when the principal has multiple unselected memberships", async () => {
    const secondTenant = randomUUID();
    raw.prepare("INSERT INTO tenants(id,name,status) VALUES (?, 'Second fixture', 'active')").run(secondTenant);
    raw.prepare("INSERT INTO tenant_users VALUES (?, ?, ?, 'member@example.test', 'Member', 'owner', 'active', '{}', NULL, NULL)")
      .run(randomUUID(), secondTenant, principalId);
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(409);
  });
  it("does not update a revoked membership", async () => {
    raw.prepare("UPDATE tenant_users SET status = 'revoked'").run();
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(403);
  });
  it("does not use a legacy row id to update another explicit principal's profile", async () => {
    raw.prepare("UPDATE tenant_users SET id = ?, principal_id = ?").run(principalId, randomUUID());
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });
  it("does not write or confirm a profile after the membership principal changes during the request", async () => {
    raw.prepare("UPDATE tenant_users SET id = ?").run(principalId);
    const replacementPrincipal = randomUUID();
    beforeWrite = () => { raw.prepare("UPDATE tenant_users SET principal_id = ?").run(replacementPrincipal); };
    const response = await update({ work_profile: { role: "sales-rep" } });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "work_profile_not_saved" });
    expect(raw.prepare("SELECT principal_id, metadata FROM tenant_users").get())
      .toEqual({ principal_id: replacementPrincipal, metadata: "{}" });
  });
  it.each([null, ""])("retains the legacy principal link when no explicit principal exists (%s)", async (legacyPrincipal) => {
    raw.prepare("UPDATE tenant_users SET id = ?, principal_id = ?").run(principalId, legacyPrincipal);
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(200);
  });
  it("persists organization and industry as descriptive context without changing membership or losing other metadata", async () => {
    raw.prepare("UPDATE tenant_users SET metadata = ?").run(JSON.stringify({ preference: "retain", membership_source: "verified_identity" }));
    const response = await update({ work_profile: { role: "sales-rep", organization: "Spine InnovTech", industry: "saas" } });
    expect(response.status).toBe(200);
    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    expect(await me.json()).toMatchObject({ user: { role: "owner" }, tenant_id: tenantId, work_profile: {
      role: "sales-rep", projectionId: "sales", organization: "Spine InnovTech", industry: "saas",
    } });
    const saved = raw.prepare("SELECT metadata FROM tenant_users").get() as { metadata: string };
    expect(JSON.parse(saved.metadata)).toMatchObject({ preference: "retain", membership_source: "verified_identity" });
    const tenantRow = raw.prepare("SELECT name FROM tenants WHERE id = ?").get(tenantId) as { name: string };
    expect(tenantRow.name).toBe("Example organization");
    expect(raw.prepare("SELECT * FROM tenant_spine_config WHERE tenant_id = ?").get(tenantId)).toBeUndefined();
  });
  it("does not bind a selected tenant by matching another principal's email", async () => {
    identity.resolve.mockResolvedValue({ userId: randomUUID(), email: "member@example.test", tenantId, roles: ["owner"] });
    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    expect(me.status).toBe(403);
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(403);
    expect(raw.prepare("SELECT metadata FROM tenant_users").get()).toEqual({ metadata: "{}" });
  });
  it("allows a member to select their own standard work role and persists allowed_domains (J-02)", async () => {
    raw.prepare("UPDATE tenant_users SET role = 'member'").run();
    const response = await update({ work_profile: { role: "sales-rep" } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      work_profile: { role: "sales-rep", projectionId: "sales" },
      allowed_domains: expect.arrayContaining(["sales", "personal"]),
      default_next: "/workspace/work/sales/dashboard",
    });
    const saved = raw.prepare("SELECT role, metadata FROM tenant_users WHERE tenant_id = ? AND principal_id = ?")
      .get(tenantId, principalId) as { role: string; metadata: string };
    expect(saved.role).toBe("member");
    const meta = JSON.parse(saved.metadata);
    expect(meta.work_profile).toEqual({ role: "sales-rep", projectionId: "sales" });
    expect(meta.allowed_domains).toEqual(expect.arrayContaining(["sales", "personal"]));

    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    expect(await me.json()).toMatchObject({
      tenant_id: tenantId,
      allowed_domains: expect.arrayContaining(["sales", "personal"]),
      needs_work_profile: false,
    });
  });
  describe.each([
    ["tam", "technical-account-success"], ["content", "content"],
    ["service", "service"], ["ops", "ops"],
  ])("distinct %s profile", (role, domain) => {
    it("requires a membership grant; a selected host cannot create access", async () => {
      raw.prepare("UPDATE tenant_users SET role = 'member'").run();
      const response = await update({ work_profile: { role } });
      expect(response.status).toBe(403);
      expect(raw.prepare("SELECT metadata FROM tenant_users").get()).toEqual({ metadata: "{}" });
    });
    it("persists and reads back the exact granted domain without changing membership role", async () => {
      raw.prepare("UPDATE tenant_users SET role = 'member', metadata = ?")
        .run(JSON.stringify({ allowed_domains: [domain, "personal"] }));
      const response = await update({ work_profile: { role } });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ work_profile: { role, projectionId: domain } });
      const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
      const body = await me.json() as any;
      expect(body.work_profile).toMatchObject({ role, projectionId: domain });
      expect(body.allowed_domains).toContain(domain);
      expect(raw.prepare("SELECT role FROM tenant_users").get()).toEqual({ role: "member" });
    });
  });

  it.each(["owner", "admin"])("offers every supported solution to %s before a presentation profile exists", async (membershipRole) => {
    raw.prepare("UPDATE tenant_users SET role = ?").run(membershipRole);
    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    const body = await me.json() as { available_work_roles: { role: string }[]; allowed_domains: string[]; needs_work_profile: boolean };
    expect(body.allowed_domains).toEqual(["personal"]);
    expect(body.needs_work_profile).toBe(true);
    expect(body.available_work_roles.map(option => option.role)).toEqual(expect.arrayContaining(["tam", "content", "service", "ops"]));
    for (const solution of CANONICAL_SOLUTION_ENTRIES) expect(allowedDomainsForRole(membershipRole)).toContain(solution.operationalProjection);
  });

  describe.each(["owner", "admin"])("new %s domain entry", membershipRole => {
    it.each([["tam", "technical-account-success"], ["content", "content"], ["service", "service"], ["ops", "ops"]])("persists and reopens %s without changing membership", async (role, domain) => {
      raw.prepare("UPDATE tenant_users SET role = ?").run(membershipRole);
      const response = await update({ work_profile: { role } });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ work_profile: { role, projectionId: domain }, default_next: `/workspace/work/${domain}/dashboard` });
      expect(raw.prepare("SELECT role FROM tenant_users").get()).toEqual({ role: membershipRole });
      const saved = raw.prepare("SELECT metadata FROM tenant_users").get() as { metadata: string };
      expect(JSON.parse(saved.metadata).work_profile).toEqual({ role, projectionId: domain });
      const reopened = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
      expect(await reopened.json()).toMatchObject({ user: { role: membershipRole }, work_profile: { role, projectionId: domain }, needs_work_profile: false, allowed_domains: expect.arrayContaining([domain, "personal"]) });
    });
  });

  it.each([null, { role: "sales-rep", projectionId: "sales" }])("offers explicitly granted restricted roles independently of the selected profile (%j)", async profile => {
    raw.prepare("UPDATE tenant_users SET role = 'member', metadata = ?").run(JSON.stringify({ allowed_domains: ["technical-account-success", "sales"], ...(profile ? { work_profile: profile } : {}) }));
    const me = await routeAuthRequest(new Request("https://gateway.test/api/v1/auth/me", { headers: { authorization: "Bearer verified-fixture" } }), env);
    const body = await me.json() as { available_work_roles: { role: string }[]; allowed_domains: string[] };
    expect(body.available_work_roles.map(option => option.role)).toContain("tam");
    expect(body.allowed_domains).not.toContain("technical-account-success");
    expect((await update({ work_profile: { role: "tam" } })).status).toBe(200);
  });

  it.each(["allowed_domains", "role", "status", "tenant_id", "principal_id", "department", "password_hash", "onboarding_complete", "preferences"])("rejects unsupported metadata key %s without writes", async key => {
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    const response = await update({ [key]: key === "allowed_domains" ? ["technical-account-success"] : "forged" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "work_profile_required" });
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("blocks grant escalation with a real signed legacy session and still denies the restricted profile", async () => {
    raw.prepare("UPDATE tenant_users SET role = 'member'").run();
    identity.resolve.mockResolvedValue(null);
    env.OAUTH_HS256_SECRET = "local-test-signing-material-only".repeat(2);
    const token = await signJWT({ iss: "https://auth.spineworkspace.com", aud: "https://app.spineworkspace.com", sub: principalId, tenant_id: tenantId, role: "member", scope: "", exp: Math.floor(Date.now() / 1000) + 600 }, undefined, env.OAUTH_HS256_SECRET);
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    expect((await update({ allowed_domains: ["technical-account-success"] }, token)).status).toBe(400);
    expect((await update({ work_profile: { role: "tam" } }, token)).status).toBe(403);
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
  });

  it("does not restore an explicit grant revoked while profile persistence is in flight", async () => {
    raw.prepare("UPDATE tenant_users SET role = 'member', metadata = ?").run(JSON.stringify({ allowed_domains: ["technical-account-success"] }));
    beforeWrite = () => { raw.prepare("UPDATE tenant_users SET metadata = ?").run(JSON.stringify({ allowed_domains: [] })); };
    expect((await update({ work_profile: { role: "tam" } })).status).toBe(503);
    expect(JSON.parse((raw.prepare("SELECT metadata FROM tenant_users").get() as { metadata: string }).metadata)).toEqual({ allowed_domains: [] });
  });

  it("does not confirm a profile after active membership is revoked during persistence", async () => {
    beforeWrite = () => { raw.prepare("UPDATE tenant_users SET status = 'revoked'").run(); };
    expect((await update({ work_profile: { role: "sales-rep" } })).status).toBe(503);
    expect(raw.prepare("SELECT status, metadata FROM tenant_users").get()).toEqual({ status: "revoked", metadata: "{}" });
  });
});

describe("explicit administrator domain decisions in sign-in projection", () => {
  it("takes precedence over stale allowed_domains and saved work profile", async () => {
    const { buildMeResponse } = await import("./auth");
    const metadata = { work_profile: { role: "sales-rep" }, allowed_domains: ["sales", "personal"], domain_roles: { version: 1, grants: { sales: { role: "revoked", decisionId: "decision-a", changedAt: "2026-11-11T09:00:00Z", changedBy: "admin-a" } } } };
    const me = buildMeResponse({ user: { id: "actor-a", role: "owner" }, tenant: { id: "tenant-a" }, tenantId: "tenant-a", membershipMetadata: metadata });
    expect(me.allowed_domains).not.toContain("sales");
    expect(me.work_profile).toBeNull();
    expect(me.needs_work_profile).toBe(true);
    expect(me.available_work_roles).not.toEqual(expect.arrayContaining([expect.objectContaining({ projectionId: "sales" })]));
  });
});
