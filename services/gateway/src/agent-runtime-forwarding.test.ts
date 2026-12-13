/** Real Gateway routing/membership SQL; IdP and target runtime are fixtures. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));
type FixtureStatement = {
  bind(...values: SQLInputValue[]): FixtureStatement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ results: Record<string, unknown>[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};
describe("Gateway authenticated runtime forwarding and Twin retirement", () => {
  let raw: DatabaseSync, env: Env, tenant: string, principal: string;
  const target = vi.fn(async (_request: Request) => Response.json({ owner: true }));
  const intelligence = vi.fn(async (_request: Request) => Response.json({ owner: true }));
  const ctx = {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    vi.clearAllMocks();
    tenant = randomUUID();
    principal = randomUUID();
    raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT,slug TEXT,plan TEXT,status TEXT,settings TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,type TEXT,settings TEXT,created_at TEXT,updated_at TEXT);`);
    raw
      .prepare(
        "INSERT INTO tenants(id,name,slug,plan,status) VALUES (?,'Fixture',?,'free','active')"
      )
      .run(tenant, tenant);
    raw
      .prepare(
        "INSERT INTO tenant_users(id,tenant_id,principal_id,email,name,role,status,metadata) VALUES (?,?,?,'user@example.test','User','member','active','{}')"
      )
      .run(randomUUID(), tenant, principal);
    raw
      .prepare("INSERT INTO workspaces(id,tenant_id,name) VALUES (?,?, 'Workspace')")
      .run(`workspace-${tenant}`, tenant);
    const stmt = (sql: string, params: SQLInputValue[] = []): FixtureStatement => ({
      bind: (...values: SQLInputValue[]) => stmt(sql, values),
      first: async () => raw.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: raw.prepare(sql).all(...params) }),
      run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...params).changes) } }),
    });
    env = {
      ENVIRONMENT: "test",
      DESCOPE_PROJECT_ID: "fixture-project",
      DESCOPE_MANAGEMENT_KEY: "fixture-management",
      ALLOWED_ORIGINS: "https://app.spineworkspace.com",
      DB: { prepare: (sql: string) => stmt(sql) },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn() },
      AGENT_RUNTIME: { fetch: target },
      INTELLIGENCE: { fetch: intelligence },
      SPINE: { fetch: target },
      KNOWLEDGE: { fetch: target },
      PIPELINE: { fetch: target },
      BFF: { fetch: target },
      HUB_CONTROLLER: { fetch: target },
      GATEWAY_CONNECTOR_AUTH_SECRET: "local-only-runtime-assertion",
    } as unknown as Env;
    identity.resolve.mockResolvedValue({
      userId: principal,
      email: "user@example.test",
      tenantId: tenant,
      membershipTenantIds: [tenant],
      roles: ["member"],
      needsTenantSelection: false,
      surface: "spineworkspace-web",
    });
  });
  afterEach(() => raw.close());
  const get = (extra: Record<string, string> = {}) =>
    gateway.fetch(
      new Request("https://gateway.test.spineworkspace.com/api/v1/cognitive/brain/state", {
        headers: {
          authorization: "Bearer verified-fixture",
          origin: "https://app.spineworkspace.com",
          ...extra,
        },
      }),
      env,
      ctx
    );
  it("sets private assertion and identity after verifying current membership", async () => {
    const res = await get({
      "cf-worker": "forged-worker",
      "x-iw-gateway-auth": "forged-secret",
      "x-user-role": "owner",
    });
    expect(res.status).toBe(200);
    const req = target.mock.calls[0]![0];
    expect(new URL(req.url).pathname).toBe(`/do/brain/${tenant}/state`);
    expect(req.headers.get("cf-worker")).toBe("spineworkspace-gateway");
    expect(req.headers.get("x-iw-gateway-auth")).toBe("local-only-runtime-assertion");
    expect(req.headers.get("x-tenant-id")).toBe(tenant);
    expect(req.headers.get("x-user-id")).toBe(principal);
    expect(req.headers.get("x-user-role")).toBe("member");
  });
  it("does not forward when the service assertion is missing", async () => {
    delete env.GATEWAY_CONNECTOR_AUTH_SECRET;
    expect((await get()).status).toBe(503);
    expect(target).not.toHaveBeenCalled();
  });
  it("does not forward a revoked participant", async () => {
    raw.prepare("UPDATE tenant_users SET status='revoked' WHERE principal_id=?").run(principal);
    expect((await get()).status).toBe(403);
    expect(target).not.toHaveBeenCalled();
  });

  it.each([
    ["root", "", "GET"],
    ["state", "/state", "GET"],
    ["proactive", "/proactive", "GET"],
    ["memories", "/memories", "GET"],
    ["config read", "/config", "GET"],
    ["config write", "/config", "POST"],
    ["same-user chat", "/{principal}/chat", "POST"],
    ["same-user state", "/{principal}/state", "GET"],
    ["trailing chat separator", "/chat/", "POST"],
    ["encoded chat separator", "%2Fchat", "POST"],
    ["encoded chat action", "/%63hat", "POST"],
    ["encoded same-user chat", "/{principal}%2Fchat", "POST"],
    ["unbound plan", "/plans/legacy-plan", "GET"],
  ])(
    "retires %s before either Twin runtime can receive the request",
    async (_label, suffix, method) => {
      const path = `/api/v1/cognitive/twin${suffix.replace("{principal}", principal)}`;
      const response = await gateway.fetch(
        new Request(`https://gateway.test.spineworkspace.com${path}`, {
          method,
          headers: {
            authorization: "Bearer verified-fixture",
            origin: "https://app.spineworkspace.com",
            "x-expected-workspace-id": `workspace-${tenant}`,
            "content-type": "application/json",
          },
          ...(method === "POST" ? { body: JSON.stringify({ message: "Fixture only" }) } : {}),
        }),
        env,
        ctx
      );
      expect(response.status).toBe(410);
      expect(await response.json()).toEqual({ error: "legacy_twin_retired" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(target).not.toHaveBeenCalled();
      expect(intelligence).not.toHaveBeenCalled();
    }
  );

  it("does not turn an explicit revoked-domain policy into a legacy alias fallback", async () => {
    raw.prepare("UPDATE tenant_users SET metadata=? WHERE principal_id=?").run(
      JSON.stringify({
        domain_roles: {
          version: 1,
          grants: {
            sales: {
              role: "revoked",
              decisionId: "decision-fixture",
              changedBy: "admin-fixture",
              changedAt: "2026-11-11T09:00:00Z",
            },
          },
        },
      }),
      principal
    );
    const response = await gateway.fetch(
      new Request(
        `https://gateway.test.spineworkspace.com/api/v1/cognitive/twin/${principal}/chat`,
        {
          method: "POST",
          body: JSON.stringify({ message: "Fixture only", entity_id: "sales-record" }),
          headers: { authorization: "Bearer verified-fixture", "content-type": "application/json" },
        }
      ),
      env,
      ctx
    );
    expect(response.status).toBe(410);
    expect(target).not.toHaveBeenCalled();
    expect(intelligence).not.toHaveBeenCalled();
  });

  function restrictDomains() {
    raw.prepare("UPDATE tenant_users SET metadata=? WHERE principal_id=?").run(
      JSON.stringify({
        domain_roles: {
          version: 1,
          grants: {
            sales: {
              role: "revoked",
              decisionId: "decision-fixture",
              changedBy: "admin-fixture",
              changedAt: "2026-11-11T09:00:00Z",
            },
          },
        },
      }),
      principal
    );
  }
  const businessRequest = (path: string, method = "GET", body?: string) =>
    new Request(`https://gateway.test.spineworkspace.com${path}`, {
      method,
      body,
      headers: {
        authorization: "Bearer verified-fixture",
        "x-expected-workspace-id": `workspace-${tenant}`,
        "content-type": "application/json",
      },
    });
  it.each([
    "/api/v1/spine/entities",
    "/api/v1/spine/%65ntities",
    "/api/v1/knowledge/documents",
    "/api/v1/pipeline/legacy-records",
    "/api/v1/analytics/records",
    "/api/v1/intelligence/signals",
    "/api/v1/cognitive/brain/state",
    "/api/legacy-business",
    "/api/v1/context-graph",
    "/api/v1/pipeline/entities",
    "/api/v1/spine/continuity-runs",
  ])("blocks unscoped business evidence %s before its owner", async (path) => {
    restrictDomains();
    const response = await gateway.fetch(businessRequest(path), env, ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "domain_evidence_not_supported" });
    expect(target).not.toHaveBeenCalled();
    expect(intelligence).not.toHaveBeenCalled();
  });
  it("rechecks a domain policy installed while the generic owner read was in flight", async () => {
    target.mockImplementationOnce(async () => {
      restrictDomains();
      return Response.json({ data: ["must-not-escape"] });
    });
    const response = await gateway.fetch(businessRequest("/api/v1/spine/entities"), env, ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "domain_evidence_not_supported" });
    expect(target).toHaveBeenCalledTimes(1);
  });
  it("preserves the unread mutation body when a legacy request still forwards", async () => {
    const body = JSON.stringify({ fixture: "exact original request" });
    target.mockImplementationOnce(async (request) =>
      Response.json({ received: await request.text() })
    );
    const response = await gateway.fetch(
      businessRequest("/api/legacy-business", "POST", body),
      env,
      ctx
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: body });
  });
});
