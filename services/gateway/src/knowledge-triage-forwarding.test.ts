/** Real Gateway routing and SQLite membership; identity/provider are fixtures. */
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));
const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

describe("Gateway triage decision forwarding", () => {
  let db: DatabaseSync;
  let env: Env;
  const target = vi.fn(async (_request: Request) => Response.json({ decision: "fixture" }));
  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External requests are forbidden"); }));
    db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT,slug TEXT,plan TEXT,status TEXT,settings TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,type TEXT,settings TEXT,created_at TEXT,updated_at TEXT);
      INSERT INTO tenants(id,name,slug,plan,status) VALUES ('tenant-review','Fixture','fixture','free','active');
      INSERT INTO tenant_users(id,tenant_id,principal_id,email,name,role,status,metadata)
        VALUES ('member-review','tenant-review','user-review','review@example.test','Review','member','active','{}');
      INSERT INTO workspaces(id,tenant_id,name) VALUES ('workspace-review','tenant-review','Review');`);
    const stmt = (sql: string, params: any[] = []): any => ({
      bind: (...values: any[]) => stmt(sql, values),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    });
    env = {
      ENVIRONMENT: "test", DESCOPE_PROJECT_ID: "fixture-project",
      DESCOPE_MANAGEMENT_KEY: "fixture-management", DB: { prepare: (sql: string) => stmt(sql) },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn() },
      KNOWLEDGE: { fetch: target }, GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-review-assertion",
    } as unknown as Env;
    identity.resolve.mockResolvedValue({ userId: "user-review", email: "review@example.test",
      tenantId: "tenant-review", membershipTenantIds: ["tenant-review"], roles: ["member"],
      needsTenantSelection: false, surface: "spineworkspace-web" });
  });
  afterEach(() => { db.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const patch = (extra: Record<string, string> = {}) => gateway.fetch(new Request(
    "https://gateway.test.spineworkspace.com/api/v1/knowledge/triage/review-item", {
      method: "PATCH", headers: { authorization: "Bearer fixture-identity", "content-type": "application/json", ...extra },
      body: JSON.stringify({ action: "approve", expected_revision: "seen-revision" }),
    }), env, ctx);

  it("resolves workspace without a caller header and stamps only verified identity/assertion", async () => {
    const response = await patch({ "x-user-role": "owner", "cf-worker": "forged-worker", "x-iw-gateway-auth": "forged-secret" });
    expect(response.status).toBe(200);
    const request = target.mock.calls[0][0];
    expect(new URL(request.url).pathname).toBe("/v1/triage/review-item");
    expect(Object.fromEntries(request.headers)).toMatchObject({
      "x-tenant-id": "tenant-review", "x-user-id": "user-review", "x-user-role": "member",
      "x-workspace-id": "workspace-review", "cf-worker": "spineworkspace-gateway",
      "x-iw-gateway-auth": "fixture-review-assertion",
    });
    expect(await request.json()).toEqual({ action: "approve", expected_revision: "seen-revision" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ["GET", "/api/v1/knowledge/conversations", "/iq/conversations"],
    ["POST", "/api/v1/knowledge/conversations", "/iq/conversations"],
    ["GET", "/api/v1/knowledge/private-memories", "/iq/memories"],
  ])("forwards private %s %s with resolved workspace and verified service headers", async (method,path,expected) => {
    const response=await gateway.fetch(new Request(`https://gateway.test.spineworkspace.com${path}`,{
      method,headers:{authorization:"Bearer fixture-identity","content-type":"application/json","cf-worker":"forged","x-iw-gateway-auth":"forged"},
      ...(method==="POST"?{body:JSON.stringify({title:"Private"})}:{}),
    }),env,ctx);
    expect(response.status).toBe(200);
    const request=target.mock.calls[0][0];
    expect(new URL(request.url).pathname).toBe(expected);
    expect(request.headers.get("x-workspace-id")).toBe("workspace-review");
    expect(request.headers.get("x-user-id")).toBe("user-review");
    expect(request.headers.get("cf-worker")).toBe("spineworkspace-gateway");
    expect(request.headers.get("x-iw-gateway-auth")).toBe("fixture-review-assertion");
  });
  it("does not forward when current membership is revoked", async () => {
    db.exec("UPDATE tenant_users SET status='revoked'");
    expect((await patch()).status).toBe(403);
    expect(target).not.toHaveBeenCalled();
  });
  it("does not substitute a caller-selected workspace when no authorized workspace exists", async () => {
    db.exec("DELETE FROM workspaces");
    expect((await patch({ "x-workspace-id": "forged-workspace" })).status).toBe(409);
    expect(target).not.toHaveBeenCalled();
  });
  it("fails before forwarding when the private assertion is missing", async () => {
    delete env.GATEWAY_CONNECTOR_AUTH_SECRET;
    expect((await patch({ "x-iw-gateway-auth": "caller-fallback" })).status).toBe(503);
    expect(target).not.toHaveBeenCalled();
  });
  it("resolves an asynchronous managed assertion", async () => {
    env.GATEWAY_CONNECTOR_AUTH_SECRET = { get: async () => "managed-review-assertion" } as never;
    expect((await patch()).status).toBe(200);
    expect(target.mock.calls[0][0].headers.get("x-iw-gateway-auth")).toBe("managed-review-assertion");
  });
  it("rejects invalid identity before forwarding", async () => {
    identity.resolve.mockResolvedValue(null);
    expect((await patch()).status).toBe(401);
    expect(target).not.toHaveBeenCalled();
  });
  it("rejects a conflicting tenant selection before forwarding", async () => {
    expect((await patch({ "x-tenant-id": "forged-tenant" })).status).toBe(403);
    expect(target).not.toHaveBeenCalled();
  });
  it("rejects a conflicting principal before forwarding", async () => {
    expect((await patch({ "x-user-id": "forged-user" })).status).toBe(403);
    expect(target).not.toHaveBeenCalled();
  });
});
