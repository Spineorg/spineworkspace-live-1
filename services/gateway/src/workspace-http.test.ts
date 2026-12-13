import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { ProjectionCanvas } from "./projection-canvas";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
import { handleMemoryReview } from "../../pipeline/src/memory-review";
import { createPlatformClient } from "../../../packages/sdk/src/index";

const seam = vi.hoisted(() => ({ identity: vi.fn(), projection: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: seam.identity }));
vi.mock("./projections", async (original) => ({
  ...await original<typeof import("./projections")>(),
  resolveAuthenticatedProjectionContext: async (identity: unknown, origin: string) =>
    ["https://app.spineworkspace.com", "https://cs.preview.example", "https://tam.preview.example"].includes(origin)
      ? { status: "ok", context: identity } : { status: "forbidden" },
  routeProjectionRequest: seam.projection,
}));

const APP = "https://app.spineworkspace.com";
const CANVAS = "/api/v1/workspace/canvas";
const MEMORY = "/api/v1/workspace/memory-review/";
const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

/** Native HTTP handler + real SQLite membership/scoping/review; IdP and projection renderer are fixtures. */
describe("authenticated HTTP adapters for Web", () => {
  let raw: DatabaseSync;
  let env: Env;
  let review: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    raw = new DatabaseSync(":memory:");
    raw.exec(`
    CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT NOT NULL);
    INSERT INTO tenants VALUES ('tenant-a','active'),('tenant-b','active');
      CREATE TABLE tenant_users(id TEXT, principal_id TEXT, tenant_id TEXT, role TEXT, status TEXT, metadata TEXT);
      INSERT INTO tenant_users VALUES('m-a','person-a','tenant-a','member','active','{"team_ids":["team-a"]}');
      CREATE TABLE workspaces(id TEXT, tenant_id TEXT, type TEXT, created_at TEXT);
      INSERT INTO workspaces VALUES('workspace-a','tenant-a','production','2026-01-01');
      INSERT INTO workspaces VALUES('workspace-b','tenant-b','production','2026-01-01');
      CREATE TABLE action_proposals(id TEXT, tenant_id TEXT, action_type TEXT, parameters TEXT, priority TEXT,status TEXT,created_at TEXT);
      CREATE TABLE org_memory(id TEXT,tenant_id TEXT,topic TEXT,category TEXT,content TEXT,confidence REAL,lineage_ref TEXT,metadata TEXT,created_at TEXT,updated_at TEXT,requested_by TEXT,requested_at TEXT,request_source TEXT,request_reason TEXT,governance_state TEXT);
      INSERT INTO org_memory VALUES('candidate-a','tenant-a','A','facts','evidence',1,null,'{}','2026-01-01','2026-01-01','person-b','2026-01-01','host','review','staging');
      INSERT INTO org_memory VALUES('candidate-b','tenant-b','B','facts','private foreign',1,null,'{}','2026-01-01','2026-01-01','person-c','2026-01-01','host','review','staging');
      ALTER TABLE org_memory ADD COLUMN approved_by TEXT;
      ALTER TABLE org_memory ADD COLUMN approved_at TEXT;
      ALTER TABLE org_memory ADD COLUMN approved_content_hash TEXT;
      CREATE TABLE tenant_spine_config(tenant_id TEXT, governance_defaults TEXT);
      CREATE TABLE memory_promotion_audit(id TEXT,tenant_id TEXT,entity_id TEXT,signals TEXT,score REAL,category TEXT,promoted INTEGER,governance_state TEXT,rationale TEXT,decided_by TEXT,created_at TEXT);
    `);
    const statement = (sql: string, args: Array<string | number | null> = []) => ({
      bind: (...values: unknown[]) => statement(sql, values as Array<string | number | null>),
      async all<T>() { return { results: raw.prepare(sql).all(...args) as T[] }; },
      async first<T>() { return (raw.prepare(sql).get(...args) as T | undefined) ?? null; },
      async run() { return { meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }; },
    });
    const db = { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
    review = vi.fn(async (request: Request) => handleMemoryReview(request, { CACHE_DB: db }));
    env = {
      ENVIRONMENT: "test", DB: db,
      ALLOWED_ORIGINS: `${APP},https://cs.preview.example,https://tam.preview.example`,
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => {}) },
      PIPELINE_MEMORY_REVIEW: { fetch: review },
    } as unknown as Env;
    seam.identity.mockImplementation(async (token: string) => token === "verified-user-jwt" ? {
      userId: "person-a", email: "fixture@example.test", roles: ["owner"], tenantId: "",
      membershipTenantIds: [], needsTenantSelection: false, surface: "spineworkspace-web",
    } : null);
    seam.projection.mockImplementation(async (request: Request, _env: unknown, context: unknown) =>
      new URL(request.url).pathname.endsWith("/profile") ? Response.json({
        status: "configured", projectionId: "personal", selectedView: { id: "dashboard", path: "dashboard" },
        dimensions: {}, context,
      }) : Response.json({ workbench: { entities: { work: [
        { id: "team-row", metadata: { team_id: "team-a" } },
        { id: "other-team", metadata: { team_id: "team-b" } },
        { id: "other-private", metadata: { visibility: "private", owner_id: "person-b" } },
      ], account: [{ id: `${(context as { tenantId: string }).tenantId}:account-1`, name: "Fixture company" }] }, tasks: [], signals: [] }, context }));
  });
  afterEach(() => { raw.close(); vi.clearAllMocks(); });

  const call = (path: string, options: { body?: unknown; headers?: Record<string, string>; method?: string } = {}) =>
    gateway.fetch(new Request(`https://gateway.spineworkspace.com${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: { authorization: "Bearer verified-user-jwt", origin: APP, "content-type": "application/json", ...options.headers },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    }), env, ctx);

  const frontend = (origin: string, requestedTenantId: string) => createPlatformClient({
    baseUrl: "https://gateway.spineworkspace.com",
    getRequestContext: () => ({ accessToken: "verified-user-jwt", requestedTenantId }),
    credentials: "omit",
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Origin", origin);
      return gateway.fetch(new Request(input, { ...init, headers }), env, ctx);
    },
  });

  it("serves the same authorized account through independent CS and TAM SDK clients", async () => {
    raw.exec("UPDATE tenant_users SET role='owner'");
    const query = { projectionId: "account-success", viewPath: "accounts", scope: { scope: "organization" as const } };
    const cs = await frontend("https://cs.preview.example", "tenant-a").workspace.canvas(query);
    const tam = await frontend("https://tam.preview.example", "tenant-a").workspace.canvas(query);
    expect(cs.body.payload).toEqual(tam.body.payload);
    expect(cs).toMatchObject({ status: 200, body: { payload: {
      context: { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "person-a" },
      workbench: { entities: { account: [{ id: "tenant-a:account-1", name: "Fixture company" }] } },
    } } });
  });

  it("rechecks selected organization membership on each frontend SDK read", async () => {
    raw.exec("INSERT INTO tenant_users VALUES('m-b','person-a','tenant-b','owner','active','{}')");
    const client = frontend("https://tam.preview.example", "tenant-b");
    const query = { scope: { scope: "organization" as const } };
    expect(await client.workspace.canvas(query)).toMatchObject({ status: 200, body: { payload: {
      context: { tenantId: "tenant-b", workspaceId: "workspace-b" },
      workbench: { entities: { account: [{ id: "tenant-b:account-1" }] } },
    } } });
    raw.exec("UPDATE tenant_users SET status='revoked' WHERE tenant_id='tenant-b'");
    await expect(client.workspace.canvas(query)).rejects.toMatchObject({ status: 403 });
    await expect(frontend("https://cs.preview.example", "foreign").workspace.canvas(query)).rejects.toMatchObject({ status: 403 });
  });

  it.each([CANVAS, MEMORY + "pending"])("requires Authorization bearer on %s; cookies/trust headers cannot substitute", async (path) => {
    const response = await call(path, { ...(path === CANVAS ? { body: { op: "canvas" } } : {}), headers: {
      authorization: "", cookie: "iw_session=verified-user-jwt", "cf-access-jwt-assertion": "verified-user-jwt",
      "cf-worker": "trusted", "x-user-id": "person-a", "x-user-role": "owner", "x-tenant-id": "tenant-a",
    } });
    expect(response.status).toBe(401);
    expect(seam.identity).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it.each([CANVAS, MEMORY + "pending"])("rejects invalid bearer at %s", async (path) => {
    const response = await call(path, { ...(path === CANVAS ? { body: { op: "canvas" } } : {}), headers: { authorization: "Bearer forged" } });
    expect([401, 403]).toContain(response.status);
    expect(review).not.toHaveBeenCalled();
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it.each([CANVAS, MEMORY + "pending"])("rejects a foreign tenant hint at %s", async (path) => {
    const response = await call(path, { ...(path === CANVAS ? { body: { op: "canvas" } } : {}), headers: { "x-tenant-id": "tenant-b" } });
    expect(response.status).toBe(403);
    expect(review).not.toHaveBeenCalled();
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it.each([CANVAS, MEMORY + "pending"])("rejects revoked membership at %s", async (path) => {
    raw.exec("UPDATE tenant_users SET status='revoked'");
    expect((await call(path, path === CANVAS ? { body: { op: "canvas" } } : {})).status).toBe(403);
    expect(review).not.toHaveBeenCalled();
  });

  it("uses header identity and returns the unchanged canvas envelope", async () => {
    const response = await call(CANVAS, { body: { op: "projections", path: "/profile", bearerToken: "forged", requestedTenantId: "tenant-b", requestOrigin: "https://evil.example", userId: "person-b" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ status: 200, body: { context: { tenantId: "tenant-a", principalId: "person-a", workspaceId: "workspace-a" } } });
    expect(seam.identity.mock.calls[0][0]).toBe("verified-user-jwt");
  });

  it("accepts an active selected tenant and requires selection for multiple memberships", async () => {
    raw.exec("INSERT INTO tenant_users VALUES('m-b','person-a','tenant-b','member','active','{}')");
    expect((await call(MEMORY + "pending")).status).toBe(403);
    const response = await call(MEMORY + "pending", { headers: { "x-tenant-id": "tenant-b" } });
    expect(response.status).toBe(200);
    const body = await response.json() as { data: Array<{ id: string }> };
    expect(body.data.map(row => row.id)).toEqual(["candidate-b"]);
  });

  it("preserves authorized team filtering and denies forged team or organization access", async () => {
    const team = await call(CANVAS, { body: { op: "canvas", canvas: { scope: { scope: "team", teamId: "team-a" } } } });
    expect(team.status).toBe(200);
    expect(await team.json()).toMatchObject({ status: 200, body: { activeScope: "team", payload: { workbench: { entities: { work: [{ id: "team-row" }] } } } } });
    for (const scope of [{ scope: "team", teamId: "team-b" }, { scope: "organization" }]) {
      expect((await call(CANVAS, { body: { op: "canvas", canvas: { scope } }, headers: { "x-user-role": "owner" } })).status).toBe(403);
    }
  });

  it("preserves organization visibility while withholding another person's private rows", async () => {
    raw.exec("UPDATE tenant_users SET role='owner'");
    const response = await call(CANVAS, { body: { op: "canvas", canvas: { scope: { scope: "organization" } } } });
    const body = await response.json() as { body: { payload: { workbench: { entities: { work: Array<{ id: string }> } } } } };
    expect(response.status).toBe(200);
    expect(body.body.payload.workbench.entities.work.map(row => row.id)).toEqual(["team-row", "other-team"]);
  });

  it("rejects missing, invalid, or denied audience and never replaces a hostile Origin", async () => {
    for (const headers of [ { origin: "", "x-request-origin": APP }, { origin: "null", "x-request-origin": APP }, { origin: "https://evil.example", "x-request-origin": APP } ]) {
      expect((await call(CANVAS, { body: { op: "canvas" }, headers })).status).toBe(403);
    }
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("accepts the server-to-server x-request-origin transport when Origin is absent", async () => {
    const response = await gateway.fetch(new Request(`https://gateway.spineworkspace.com${CANVAS}`, {
      method: "POST",
      headers: { authorization: "Bearer verified-user-jwt", "x-request-origin": APP, "content-type": "application/json" },
      body: JSON.stringify({ op: "projections", path: "/profile" }),
    }), env, ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 200, body: { context: { tenantId: "tenant-a" } } });
  });

  it("retains equivalent results through the existing Worker RPC", async () => {
    const input = { op: "projections" as const, path: "/profile" };
    const http = await call(CANVAS, { body: input });
    const rpc = await new ProjectionCanvas(ctx, env).query({ ...input, bearerToken: "verified-user-jwt", requestOrigin: APP });
    expect(await http.json()).toEqual(rpc);
  });

  it("rejects malformed/oversized JSON and invalid work scope without silently downgrading", async () => {
    for (const body of [{ op: "write" }, { op: "canvas", canvas: { scope: { scope: "global" } } }, []])
      expect((await call(CANVAS, { body })).status).toBe(400);
    expect((await call(CANVAS, { body: { op: "canvas", padding: "x".repeat(66000) } })).status).toBe(413);
    expect((await call(CANVAS, { body: { op: "canvas" }, headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("does not expose a generic proxy or new write method", async () => {
    expect((await call(MEMORY + "raw-db")).status).toBe(404);
    expect((await call(CANVAS)).status).toBe(405);
    expect((await call(MEMORY + "pending", { body: {} })).status).toBe(405);
    expect(review).not.toHaveBeenCalled();
  });

  it("lists only selected-tenant candidates and does not forward caller trust fields", async () => {
    const response = await call(MEMORY + "pending?tenant_id=tenant-b", { headers: { "x-user-id": "person-b", "x-workspace-id": "foreign", "cf-worker": "spoof" } });
    expect(response.status).toBe(200);
    const body = await response.json() as { data: Array<{ id: string }> };
    expect(body.data.map(row => row.id)).toEqual(["candidate-a"]);
    const request = review.mock.calls[0][0] as Request;
    expect(request.headers.get("x-tenant-id")).toBe("tenant-a");
    expect(request.headers.get("cf-worker")).toBeNull();
    expect(request.headers.get("authorization")).toBeNull();
    expect(new URL(request.url).search).toBe("");
  });

  it("binds a decision to the verified reviewer and preserves the persisted audit", async () => {
    const response = await call(MEMORY + "decision", { body: { memory_id: "candidate-a", decision: "approve", reviewer_id: "forged", tenant_id: "tenant-b" } });
    expect(response.status).toBe(200);
    expect(raw.prepare("SELECT decided_by,tenant_id FROM memory_promotion_audit").get()).toEqual({ decided_by: "person-a", tenant_id: "tenant-a" });
    expect(raw.prepare("SELECT governance_state FROM org_memory WHERE id='candidate-a'").get()).toEqual({ governance_state: "approved" });
  });

  it("reads approved memory with only the supported filter parameters", async () => {
    await call(MEMORY + "decision", { body: { memory_id: "candidate-a", decision: "approve" } });
    const response = await call(MEMORY + "approved?limit=1&tenant_id=tenant-b&reviewer_id=forged");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: "candidate-a" }] });
    const request = review.mock.calls[1][0] as Request;
    expect(new URL(request.url).search).toBe("?limit=1");
    expect(request.headers.get("x-tenant-id")).toBe("tenant-a");
  });

  it("preserves separation of duties even if a different reviewer is forged", async () => {
    raw.exec("UPDATE org_memory SET requested_by='person-a' WHERE id='candidate-a'");
    const response = await call(MEMORY + "decision", { body: { memory_id: "candidate-a", decision: "approve", reviewer_id: "person-b" } });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "separation_of_duties_violation" });
    expect(raw.prepare("SELECT count(*) AS n FROM memory_promotion_audit").get()).toEqual({ n: 0 });
  });

  it("preserves foreign-candidate and stale-content refusals", async () => {
    expect((await call(MEMORY + "decision", { body: { memory_id: "candidate-b", decision: "approve" } })).status).toBe(404);
    expect((await call(MEMORY + "decision", { body: { memory_id: "candidate-a", decision: "approve", content_hash: "0".repeat(64) } })).status).toBe(409);
    expect(raw.prepare("SELECT count(*) AS n FROM memory_promotion_audit").get()).toEqual({ n: 0 });
  });

  it("fails closed when the private binding, workspace or membership store is unavailable", async () => {
    delete env.PIPELINE_MEMORY_REVIEW;
    expect((await call(MEMORY + "pending")).status).toBe(503);
    raw.exec("DELETE FROM workspaces");
    expect((await call(MEMORY + "pending")).status).toBe(403);
    env.DB = { prepare() { throw new Error("offline"); } } as unknown as D1Database;
    expect((await call(MEMORY + "pending")).status).toBe(503);
    expect(review).not.toHaveBeenCalled();
  });
});
