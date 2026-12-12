import { externalWorkspaceTenantId } from "./external-workspace";
const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it, vi } from "vitest";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";
import { signJWT } from "./lib/jwt";
import gateway from "./index";
import { ALL_DEPARTMENTS, allowedDomainsForRole } from "./domain-grants";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
const canonical = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("./spine-postgres", async (importOriginal) => ({
  ...await importOriginal<typeof import("./spine-postgres")>(),
  createCanonicalTenantRegistrar: () => canonical.register,
}));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));

/**
 * Universal entry model through the real Gateway handler (store shape mirrors
 * TEST-lane D1). A fresh identity: entry ⇒ onboard → onboarding provisions a
 * Base Workbench → entry ⇒ resume/new_workspace → the Work projection is a
 * valid empty state (200), not forbidden_view → manual Work is created and
 * listed. Isolation denials stay 403 and a non-member learns nothing.
 */
const DDL = `
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'active', settings TEXT NOT NULL DEFAULT '{}', metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, tenant_id TEXT);
CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
  email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_seen_at TEXT,
  UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));
CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'production',
  settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, domains TEXT, industry TEXT, department TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  schema_version TEXT DEFAULT 'v1', connected_connectors TEXT DEFAULT '[]', subscription_tier TEXT DEFAULT 'free');
CREATE TABLE spine_entities (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, entity_type TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT DEFAULT 'active', metadata TEXT, source_tool TEXT, source_id TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, data TEXT, source TEXT);
CREATE TABLE entity_spine (entity_spine_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, canonical_type TEXT NOT NULL,
  canonical_key TEXT NOT NULL, display_label TEXT NOT NULL, lifecycle_state TEXT, owner_user_id TEXT, primary_workspace_id TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}', classifications_json TEXT NOT NULL DEFAULT '[]',
  source_summary_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE active_work_context (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, context_id TEXT NOT NULL, role TEXT NOT NULL,
  department TEXT, route TEXT NOT NULL, view_id TEXT NOT NULL, context_type TEXT, entity_type TEXT, entity_id TEXT, work_id TEXT,
  event_type TEXT NOT NULL, event_id TEXT NOT NULL, occurred_at TEXT NOT NULL, correlation_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id));
CREATE TABLE tenant_integrations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, provider_config_key TEXT NOT NULL,
  nango_connection_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_by TEXT, workspace_id TEXT, metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE tenant_view_registry (tenant_id TEXT NOT NULL, view_id TEXT NOT NULL, view_version INTEGER NOT NULL DEFAULT 1,
  package_id TEXT NOT NULL, department_key TEXT NOT NULL, view_name TEXT NOT NULL, ui_pattern TEXT NOT NULL, root_entity_type TEXT,
  route_template TEXT NOT NULL, accepted_anchor_types_json TEXT NOT NULL DEFAULT '[]', data_contract_json TEXT NOT NULL,
  projection_query_json TEXT NOT NULL, fetch_plan_json TEXT NOT NULL, field_projection_json TEXT NOT NULL DEFAULT '{}',
  action_projection_json TEXT NOT NULL DEFAULT '{}', memory_policy_json TEXT NOT NULL DEFAULT '{}',
  evidence_policy_json TEXT NOT NULL DEFAULT '{}', cache_policy_json TEXT NOT NULL DEFAULT '{}',
  freshness_policy_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, view_id, view_version));
CREATE TABLE source_links (source_link_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, entity_spine_id TEXT, parent_source_link_id TEXT,
  source_type TEXT NOT NULL, source_layer TEXT NOT NULL, source_ref TEXT NOT NULL, source_chunk_ref TEXT, source_page_ref TEXT,
  source_timestamp_ref TEXT, link_reason TEXT NOT NULL, relevance_confidence REAL, linked_by TEXT NOT NULL, linked_by_user_id TEXT,
  approved_by_user_id TEXT, approval_id TEXT, is_primary INTEGER NOT NULL DEFAULT 0, display_label TEXT NOT NULL, thumbnail_url TEXT,
  preview_text TEXT, source_metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, expires_at TEXT);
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
      // node:sqlite treats D1 numbered placeholders as named parameters.
      const row = /\?\d+/.test(sql)
        ? raw.prepare(sql).get(Object.fromEntries(params.map((value, index) => [String(index + 1), value])))
        : raw.prepare(sql).get(...params);
      return (row as T | undefined) ?? null;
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
    async batch(statements: Array<{run(): Promise<unknown>}>) {
      raw.exec("BEGIN");
      try { const results=[]; for (const stmt of statements) results.push(await stmt.run()); raw.exec("COMMIT"); return results; }
      catch (error) { raw.exec("ROLLBACK"); throw error; }
    },
    prepare(sql: string) {
      return { ...statement(sql, []), bind: (...args: unknown[]) => statement(sql, args as Param[]) };
    },
  };
}

const SECRET = "x".repeat(48);
async function token(sub: string, email: string): Promise<string> {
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
    PROJECTION_INLINE_RESOLVERS: "true",
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    ALLOWED_ORIGINS: "http://localhost:3099",
  } as any;
}
const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
function call(path: string, bearer: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://gateway.test.spineworkspace.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, "content-type": "application/json", ...headers },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
}

describe.skipIf(!DatabaseSync)("universal entry through the Gateway (fresh user)", () => {
  it("recovers one missing workspace for an existing verified member under concurrent onboarding", async () => {
    const raw = sqliteDb();
    const configured = env(raw);
    const bearer = await token("recovering-member", "recovering-member@example.test");
    const first = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, ctx);
    const { tenant_id: tenantId } = await first.json() as { tenant_id: string };
    raw.prepare("DELETE FROM workspaces WHERE tenant_id = ?").run(tenantId);
    const responses = await Promise.all([1, 2].map(() => gateway.fetch(
      call("/api/v1/onboarding/workspace", bearer, "POST", { tenant_id: "unrelated-tenant", role: "owner" }), configured, ctx)));
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ tenant_id: tenantId, workspace_id: `ws-${tenantId}`, created: false });
    }
    expect(raw.prepare("SELECT COUNT(*) AS count FROM workspaces").get()).toEqual({ count: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS count FROM tenant_users").get()).toEqual({ count: 1 });
    raw.close();
  });

  it("reports unavailable storage instead of successful onboarding with a missing workspace", async () => {
    const raw = sqliteDb();
    const configured = env(raw);
    const bearer = await token("unavailable-workspace", "unavailable-workspace@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, ctx);
    raw.exec("DROP TABLE workspaces");
    const response = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, ctx);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "workspace_provisioning_failed", retryable: true });
    raw.close();
  });

  it("makes a verified D1 workspace usable before canonical registration settles", async () => {
    const raw = sqliteDb();
    let complete!: (value: { tenantId: string; created: boolean }) => void;
    canonical.register.mockReset().mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const tasks: Promise<unknown>[] = [];
    const context = { ...ctx, waitUntil: (task: Promise<unknown>) => { tasks.push(task); } };
    const configured = { ...env(raw), HYPERDRIVE: { connectionString: "fixture-only" },
      CANONICAL_REGISTRATION_TARGET: "hyperdrive:11111111111111111111111111111111:platform.tenants:v1" };
    const principal = "pending-canonical-owner";
    const bearer = await token(principal, `${principal}@example.test`);
    const response = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, context);
    expect(response.status).toBe(201);
    const body = await response.json() as { tenant_id: string; workspace_id: string };
    expect(body).toMatchObject({ created: true, canonical_tenant: "pending", base_workbench_provisioned: true });
    expect(raw.prepare("SELECT tenant_id, principal_id, status FROM tenant_users").get()).toEqual({
      tenant_id: body.tenant_id, principal_id: principal, status: "active",
    });
    expect(raw.prepare("SELECT id, tenant_id FROM workspaces").get()).toEqual({ id: body.workspace_id, tenant_id: body.tenant_id });
    expect(canonical.register).toHaveBeenCalledOnce();
    complete({ tenantId: body.tenant_id, created: true });
    await Promise.all(tasks);
    expect(raw.prepare("SELECT json_extract(metadata, '$.canonical_tenant_registration.state') AS state FROM tenants").get())
      .toEqual({ state: "completed" });
    raw.close();
  });

  it("resumes a failed durable registration from the real initial-data return path", async () => {
    const raw = sqliteDb();
    raw.exec(`CREATE TABLE tenant_connections (id TEXT, tenant_id TEXT, provider TEXT, connector_id TEXT,
      connection_type TEXT, status TEXT, authorization_status TEXT, granted_scopes TEXT,
      created_at TEXT, updated_at TEXT, workspace_id TEXT)`);
    const principal = "returning-canonical-owner";
    const bearer = await token(principal, `${principal}@example.test`);
    const tenantId = await externalWorkspaceTenantId(principal);
    canonical.register.mockReset().mockRejectedValueOnce(new Error("fixture-canonical-offline"))
      .mockResolvedValue({ tenantId, created: true });
    const tasks: Promise<unknown>[] = [];
    const context = { ...ctx, waitUntil: (task: Promise<unknown>) => { tasks.push(task); } };
    const configured = { ...env(raw), HYPERDRIVE: { connectionString: "fixture-only" },
      CANONICAL_REGISTRATION_TARGET: "hyperdrive:11111111111111111111111111111111:platform.tenants:v1" };
    expect((await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, context)).status).toBe(201);
    await Promise.all(tasks);
    expect(raw.prepare("SELECT json_extract(metadata, '$.canonical_tenant_registration.state') AS state FROM tenants").get())
      .toEqual({ state: "failed" });
    const duringBackoff = await gateway.fetch(call("/api/v1/workspace/initial-data", bearer), configured, context);
    expect(duringBackoff.status).toBe(200);
    expect(await duringBackoff.json()).toEqual({ providers: [] });
    expect(canonical.register).toHaveBeenCalledOnce();
    raw.prepare("UPDATE tenants SET metadata = json_set(metadata, '$.canonical_tenant_registration.retryAfter', 0)").run();
    const returning = await gateway.fetch(call("/api/v1/workspace/initial-data", bearer), configured, context);
    expect(returning.status).toBe(200);
    await Promise.all(tasks);
    expect(canonical.register).toHaveBeenCalledTimes(2);
    expect(raw.prepare("SELECT json_extract(metadata, '$.canonical_tenant_registration.state') AS state FROM tenants").get())
      .toEqual({ state: "completed" });
    raw.close();
  });

  it("keeps a saved work profile across selected-tenant session refresh and auth/me", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const principalId = "selected-sales-owner";
    const email = "selected-sales-owner@example.test";
    const demoBearer = await token(principalId, email);
    const provisioned = await gateway.fetch(call("/api/v1/onboarding/workspace", demoBearer, "POST"), e, ctx);
    const { tenant_id: tenantId } = await provisioned.json() as { tenant_id: string };
    raw.prepare("UPDATE tenant_users SET metadata = ? WHERE principal_id = ?")
      .run(JSON.stringify({ work_profile: { role: "sales-rep", projectionId: "sales" }, preference: "saved" }), principalId);
    identity.resolve.mockResolvedValue({
      userId: principalId, email, roles: ["member"], tenantId,
      membershipTenantIds: [tenantId], needsTenantSelection: false,
    });
    const configured = { ...e, DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management" };

    const entry = await gateway.fetch(call("/api/v1/entry?domain=sales", "verified-fixture"), configured, ctx);
    expect(entry.status).toBe(200);
    expect(await entry.json()).toMatchObject({
      role: "owner",
      allowed_domains: allowedDomainsForRole("owner", { work_profile: { role: "sales-rep" } }),
    });
    const me = await gateway.fetch(call("/api/v1/auth/me", "verified-fixture"), configured, ctx);
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      work_profile: { role: "sales-rep", projectionId: "sales" }, allowed_domains: [...ALL_DEPARTMENTS],
    });
    const saved = raw.prepare("SELECT role, metadata FROM tenant_users WHERE principal_id = ?").get(principalId) as { role: string; metadata: string };
    expect(saved.role).toBe("owner");
    expect(JSON.parse(saved.metadata)).toMatchObject({ work_profile: { role: "sales-rep" }, preference: "saved" });
    raw.close();
  });

  it.each(["revoked", "suspended"])("denies a selected-tenant session for a %s membership without reactivating it", async (status) => {
    const raw = sqliteDb();
    const e = env(raw);
    const principalId = `selected-${status}`;
    const email = `${principalId}@example.test`;
    const bearer = await token(principalId, email);
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    raw.prepare("UPDATE tenant_users SET status = ? WHERE principal_id = ?").run(status, principalId);
    const tenantId = await externalWorkspaceTenantId(principalId);
    identity.resolve.mockResolvedValue({
      userId: principalId, email, roles: ["owner"], tenantId,
      membershipTenantIds: [tenantId], needsTenantSelection: false,
    });
    const response = await gateway.fetch(call("/api/v1/entry?domain=sales", "verified-fixture"), {
      ...e, DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management",
    }, ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMBERSHIP_INACTIVE", retryable: false });
    expect(raw.prepare("SELECT status FROM tenant_users WHERE principal_id = ?").get(principalId)).toEqual({ status });
    raw.close();
  });

  it("denies selected-tenant entry when an email belongs to a different membership principal", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const email = "shared-address@example.test";
    const bearer = await token("original-owner", email);
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    const tenantId = await externalWorkspaceTenantId("original-owner");
    identity.resolve.mockResolvedValue({
      userId: "different-principal", email, roles: ["member"], tenantId,
      membershipTenantIds: [tenantId], needsTenantSelection: false,
    });
    const response = await gateway.fetch(call("/api/v1/entry?domain=sales", "verified-fixture"), {
      ...e, DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management",
    }, ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMBERSHIP_PRINCIPAL_MISMATCH", retryable: false });
    expect(raw.prepare("SELECT principal_id, role FROM tenant_users WHERE tenant_id = ?").get(tenantId))
      .toEqual({ principal_id: "original-owner", role: "owner" });
    raw.close();
  });

  it("keeps the owner's complete account when a Sales work profile is saved", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const bearer = await token("sales-owner", "sales-owner@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    raw.prepare("UPDATE tenant_users SET metadata = ? WHERE principal_id = ?")
      .run(JSON.stringify({ work_profile: { role: "sales-rep", projectionId: "finance" } }), "sales-owner");

    const permitted = await gateway.fetch(call("/api/v1/entry?domain=sales", bearer), e, ctx);
    expect(permitted.status).toBe(200);
    expect(await permitted.json()).toMatchObject({
      role: "owner",
      allowed_domains: allowedDomainsForRole("owner", { work_profile: { role: "sales-rep" } }),
      requested_domain_permitted: true,
    });
    const otherDomain = await gateway.fetch(call("/api/v1/entry?domain=finance", bearer, "GET", undefined, {
      "x-user-role": "owner", "x-iw-projection-hint": "finance",
    }), e, ctx);
    expect(await otherDomain.json()).toMatchObject({
      allowed_domains: allowedDomainsForRole("owner", { work_profile: { role: "sales-rep" } }),
      requested_domain_permitted: true,
    });
    raw.close();
  });

  it("exposes only Personal when an active owner has not chosen a work profile", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const bearer = await token("unselected-owner", "unselected-owner@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);

    const response = await gateway.fetch(call("/api/v1/entry?domain=sales", bearer), e, ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      role: "owner", allowed_domains: ["personal"], requested_domain_permitted: false,
    });
    raw.close();
  });

  it("denies entry to a revoked membership even when a signed session still names the tenant", async () => {
    const raw = sqliteDb();
    const e = { ...env(raw), OAUTH_HS256_SECRET: SECRET };
    const principalId = "revoked-owner";
    const tenantId = await externalWorkspaceTenantId(principalId);
    const bearer = await token(principalId, "revoked-owner@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    raw.prepare("UPDATE tenant_users SET status = 'revoked', metadata = ? WHERE principal_id = ?")
      .run(JSON.stringify({ work_profile: { role: "sales-rep" } }), principalId);
    const staleSession = await signJWT({
      iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com",
      sub: principalId, email: "revoked-owner@example.test", tenant_id: tenantId,
      role: "owner", scope: "", exp: Math.floor(Date.now() / 1000) + 600,
    }, undefined, SECRET);

    const response = await gateway.fetch(call("/api/v1/entry?domain=sales", staleSession, "GET", undefined, {
      Origin: "http://localhost:3099",
    }), e, ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "membership_required" });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3099");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(raw.prepare("SELECT status FROM tenant_users WHERE principal_id = ?").get(principalId))
      .toMatchObject({ status: "revoked" });
    raw.close();
  });

  it("denies signed-session entry when a legacy row id belongs to another explicit principal", async () => {
    const raw = sqliteDb();
    const e = { ...env(raw), OAUTH_HS256_SECRET: SECRET };
    const principalId = "legacy-collision-owner";
    const bearer = await token(principalId, "legacy-collision@example.test");
    const provisioned = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    const { tenant_id: tenantId } = await provisioned.json() as { tenant_id: string };
    raw.prepare("UPDATE tenant_users SET id = ?, principal_id = ?, metadata = ?")
      .run(principalId, "different-principal", JSON.stringify({ work_profile: { role: "sales-rep" } }));
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    const signedSession = await signJWT({
      iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com",
      sub: principalId, email: "legacy-collision@example.test", tenant_id: tenantId,
      role: "owner", scope: "", exp: Math.floor(Date.now() / 1000) + 600,
    }, undefined, SECRET);
    const response = await gateway.fetch(call("/api/v1/entry?domain=sales", signedSession), e, ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "membership_required" });
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
    raw.close();
  });

  it("onboard → Base Workbench → empty valid projection → manual Work → resume", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const bearer = await token("fresh-user-1", "fresh1@example.test");

    // No membership: entry is a valid 200 decision; other routes reveal nothing.
    const entry0 = await gateway.fetch(call("/api/v1/entry", bearer), e, ctx);
    expect(entry0.status).toBe(200);
    expect(await entry0.json()).toMatchObject({ decision: "onboard", memberships: [], active_tenant: null });
    const denied = await gateway.fetch(call("/api/v1/projections/profile?view=accounts&projection=account-success", bearer), e, ctx);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "No tenant context", code: "TENANT_REQUIRED" });

    const onboard = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    expect(onboard.status).toBe(201);
    expect(await onboard.json()).toMatchObject({
      tenant_id: await externalWorkspaceTenantId("fresh-user-1"),
      workspace_id: `ws-${await externalWorkspaceTenantId("fresh-user-1")}`,
      created: true,
      base_workbench_provisioned: true,
      workbench_state: "new_workspace",
    });

    const entry1 = (await (await gateway.fetch(call("/api/v1/entry", bearer), e, ctx)).json()) as any;
    expect(entry1).toMatchObject({
      decision: "resume",
      active_tenant: await externalWorkspaceTenantId("fresh-user-1"),
      active_workspace: `ws-${await externalWorkspaceTenantId("fresh-user-1")}`,
      role: "owner",
      workbench_state: "new_workspace",
      connections_count: 0,
      base_workbench: { provisioned: true },
    });

    // Choose an authorized department before opening its projection.
    raw.prepare("UPDATE tenant_users SET metadata = ? WHERE principal_id = ?")
      .run(JSON.stringify({ work_profile: { role: "cs-manager" } }), "fresh-user-1");
    // Authorized view whose active-entity requirement is unmet → 200 + empty state.
    const profile = await gateway.fetch(call("/api/v1/projections/profile?view=accounts&projection=account-success", bearer), e, ctx);
    expect(profile.status).toBe(200);
    const profileBody = (await profile.json()) as any;
    expect(profileBody.profile.status).toBe("configured");
    expect(profileBody.profile.emptyState).toMatchObject({ state: "awaiting_context", requirement: "active_entity" });
    expect(profileBody.workbench_state).toBe("new_workspace");
    expect(profileBody.next_actions).toContain("create_work");

    const dash = await gateway.fetch(call("/api/v1/pipeline/entities?limit=5", bearer), e, ctx);
    expect(dash.status).toBe(200);
    expect(await dash.json()).toMatchObject({ entities: [], workbench_state: "new_workspace" });

    const myWork0 = (await (await gateway.fetch(call("/api/v1/work", bearer), e, ctx)).json()) as any;
    expect(myWork0).toMatchObject({ items: [], workbench_state: "new_workspace", empty: true });

    const created = await gateway.fetch(
      call("/api/v1/work", bearer, "POST", { title: "First Work", objective: "Ship the pilot", due_date: "2026-11-15", note: "Kickoff" }),
      e,
      ctx
    );
    expect(created.status).toBe(201);
    const work = ((await created.json()) as any).work;
    const myWork1 = (await (await gateway.fetch(call("/api/v1/work", bearer), e, ctx)).json()) as any;
    expect(myWork1.items.map((i: any) => i.id)).toEqual([work.id]);
    expect(myWork1.workbench_state).toBe("unpopulated");

    const entry2 = (await (await gateway.fetch(call("/api/v1/entry", bearer), e, ctx)).json()) as any;
    expect(entry2).toMatchObject({ decision: "resume", workbench_state: "unpopulated", continuity: { active_work_id: work.id } });

    // Isolation denials remain 403.
    for (const other of ["iw-customer-zero", "tenant-demo-uat-acme"]) {
      const res = await gateway.fetch(call("/api/v1/workbench/actor", bearer, "GET", undefined, { "x-tenant-id": other }), e, ctx);
      expect(res.status).toBe(403);
    }
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_users WHERE tenant_id = 'iw-customer-zero'").get()).toEqual({ n: 0 });
  });

  it("a member of another tenant never sees this tenant's Work", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const a = await token("fresh-a", "a@example.test");
    const b = await token("fresh-b", "b@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", a, "POST"), e, ctx);
    await gateway.fetch(call("/api/v1/onboarding/workspace", b, "POST"), e, ctx);
    await gateway.fetch(call("/api/v1/work", a, "POST", { title: "A secret" }), e, ctx);
    const listB = (await (await gateway.fetch(call("/api/v1/work?scope=all", b), e, ctx)).json()) as any;
    expect(listB.items).toEqual([]);
  });

  it("fails closed when workspace scope is missing instead of using the tenant id", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const bearer = await token("missing-workspace", "missing@example.test");
    await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    raw.exec("DELETE FROM workspaces");
    for (const path of [
      "/api/v1/workbench/actor",
      "/api/v1/workbench/template-instances",
      "/api/v1/projections/profile?view=accounts&projection=account-success",
    ]) {
      const response = await gateway.fetch(call(path, bearer), e, ctx);
      expect(response.status, path).toBe(409);
      expect(await response.json()).toMatchObject({ code: "WORKSPACE_UNRESOLVED" });
    }
    const forwarded = vi.fn(async () => new Response("unexpected forwarding"));
    const response = await gateway.fetch(
      call("/api/v1/intelligence/ping", bearer, "GET", undefined, { "x-workspace-id": "forged-workspace" }),
      { ...e, INTELLIGENCE: { fetch: forwarded } }, ctx
    );
    expect(response.status).toBe(409);
    expect(forwarded).not.toHaveBeenCalled();
  });

  it("stamps the runtime workspace instead of accepting a forged workspace header", async () => {
    const raw = sqliteDb();
    const e = env(raw);
    const bearer = await token("workspace-owner", "owner@example.test");
    const onboard = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), e, ctx);
    const provisioned = await onboard.json() as { workspace_id: string; tenant_id: string };
    const response = await gateway.fetch(
      call("/api/v1/workbench/actor", bearer, "GET", undefined, {
        "x-workspace-id": "forged-workspace", "x-user-role": "admin", "x-actor-access": "admin",
      }), e, ctx
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      workspace_id: provisioned.workspace_id, tenant_id: provisioned.tenant_id, roles: ["owner"],
    });
    const forwarded = vi.fn(async (request: Request) => Response.json({
      workspace: request.headers.get("x-workspace-id"), access: request.headers.get("x-actor-access"),
    }));
    const proxyResponse = await gateway.fetch(
      call("/api/v1/intelligence/ping", bearer, "GET", undefined, { "x-workspace-id": "forged-workspace" }),
      { ...e, INTELLIGENCE: { fetch: forwarded } }, ctx
    );
    expect(proxyResponse.status).toBe(200);
    expect(await proxyResponse.json()).toEqual({ workspace: provisioned.workspace_id, access: "admin" });
  });

  it("does not reuse an organization solely because an unselected principal shares its email",async()=>{
    const raw=sqliteDb(), e=env(raw);
    await gateway.fetch(call("/api/v1/onboarding/workspace",await token("original","same@example.test"),"POST"),e,ctx);
    identity.resolve.mockResolvedValue({userId:"different",email:"same@example.test",roles:["member"],tenantId:null,needsTenantSelection:false});
    const response=await gateway.fetch(call("/api/v1/entry","verified-fixture"),{...e,DESCOPE_PROJECT_ID:"fixture-project"},ctx);
    expect(await response.json()).toMatchObject({decision:"onboard",active_tenant:null});
    raw.close();
  });
  it("preserves selection required for several D1 memberships without a selected identity tenant",async()=>{
    const raw=sqliteDb(),e=env(raw);
    for(const p of ["first","second"]) await gateway.fetch(call("/api/v1/onboarding/workspace",await token(p,`${p}@example.test`),"POST"),e,ctx);
    raw.prepare("UPDATE tenant_users SET principal_id = 'same'").run();
    identity.resolve.mockResolvedValue({userId:"same",email:"same@example.test",roles:["member"],tenantId:null,needsTenantSelection:false});
    const response=await gateway.fetch(call("/api/v1/onboarding/workspace","verified-fixture","POST"),{...e,DESCOPE_PROJECT_ID:"fixture-project"},ctx);
    expect(response.status).toBe(409);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenants").get()).toEqual({n:2});
    raw.close();
  });

});


describe.skipIf(!DatabaseSync)("semantic host facade authority", () => {
  it.each([
    ["full", "member", "continuity:read continuity:write"],
    ["full", "viewer", "continuity:read"],
    ["continuity:read", "owner", "continuity:read"],
    ["", "owner", ""],
  ])("maps session %s with membership %s to %s", async (scope, role, expected) => {
    const raw = sqliteDb();
    try {
      const e = env(raw);
      const provisioned = await gateway.fetch(call("/api/v1/onboarding/workspace", await token("facade-user", "facade@example.test"), "POST"), e, ctx);
      const { tenant_id: tenantId } = await provisioned.json() as { tenant_id: string };
      raw.prepare("UPDATE tenant_users SET role = ? WHERE principal_id = ?").run(role, "facade-user");
      const bearer = await signJWT({ iss: "https://auth.test.spineworkspace.com", aud: "https://app.test.spineworkspace.com", sub: "facade-user", tenant_id: tenantId, role: "owner", scope, exp: Math.floor(Date.now()/1000)+600 }, undefined, SECRET);
      const forwarded = vi.fn(async (_url: string, init: RequestInit) => Response.json({ headers: Object.fromEntries(new Headers(init.headers)) }));
      e.MCP_CONNECTOR = { fetch: forwarded }; e.GATEWAY_CONNECTOR_AUTH_SECRET = "test-gateway-secret";
      const response = await gateway.fetch(call("/api/v1/spine-network/tools/store_in_spine", bearer, "POST", { arguments: {} }, { "x-workspace-id": "forged", "x-user-role": "host", "x-oauth-scope": "internal continuity:approve", "x-host-adapter": "devin" }), e, ctx);
      expect(response.status).toBe(200);
      const body = await response.json() as { headers: Record<string,string> };
      expect(body.headers["x-oauth-scope"]).toBe(expected);
      expect(body.headers["x-user-role"]).toBe(role);
      expect(body.headers["x-user-id"]).toBe("facade-user");
      expect(body.headers["x-workspace-id"]).toBe((raw.prepare("SELECT id FROM workspaces WHERE tenant_id = ?").get(tenantId) as {id:string}).id);
      expect(body.headers["x-host-adapter"]).toBeUndefined();
      delete e.GATEWAY_CONNECTOR_AUTH_SECRET;
      expect((await gateway.fetch(call("/api/v1/spine-network/tools/store_in_spine", bearer, "POST"), e, ctx)).status).toBe(503);
      expect(forwarded).toHaveBeenCalledOnce();
    } finally { raw.close(); }
  });
  it("accepts scoped native MCP tokens with Descope configured and keeps the consent tenant", async () => {
    const raw = sqliteDb();
    try {
      const e = env(raw);
      const provisioned = await gateway.fetch(call("/api/v1/onboarding/workspace", await token("oauth-user", "oauth@example.test"), "POST"), e, ctx);
      const { tenant_id: tenantId } = await provisioned.json() as { tenant_id: string };
      e.DESCOPE_PROJECT_ID = "fixture-project"; e.GATEWAY_CONNECTOR_AUTH_SECRET = "fixture-channel";
      identity.resolve.mockResolvedValue(null);
      const forwarded = vi.fn(async (url: string, init: RequestInit) => Response.json({ url, headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(String(init.body)) }));
      e.MCP_CONNECTOR = { fetch: forwarded };
      for (const scope of ["continuity:read", ""]) {
        const bearer = await signJWT({ iss: "https://auth.test.spineworkspace.com", aud: "https://mcp.test.spineworkspace.com", sub: "oauth-user", tenant_id: tenantId, role: "owner", scope, exp: Math.floor(Date.now()/1000)+600 }, undefined, SECRET);
        const response = await gateway.fetch(call("/api/v1/spine-network/tools/store_in_spine", bearer, "POST", { arguments: {title: "Observation"} }), e, ctx);
        expect(response.status).toBe(200);
        const body = await response.json() as {url:string; headers: Record<string,string>; body:unknown};
        expect(body.url).toBe("https://mcp.internal/v1/continuity-bridge/tools/store_in_spine");
        expect(body.headers["x-oauth-scope"]).toBe(scope);
        expect(body.body).toEqual({arguments:{title:"Observation"}});
      }
      const foreign = await signJWT({ iss: "https://auth.test.spineworkspace.com", aud: "https://mcp.test.spineworkspace.com", sub: "oauth-user", tenant_id: "former-tenant", role: "owner", scope: "continuity:write", exp: Math.floor(Date.now()/1000)+600 }, undefined, SECRET);
      expect((await gateway.fetch(call("/api/v1/spine-network/tools/store_in_spine", foreign, "POST"), e, ctx)).status).toBe(403);
      expect(forwarded).toHaveBeenCalledTimes(2);
    } finally { raw.close(); }
  });
  it.each([false, true])("preserves the authenticated host boundary with explicit tenant selection %s", async (selectTenant) => {
    const raw = sqliteDb();
    try {
      const e = env(raw);
      const provisioned = await gateway.fetch(call("/api/v1/onboarding/workspace", await token("host-user", "host@example.test"), "POST"), e, ctx);
      const { tenant_id: tenantId } = await provisioned.json() as { tenant_id: string };
      identity.resolve.mockResolvedValue({ userId: "host-user", roles: ["host"], hostAdapter: "devin", tenantId, membershipTenantIds: [tenantId] });
      e.DESCOPE_PROJECT_ID = "test-project"; e.GATEWAY_CONNECTOR_AUTH_SECRET = "test-gateway-secret";
      const forwarded = vi.fn(async (_url: string, init: RequestInit) => Response.json({ headers: Object.fromEntries(new Headers(init.headers)) }));
      e.MCP_CONNECTOR = { fetch: forwarded };
      const selection: Record<string, string> = selectTenant ? { "x-tenant-id": tenantId } : {};
      const response = await gateway.fetch(call("/api/v1/handoff/tools/call", "host-key", "POST", { name: "fetch_secret_refs", arguments: {} }, selection), e, ctx);
      expect(response.status).toBe(200);
      const body = await response.json() as { headers: Record<string,string> };
      expect(body.headers["x-oauth-scope"].split(" ")).toContain("internal");
      expect(body.headers["x-host-adapter"]).toBe("devin");
      expect(body.headers["x-user-role"]).toBe("host");
      expect(body.headers["x-tenant-id"]).toBe(tenantId);
      const actor = await gateway.fetch(call("/api/v1/workbench/actor", "host-key", "GET", undefined, selection), e, ctx);
      expect(actor.status).toBe(403);
      expect(await actor.json()).toMatchObject({ error: "human_session_required" });

      expect((await gateway.fetch(call("/api/v1/handoff/tools/call", "host-key", "POST", { name: "fetch_secret_refs" }, { "x-tenant-id": "foreign-tenant" }), e, ctx)).status).toBe(403);
      raw.prepare("UPDATE tenant_users SET status = 'revoked' WHERE principal_id = ?").run("host-user");
      expect((await gateway.fetch(call("/api/v1/handoff/tools/call", "host-key", "POST", { name: "fetch_secret_refs" }, selection), e, ctx)).status).toBe(403);
      identity.resolve.mockResolvedValue(null);
      expect((await gateway.fetch(call("/api/v1/workbench/actor", "unverified", "GET", undefined, selection), e, ctx)).status).toBe(401);
      expect(forwarded).toHaveBeenCalledOnce();
    } finally { raw.close(); }
  });
  it("clears the workbench event heartbeat when the client cancels the stream", async () => {
    const raw = sqliteDb();
    const clear = vi.spyOn(globalThis, "clearInterval");
    try {
      const configured = env(raw);
      const bearer = await token("stream-member", "stream-member@example.test");
      const onboard = await gateway.fetch(call("/api/v1/onboarding/workspace", bearer, "POST"), configured, ctx);
      expect(onboard.status).toBe(201);
      const response = await gateway.fetch(call("/api/v1/workbench/events/stream", bearer), configured, ctx);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      await response.body?.cancel();
      expect(clear).toHaveBeenCalled();
    } finally {
      clear.mockRestore();
      raw.close();
    }
  });
  it("retires legacy host ingestion without forwarding to Loader", async () => {
    const raw = sqliteDb();
    try {
      const e = env(raw); e.LOADER = { fetch: vi.fn() };
      const response = await gateway.fetch(call("/api/v1/host-ingestion", "legacy", "POST"), e, ctx);
      expect(response.status).toBe(410); expect(e.LOADER.fetch).not.toHaveBeenCalled();
    } finally { raw.close(); }
  });
});
