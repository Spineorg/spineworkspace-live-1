import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import { verifyNeonAuthJwt } from "@spineworkspace/types";
import app from "./index";
import type { Env } from "./context";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";

vi.mock("@spineworkspace/types", async (importOriginal) => ({
  ...await importOriginal<typeof import("@spineworkspace/types")>(),
  verifyNeonAuthJwt: vi.fn(),
}));

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
beforeEach(() => vi.mocked(verifyNeonAuthJwt).mockReset());

const base = "/v1/tenants/tenant-a";
const routes = [
  { method: "GET", path: base, body: undefined },
  { method: "PATCH", path: base, body: { name: "Renamed" } },
  { method: "GET", path: `${base}/workspaces`, body: undefined },
  { method: "POST", path: `${base}/workspaces`, body: { name: "Second" } },
  { method: "DELETE", path: `${base}/workspaces/workspace-a2`, body: undefined },
  { method: "GET", path: `${base}/onboarding`, body: undefined },
  { method: "PUT", path: `${base}/onboarding`, body: { steps: { identity: "complete" }, completed: false } },
  { method: "GET", path: `${base}/sso`, body: undefined },
  { method: "PUT", path: `${base}/sso`, body: { enabled: true, provider: "oidc", client_id: "fixture-client", client_secret: "replacement-fixture-secret" } },
  { method: "GET", path: `${base}/usage`, body: undefined },
  { method: "GET", path: "/context", body: undefined },
] as const;
type Route = { method: string; path: string; body?: unknown };

function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(readFileSync(new NodeURL("../migrations/0001_init_tenants.sql", import.meta.url), "utf8"));
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  raw.exec(`
    INSERT INTO tenants (id,name,slug,settings,metadata) VALUES
      ('tenant-a','Alpha','alpha','{"sso":{"client_secret":"fixture-secret"},"api_key":"fixture-key"}',
        '{"private_token":"fixture-token","unrelated":true,"onboarding":{"steps":{},"completed":false}}'),
      ('tenant-b','Beta','beta','{}','{}');
    INSERT INTO workspaces (id,tenant_id,name) VALUES
      ('workspace-a','tenant-a','Primary'), ('workspace-a2','tenant-a','Secondary'),
      ('workspace-b','tenant-b','Foreign');
    INSERT INTO tenant_users (id,tenant_id,principal_id,email,role,status) VALUES
      ('membership-a','tenant-a','user-a','a@example.test','owner','active'),
      ('membership-b','tenant-b','user-b','b@example.test','owner','active');
  `);
  raw.exec("UPDATE tenants SET plan='org' WHERE id='tenant-a'");
  const observations = { businessReads: 0, writes: 0, failAuthority: false };
  const scheduling: {
    beforeRun?: (sql: string) => void | Promise<void>;
    afterRun?: (sql: string) => void | Promise<void>;
  } = {};
  const db = {
    prepare(sql: string) {
      const authority = sql.includes("COALESCE(principal_id, id)");
      if (authority && observations.failAuthority) throw new Error("private database diagnostic");
      if (!authority && sql.trim().startsWith("SELECT")) observations.businessReads++;
      return {
        bind(...args: SQLInputValue[]) {
          return {
            first: async () => raw.prepare(sql).get(...args) ?? null,
            all: async () => ({ results: raw.prepare(sql).all(...args) }),
            run: async () => {
              observations.writes++;
              await scheduling.beforeRun?.(sql);
              const changes = Number(raw.prepare(sql).run(...args).changes);
              await scheduling.afterRun?.(sql);
              return { success: true, meta: { changes } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  const env = {
    DB: db, ENVIRONMENT: "test", CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET,
    NEON_AUTH_URL: "https://identity.example.test",
  } as Env;
  const snapshot = () => JSON.stringify({
    tenants: raw.prepare("SELECT * FROM tenants ORDER BY id").all(),
    workspaces: raw.prepare("SELECT * FROM workspaces ORDER BY id").all(),
  });
  async function request(route: Route, options: {
    headers?: Record<string, string>;
    noAssertion?: boolean;
    tenant?: string;
    principal?: string;
    claim?: Parameters<typeof assertionFor>[2];
    secret?: string;
    rawBody?: string;
  } = {}) {
    const text = options.rawBody ?? (route.body === undefined ? "" : JSON.stringify(route.body));
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (!options.noAssertion) {
      headers["x-iw-gateway-assertion"] = await assertionFor(
        options.tenant ?? "tenant-a", options.principal ?? "user-a",
        { method: route.method, path: route.path, bodyDigest: await digestContextRequestBody(text), ...options.claim },
        options.secret,
      );
    }
    Object.assign(headers, options.headers);
    return app.request(route.path, {
      method: route.method, headers, ...(text ? { body: text } : {}),
    }, env);
  }
  return { raw, env, observations, scheduling, snapshot, request };
}

describe.each(routes)("$method $path current tenant authority", (route) => {
  it.each<Record<string, string>>([{}, { "x-tenant-id": "tenant-a", "x-user-id": "user-a", "x-user-role": "owner" }])(
    "denies missing credentials even with claimed identity %j", async (headers) => {
      const f = fixture();
      const before = f.snapshot();
      const res = await f.request(route, { noAssertion: true, headers });
      expect(res.status).toBe(401);
      expect(f.observations.businessReads).toBe(0);
      expect(f.observations.writes).toBe(0);
      expect(f.snapshot()).toBe(before);
    },
  );

  it.each<Record<string, string>>([
    { "x-tenant-id": "tenant-b" },
    { "x-user-id": "user-b" },
  ])("denies a forged confirmation header %j", async (headers) => {
    const f = fixture();
    const res = await f.request(route, { headers });
    expect(res.status).toBe(403);
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });

  it("denies a different tenant's member", async () => {
    const f = fixture();
    // Even a signed request targeting tenant-a cannot confer user-b membership.
    const res = await f.request(route, { principal: "user-b" });
    expect(res.status).toBe(403);
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });

  it("rechecks current membership after an assertion was issued", async () => {
    const f = fixture();
    f.raw.exec("UPDATE tenant_users SET status='suspended' WHERE principal_id='user-a'");
    const res = await f.request(route);
    expect(res.status).toBe(403);
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });

  it("returns a controlled 503 without data or writes when authority is unavailable", async () => {
    const f = fixture();
    f.observations.failAuthority = true;
    const res = await f.request(route);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("private database diagnostic");
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });

  it("accepts a current bearer without requiring caller identity headers", async () => {
    const f = fixture();
    vi.mocked(verifyNeonAuthJwt).mockResolvedValue({ sub: "user-a", exp: 4_000_000_000, membershipTenantIds: ["tenant-a"] });
    const res = await f.request(route, { noAssertion: true, headers: { authorization: "Bearer verified-fixture" } });
    expect(res.status).toBe(route.method === "POST" ? 201 : 200);
    expect(verifyNeonAuthJwt).toHaveBeenCalledWith("verified-fixture", "https://identity.example.test");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("permits active member reads but denies shared settings writes", async () => {
    const f = fixture();
    f.raw.exec("UPDATE tenant_users SET role='member' WHERE principal_id='user-a'");
    const res = await f.request(route, { headers: { "x-user-role": "owner" } });
    expect(res.status).toBe(route.method === "GET" && !route.path.endsWith("/sso") ? 200 : 403);
    expect(f.observations.writes).toBe(0);
  });
});

describe("request-bound service assertions", () => {
  const route = routes[1];
  it.each([
    { method: "GET" }, { path: `${base}/onboarding` }, { bodyDigest: "different" },
    { tenantId: "tenant-b" }, { expiresAt: 1 },
  ])("rejects mismatched or expired signed claims %j", async (claim) => {
    const f = fixture();
    // The same principal has both memberships: the signed tenant still cannot change.
    f.raw.exec("INSERT INTO tenant_users(id,tenant_id,principal_id,email,role,status) VALUES('both','tenant-b','user-a','both@example.test','owner','active')");
    const res = await f.request(route, { claim });
    expect(res.status).toBe("tenantId" in claim ? 403 : 401);
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });

  it.each(["", "malformed", "wrong-secret", "missing-secret"])("does not fall back to bearer for %s assertion", async (kind) => {
    const f = fixture();
    vi.mocked(verifyNeonAuthJwt).mockResolvedValue({ sub: "user-a", exp: 4_000_000_000, membershipTenantIds: ["tenant-a"] });
    if (kind === "missing-secret") f.env.CONTEXT_GATEWAY_ASSERTION_SECRET = undefined;
    const res = await f.request(route, {
      headers: { authorization: "Bearer otherwise-valid", ...(["", "malformed"].includes(kind) ? { "x-iw-gateway-assertion": kind } : {}) },
      ...(kind === "wrong-secret" ? { secret: "incorrect-secret" } : {}),
    });
    expect(res.status).toBe(401);
    expect(verifyNeonAuthJwt).not.toHaveBeenCalled();
    expect(f.observations.writes).toBe(0);
  });
});

describe("administrative writes and independent readback", () => {
  it.each(["owner", "admin"])("persists allowed %s writes with safe tenant readback", async (role) => {
    const f = fixture();
    f.raw.prepare("UPDATE tenant_users SET role=? WHERE principal_id='user-a'").run(role);
    const patch = await f.request(routes[1]);
    expect(patch.status).toBe(200);
    const patchBody = await patch.text();
    expect(patchBody).not.toMatch(/fixture-secret|fixture-key|fixture-token|settings|metadata/);
    const read = await f.request(routes[0]);
    expect(await read.json()).toEqual({ tenant: {
      id: "tenant-a", name: "Renamed", slug: "alpha", plan: "org", status: "active",
      created_at: expect.any(String), updated_at: expect.any(String),
    } });
    expect((f.raw.prepare("SELECT name FROM tenants WHERE id='tenant-a'").get())?.name).toBe("Renamed");

    expect((await f.request(routes[6])).status).toBe(200);
    const progress = await f.request(routes[5]);
    expect(await progress.json()).toMatchObject({ tenantId: "tenant-a", onboarding: routes[6].body });
    const metadata = JSON.parse(String(f.raw.prepare("SELECT metadata FROM tenants WHERE id='tenant-a'").get()?.metadata));
    expect(metadata.unrelated).toBe(true);
    expect(metadata.onboarding.steps.identity).toBe("complete");

    const created = await f.request(routes[3]);
    expect(created.status).toBe(201);
    const createdBody = await created.json() as { workspace: { id: string } };
    expect(f.raw.prepare("SELECT tenant_id FROM workspaces WHERE id=?").get(createdBody.workspace.id)?.tenant_id).toBe("tenant-a");
    expect((await f.request(routes[4])).status).toBe(200);
    expect(f.raw.prepare("SELECT id FROM workspaces WHERE id='workspace-a2'").get()).toBeUndefined();
    expect(f.raw.prepare("SELECT name FROM workspaces WHERE id='workspace-b'").get()?.name).toBe("Foreign");

    expect((await f.request(routes[8])).status).toBe(200);
    const sso = await f.request(routes[7]);
    expect(await sso.json()).toEqual({ sso: {
      enabled: true, provider: "oidc", client_id: "fixture-client", client_secret: "********",
      enforce: false, configured_at: expect.any(String),
    } });
    const settings = JSON.parse(String(f.raw.prepare("SELECT settings FROM tenants WHERE id='tenant-a'").get()?.settings));
    expect(settings.api_key).toBe("fixture-key");
    expect(settings.sso.client_secret).toBe("replacement-fixture-secret");
  });

  it("returns safe context with a real workspace and no arbitrary settings", async () => {
    const f = fixture();
    const res = await f.request(routes[10]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tenantId: "tenant-a", workspaceId: "workspace-a", plan: "org",
      limits: expect.any(Object), features: [],
    });
  });

  it("verifies context workspace selection and refuses foreign or nonexistent workspaces", async () => {
    const f = fixture();
    for (const workspaceId of ["workspace-b", "missing"]) {
      const res = await f.request(routes[10], { headers: { "x-workspace-id": workspaceId } });
      expect(res.status).toBe(403);
    }
    const selected = await f.request(routes[10], { headers: { "x-workspace-id": "workspace-a2" } });
    expect(await selected.json()).toMatchObject({ workspaceId: "workspace-a2" });
    expect(f.observations.writes).toBe(0);
  });

  it("uses the verified tenant plan for usage and SSO entitlement without a tenant header", async () => {
    const f = fixture();
    const usage = await f.request(routes[9]);
    expect(await usage.json()).toMatchObject({ plan: "org", usage: { users: { current: 1, limit: 250 } } });
    f.raw.exec("UPDATE tenants SET plan='personal' WHERE id='tenant-a'");
    const denied = await f.request(routes[8]);
    expect(denied.status).toBe(403);
    expect(f.observations.writes).toBe(0);
  });

  it("recognizes Gateway's free signup plan as personal without granting paid SSO", async () => {
    const f = fixture();
    f.raw.exec("UPDATE tenants SET plan='free' WHERE id='tenant-a'");
    const usage = await f.request(routes[9]);
    expect(usage.status).toBe(200);
    expect(await usage.json()).toMatchObject({
      plan: "personal", usage: { users: { current: 1, limit: 1 } },
    });
    const context = await f.request(routes[10]);
    expect(context.status).toBe(200);
    expect(await context.json()).toMatchObject({ plan: "personal", limits: { users: 1 } });
    expect((await f.request(routes[8])).status).toBe(403);
    expect(f.observations.writes).toBe(0);
    expect(f.raw.prepare("SELECT plan FROM tenants WHERE id='tenant-a'").get()?.plan).toBe("free");
  });

  it("keeps unknown persisted plans unavailable instead of granting fallback entitlement", async () => {
    const f = fixture();
    f.raw.exec("UPDATE tenants SET plan='unknown' WHERE id='tenant-a'");
    for (const index of [8, 9, 10]) expect((await f.request(routes[index])).status).toBe(503);
    expect(f.observations.writes).toBe(0);
  });

  it("omits unexpected private SSO fields even for administrators", async () => {
    const f = fixture();
    f.raw.prepare("UPDATE tenants SET settings=? WHERE id='tenant-a'").run(JSON.stringify({
      sso: { enabled: true, client_secret: "fixture-secret", refresh_token: "private", nested: { apiKey: "private" } },
    }));
    const res = await f.request(routes[7]);
    expect(await res.json()).toEqual({ sso: { enabled: true, client_secret: "********" } });
  });

  it("does not fabricate a default workspace when none exists", async () => {
    const f = fixture();
    f.raw.exec("DELETE FROM workspaces WHERE tenant_id='tenant-a'");
    const res = await f.request(routes[10]);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "workspace_not_available" });
  });

  it("does not report a foreign workspace as deleted", async () => {
    const f = fixture();
    const res = await f.request({ method: "DELETE", path: `${base}/workspaces/workspace-b` });
    expect(res.status).toBe(404);
    expect(f.observations.writes).toBe(0);
  });

  it("preserves the only-workspace guard", async () => {
    const f = fixture();
    f.raw.exec("DELETE FROM workspaces WHERE id='workspace-a2'");
    const res = await f.request({ method: "DELETE", path: `${base}/workspaces/workspace-a` });
    expect(res.status).toBe(400);
    expect(f.raw.prepare("SELECT COUNT(*) AS total FROM workspaces WHERE tenant_id='tenant-a'").get()?.total).toBe(1);
  });

  it("atomically preserves one workspace when both remaining workspaces are deleted concurrently", async () => {
    const f = fixture();
    let arrivals = 0;
    let release: () => void = () => undefined;
    const bothDeletesReady = new Promise<void>((resolve) => { release = resolve; });
    f.scheduling.beforeRun = async (sql) => {
      if (!sql.startsWith("DELETE FROM workspaces")) return;
      arrivals++;
      if (arrivals === 2) release();
      // Both handlers have finished their preceding reads. SQLite executes the
      // actual deletes only after both reach this barrier.
      await bothDeletesReady;
    };
    const responses = await Promise.all([
      f.request({ method: "DELETE", path: `${base}/workspaces/workspace-a` }),
      f.request(routes[4]),
    ]);
    expect(arrivals).toBe(2);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(f.raw.prepare("SELECT COUNT(*) AS total FROM workspaces WHERE tenant_id='tenant-a'").get()?.total).toBe(1);
    expect(f.raw.prepare("SELECT name FROM workspaces WHERE id='workspace-b'").get()?.name).toBe("Foreign");
  });

  it("returns 404 for tenant PATCH when the independently read tenant does not exist", async () => {
    const f = fixture();
    f.raw.exec("DELETE FROM tenants WHERE id='tenant-a'");
    const res = await f.request(routes[1]);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Tenant not found" });
  });

  it.each([routes[1], routes[8]])("does not report a successful $method $path update when the tenant disappears before the write", async (route) => {
    const f = fixture();
    f.scheduling.beforeRun = (sql) => {
      if (sql.startsWith("UPDATE tenants")) f.raw.exec("DELETE FROM tenants WHERE id='tenant-a'");
    };
    const res = await f.request(route);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Tenant not found" });
  });

  it.each([routes[1], routes[8]])("requires successful $method $path readback even after a write affected one row", async (route) => {
    const f = fixture();
    f.scheduling.afterRun = (sql) => {
      if (sql.startsWith("UPDATE tenants")) f.raw.exec("DELETE FROM tenants WHERE id='tenant-a'");
    };
    const res = await f.request(route);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Tenant not found" });
  });

  it("reports changed SSO configuration instead of claiming its own stale result succeeded", async () => {
    const f = fixture();
    f.scheduling.afterRun = (sql) => {
      if (sql.startsWith("UPDATE tenants")) {
        f.raw.prepare("UPDATE tenants SET settings=? WHERE id='tenant-a'").run('{"sso":{"enabled":false}}');
      }
    };
    const res = await f.request(routes[8]);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "sso_configuration_changed" });
  });

  it.each([routes[1], routes[3], routes[6]])("rejects malformed JSON after authorization for $method $path", async (route) => {
    const f = fixture();
    const res = await f.request(route, { rawBody: "{" });
    expect(res.status).toBe(400);
    expect(f.observations.writes).toBe(0);
  });

  it("rejects oversized administrative input without effects", async () => {
    const f = fixture();
    vi.mocked(verifyNeonAuthJwt).mockResolvedValue({ sub: "user-a", exp: 4_000_000_000, membershipTenantIds: ["tenant-a"] });
    const res = await f.request(routes[1], {
      rawBody: JSON.stringify({ name: "x".repeat(17_000) }), noAssertion: true,
      headers: { authorization: "Bearer verified-fixture" },
    });
    expect(res.status).toBe(413);
    expect(f.observations.writes).toBe(0);
  });

  it("retires legacy creation without creating unrelated identities or touching storage", async () => {
    const f = fixture();
    const before = f.snapshot();
    const res = await f.request({ method: "POST", path: "/v1/tenants", body: { name: "Fake", slug: "fake", email: "caller@example.test" } }, { noAssertion: true });
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ error: "tenant_creation_unsupported", endpoint: "/api/v1/onboarding/workspace" });
    expect(f.snapshot()).toBe(before);
    expect(f.observations.businessReads).toBe(0);
    expect(f.observations.writes).toBe(0);
  });
});
