import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
import { __test__, routeWorkbenchCapabilityRequest } from "./workbench-capabilities";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));
const SECRET = "synthetic-pending-action-service-secret";
const PATH = "/api/v1/workbench/capability-plans?capabilityId=salesforce.account.update&viewId=accounts&entityId=account-1";
const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

describe("persisted Workbench pending action retrieval through Gateway", () => {
  let db: DatabaseSync, env: Env & { GOVERN: Fetcher; HERMES: Fetcher };
  let beforeRun: ((sql: string) => Promise<void>) | undefined;
  const principal = (tenantId = "tenant-a", userId = "user-a") => identity.resolve.mockResolvedValue({
    userId, email: `${userId}@example.test`, tenantId, membershipTenantIds: [tenantId],
    roles: ["manager"], needsTenantSelection: false, surface: "spineworkspace-web",
  });
  beforeEach(() => {
    resetEffectiveConfigBootForTests(); beforeRun = undefined;
    db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT, status TEXT DEFAULT 'active', plan TEXT DEFAULT 'free', settings TEXT DEFAULT '{}', metadata TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT, principal_id TEXT, email TEXT, name TEXT, role TEXT, status TEXT DEFAULT 'active', metadata TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT, type TEXT DEFAULT 'production', settings TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);`);
    db.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/012_workbench_runtime_wiring.sql", import.meta.url), "utf8"));
    db.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/027_workbench_action_ledger.sql", import.meta.url), "utf8"));
    for (const tenant of ["tenant-a", "tenant-b"]) {
      db.prepare("INSERT INTO tenants(id,name,slug) VALUES(?,?,?)").run(tenant, tenant, tenant);
      db.prepare("INSERT INTO workspaces(id,tenant_id,name) VALUES(?,?,?)").run(`workspace-${tenant}`, tenant, tenant);
      for (const user of ["user-a", "user-b"]) {
        db.prepare("INSERT INTO tenant_users(id,tenant_id,principal_id,email,name,role) VALUES(?,?,?,?,?,'manager')").run(`${tenant}-${user}`, tenant, user, `${user}@example.test`, user);
        db.prepare("INSERT INTO active_work_context(tenant_id,user_id,context_id,role,route,view_id,entity_type,entity_id,event_type,event_id,occurred_at,updated_at,expires_at) VALUES(?,?,?,'manager','/workspace/work/sales/accounts','accounts','account','account-1','focus','event-1','now','now',?)")
          .run(tenant, user, `ctx-${tenant}-${user}`, new Date(Date.now() + 3600000).toISOString());
      }
      db.prepare("INSERT INTO tenant_integrations(id,tenant_id,provider_config_key,nango_connection_id,status,workspace_id) VALUES(?,?,'salesforce',?,'active',?)")
        .run(`conn-${tenant}`, tenant, `${tenant}:salesforce`, `workspace-${tenant}`);
      db.prepare("INSERT INTO spine_entities(id,tenant_id,name,entity_type,source,source_id,status,data) VALUES(?,?,'Account','account','salesforce','001ABCDEF123456','active','{}')").run(tenant === "tenant-a" ? "account-1" : "account-b", tenant);
    }
    const statement = (sql: string, values: SQLInputValue[] = []): any => ({
      bind: (...params: SQLInputValue[]) => statement(sql, params),
      first: async () => db.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...values) }),
      run: async () => { await beforeRun?.(sql); return { meta: { changes: Number(db.prepare(sql).run(...values).changes) } }; },
    });
    env = { ENVIRONMENT: "test", DESCOPE_PROJECT_ID: "fixture-project", DESCOPE_MANAGEMENT_KEY: "fixture-management",
      ALLOWED_ORIGINS: "https://app.spineworkspace.com", DB: { prepare: statement },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: async () => "0", put: async () => undefined }, SERVICE_SECRET: SECRET,
      GOVERN: { fetch: vi.fn() }, HERMES: { fetch: vi.fn() },
    } as unknown as Env & { GOVERN: Fetcher; HERMES: Fetcher };
    principal();
  });
  afterEach(() => { db.close(); vi.clearAllMocks(); });
  async function call(path = PATH, method = "GET", body?: unknown, headers: Record<string,string> = {}) {
    return gateway.fetch(new Request(`https://app.spineworkspace.com${path}`, {
      method, headers: { authorization: "Bearer fixture-session", "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env, ctx);
  }
  async function prepare() {
    const response = await call("/api/v1/workbench/capabilities/salesforce.account.update/invoke", "POST", { input: { industry: "Technology" } });
    expect(response.status, await response.clone().text()).toBe(201);
    return (await response.json() as any).plan.id as string;
  }
  async function amend(id: string, change: (execution: any) => void, sign = true) {
    const row = db.prepare("SELECT parameters FROM action_proposals WHERE id=?").get(id)!;
    const stored = JSON.parse(String(row.parameters)); change(stored.execution);
    if (sign) stored.signature = await __test__.planSignature(SECRET, stored.execution);
    db.prepare("UPDATE action_proposals SET parameters=? WHERE id=?").run(JSON.stringify(stored), id);
  }
  it("resumes the same signed proposal after a fresh request without a write or execution", async () => {
    const id = await prepare();
    const snapshot = () => JSON.stringify(["action_proposals", "action_runs", "action_audit"].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
    const before = snapshot();
    const response = await call();
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json() as any;
    expect(body.scope).toEqual({ tenantId: "tenant-a", workspaceId: "workspace-tenant-a", principalId: "user-a" });
    expect(body.plans).toMatchObject([{ id, status: "pending_approval", canApprove: true, review: { industry: "Technology" } }]);
    expect(JSON.stringify(body)).not.toMatch(/signature|connectionId|providerConfigKey|synthetic-pending/);
    expect(snapshot()).toBe(before);
    // Gateway's existing identity synchronizer updates membership metadata. The
    // pending-action handler itself executes SELECTs only, including repeat reads.
    const changes = db.prepare("SELECT total_changes() AS n").get()!.n;
    await routeWorkbenchCapabilityRequest(new Request(`https://gateway.test${PATH}`), env, {
      tenantId: "tenant-a", workspaceId: "workspace-tenant-a", userId: "user-a", role: "manager",
    });
    expect(db.prepare("SELECT total_changes() AS n").get()!.n).toBe(changes);
    expect(env.GOVERN!.fetch).not.toHaveBeenCalled(); expect(env.HERMES!.fetch).not.toHaveBeenCalled();
  });
  it("requires an authenticated principal before reading any saved action", async () => {
    const response = await gateway.fetch(new Request(`https://app.spineworkspace.com${PATH}`), env, ctx);
    expect(response.status).toBe(401); expect(await response.json()).not.toHaveProperty("plans");
  });
  it("does not offer approval after the verified member becomes read-only", async () => {
    await prepare(); db.prepare("UPDATE tenant_users SET role='viewer' WHERE tenant_id='tenant-a' AND principal_id='user-a'").run();
    const response = await call(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plans: [{ canApprove: false }] });
  });
  it("denies approval of a newly scoped plan after a workspace change", async () => {
    const id = await prepare(); db.prepare("UPDATE workspaces SET id='new-workspace' WHERE tenant_id='tenant-a'").run();
    const response = await call(`/api/v1/workbench/capability-plans/${id}/approve`, "POST", { confirmation: "approve" });
    expect(response.status).toBe(403); expect(await response.json()).toMatchObject({ error: "plan_access_denied" });
    expect(env.HERMES!.fetch).not.toHaveBeenCalled();
  });
  it("rejects revoked membership despite the still-valid identity", async () => {
    await prepare(); db.prepare("UPDATE tenant_users SET status='revoked' WHERE tenant_id='tenant-a' AND principal_id='user-a'").run();
    const response = await call(); expect(response.status).toBe(403); expect(await response.json()).not.toHaveProperty("plans");
  });
  it.each([["tenant-b", "user-a"], ["tenant-a", "user-b"]])("does not share private proposals with %s/%s", async (tenant, user) => {
    await prepare(); principal(tenant, user);
    if (tenant === "tenant-b") db.prepare("UPDATE active_work_context SET entity_id='account-b' WHERE tenant_id='tenant-b'").run();
    const response = await call(tenant === "tenant-b" ? PATH.replace("entityId=account-1", "entityId=account-b") : PATH); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ plans: [] });
  });
  it("does not resume a plan from the previous workspace", async () => {
    await prepare(); db.prepare("UPDATE workspaces SET id='new-workspace' WHERE tenant_id='tenant-a'").run();
    db.prepare("UPDATE tenant_integrations SET workspace_id='new-workspace' WHERE tenant_id='tenant-a'").run();
    const response = await call(); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ plans: [] });
  });
  it("does not trust a client-selected scope", async () => {
    await prepare();
    expect((await call(`${PATH}&tenantId=tenant-b`)).status).toBe(400);
    expect((await call(PATH, "GET", undefined, { "x-tenant-id": "unowned-tenant" })).status).toBe(403);
  });
  it("refuses stale context and revoked connection access", async () => {
    await prepare();
    expect((await call(PATH.replace("viewId=accounts", "viewId=finance"))).status).toBe(409);
    db.prepare("UPDATE tenant_integrations SET status='revoked' WHERE tenant_id='tenant-a'").run();
    const response = await call(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plans: [{ status: "pending_approval", canApprove: false, canCancel: true }] });
  });
  it("rejects changed signed content", async () => {
    const id = await prepare(); await amend(id, (p) => { p.review.industry = "Changed"; }, false);
    expect((await call()).status).toBe(409);
  });
  it("withholds expired and legacy unscoped pending plans", async () => {
    const id = await prepare(); await amend(id, (p) => { p.expiresAt = "2000-01-01T00:00:00Z"; });
    expect(await (await call()).json()).toMatchObject({ plans: [] });
    await amend(id, (p) => { p.expiresAt = new Date(Date.now()+3600000).toISOString(); delete p.workspaceId; });
    expect(await (await call()).json()).toMatchObject({ plans: [] });
  });
  it("keeps an expired submitted action visible but never approves or retries it", async () => {
    const id = await prepare(); await amend(id, (p) => { p.expiresAt = "2000-01-01T00:00:00Z"; });
    db.prepare("UPDATE action_proposals SET status='approved' WHERE id=?").run(id);
    const response = await call(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plans: [{ id, status: "verification_pending", canApprove: false }] });
    expect(env.HERMES!.fetch).not.toHaveBeenCalled();
  });
  it("only removes submitted actions after the existing canonical receipt predicate passes", async () => {
    const id = await prepare(); db.prepare("UPDATE action_proposals SET status='executed' WHERE id=?").run(id);
    db.prepare("INSERT INTO action_runs(id,tenant_id,plan_id,status,actor_id,result,created_at) VALUES('run-1','tenant-a',?,'success','user-a',?,'now')")
      .run(id, JSON.stringify({ closure: { status: "reconciled", reconciled: true } }));
    expect(await (await call()).json()).toMatchObject({ plans: [{ id, status: "verification_pending" }] });
    db.prepare("UPDATE action_runs SET result=? WHERE id='run-1'").run(JSON.stringify({ closure: { status: "reconciled", reconciled: true, evidence_entity: "evidence-1", verification: { state: "reconciled", reconciliation_id: "recon-1", expected: 1, matched: 1, verified_at: new Date().toISOString() } } }));
    expect(await (await call()).json()).toMatchObject({ plans: [] });
  });
  const cancel = (id: string) => call(`/api/v1/workbench/capability-plans/${id}/cancel`, "POST", { confirmation: "cancel" });
  it("explicitly abandons only an owned unsubmitted proposal, retaining its audit", async () => {
    const id = await prepare();
    expect((await call(`/api/v1/workbench/capability-plans/${id}/cancel`, "POST", {})).status).toBe(400);
    // Losing a connection does not require executing the plan just to abandon it.
    db.prepare("UPDATE tenant_integrations SET status='revoked'").run();
    const response = await cancel(id); expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "cancelled", planId: id });
    expect(db.prepare("SELECT status FROM action_proposals WHERE id=?").get(id)?.status).toBe("cancelled");
    expect(db.prepare("SELECT action FROM action_audit WHERE entity_id=? ORDER BY created_at DESC,id DESC").all(id).map(row => row.action)).toContain("workbench_capability.plan_cancelled");
    expect((await cancel(id)).status).toBe(409);
    db.prepare("UPDATE tenant_integrations SET status='active'").run();
    expect(await (await call()).json()).toMatchObject({ plans: [] });
    expect((await call(`/api/v1/workbench/capability-plans/${id}/approve`, "POST", { confirmation: "approve" })).status).toBe(409);
    expect(env.GOVERN.fetch).not.toHaveBeenCalled(); expect(env.HERMES.fetch).not.toHaveBeenCalled();
  });
  it.each(["principal", "tenant", "workspace", "membership", "role"])("cannot cancel after an unauthorized %s change", async (change) => {
    const id = await prepare();
    if (change === "principal") principal("tenant-a", "user-b");
    if (change === "tenant") principal("tenant-b");
    if (change === "workspace") db.prepare("UPDATE workspaces SET id='other-workspace' WHERE tenant_id='tenant-a'").run();
    if (change === "membership") db.prepare("UPDATE tenant_users SET status='revoked' WHERE tenant_id='tenant-a' AND principal_id='user-a'").run();
    if (change === "role") db.prepare("UPDATE tenant_users SET role='viewer' WHERE tenant_id='tenant-a' AND principal_id='user-a'").run();
    expect([403,404]).toContain((await cancel(id)).status);
    expect(db.prepare("SELECT status FROM action_proposals WHERE id=?").get(id)?.status).toBe("pending");
  });
  it.each(["approved", "executed"])("never cancels a %s proposal", async (status) => {
    const id = await prepare(); db.prepare("UPDATE action_proposals SET status=? WHERE id=?").run(status,id);
    expect((await cancel(id)).status).toBe(409);
  });
  it.each(["running", "failed", "success"])("treats %s execution evidence as submitted despite a lagging proposal status", async (status) => {
    const id = await prepare();
    db.prepare("INSERT INTO action_runs(id,tenant_id,plan_id,status,actor_id,created_at) VALUES('run-lag','tenant-a',?,?,'user-a','now')").run(id,status);
    await amend(id, (p) => { p.expiresAt = "2000-01-01T00:00:00Z"; });
    expect(await (await call()).json()).toMatchObject({ plans: [{ id, status: "verification_pending", canApprove: false }] });
    expect((await cancel(id)).status).toBe(409);
    await amend(id, (p) => { p.expiresAt = new Date(Date.now()+3600000).toISOString(); });
    expect((await call(`/api/v1/workbench/capability-plans/${id}/approve`, "POST", { confirmation: "approve" })).status).toBe(409);
    expect(env.GOVERN.fetch).not.toHaveBeenCalled();
  });
  it("never cancels if the execution ledger cannot be read", async () => {
    const id = await prepare(); db.exec("ALTER TABLE action_runs RENAME TO inaccessible_action_runs");
    expect((await cancel(id)).status).toBe(500);
    expect(db.prepare("SELECT status FROM action_proposals WHERE id=?").get(id)?.status).toBe("pending");
  });
  it.each(["approve", "cancel"])("has one winner when a %s request races after reading the pending plan", async (heldOperation) => {
    const id = await prepare();
    let unlock!: () => void, reached!: () => void;
    const released = new Promise<void>(resolve => { unlock = resolve; });
    const waiting = new Promise<void>(resolve => { reached = resolve; });
    beforeRun = async sql => {
      if (sql.includes("UPDATE action_proposals") && sql.includes(`SET status = '${heldOperation === "approve" ? "approved" : "cancelled"}'`)) {
        beforeRun = undefined; reached(); await released;
      }
    };
    const approve = () => call(`/api/v1/workbench/capability-plans/${id}/approve`, "POST", { confirmation: "approve" });
    const held = heldOperation === "approve" ? approve() : cancel(id);
    await waiting;
    try {
      if (heldOperation === "approve") {
        expect((await cancel(id)).status).toBe(200);
      } else {
        // The real approval transition wins, then the intentionally unavailable
        // provider leaves a durable failed/uncertain run, never a false success.
        await approve();
        expect(db.prepare("SELECT status FROM action_proposals WHERE id=?").get(id)?.status).toBe("approved");
        expect(db.prepare("SELECT COUNT(*) AS n FROM action_runs WHERE plan_id=?").get(id)?.n).toBe(1);
      }
    } finally { unlock(); }
    expect((await held).status).toBe(409);
    if (heldOperation === "approve") {
      expect(env.GOVERN.fetch).not.toHaveBeenCalled();
      expect(db.prepare("SELECT COUNT(*) AS n FROM action_runs WHERE plan_id=?").get(id)?.n).toBe(0);
    }
  });

  it("rejects a signed legacy unscoped plan on approval as well as resume", async () => {
    const id = await prepare(); await amend(id, p => { delete p.tenantId; delete p.workspaceId; });
    const response = await call(`/api/v1/workbench/capability-plans/${id}/approve`, "POST", { confirmation: "approve" });
    expect(response.status).toBe(403); expect(env.GOVERN.fetch).not.toHaveBeenCalled();
    expect(await (await call()).json()).toMatchObject({ plans: [] });
  });
  it("filters expired unsubmitted history before pagination without discarding uncertain execution", async () => {
    const uncertain = await prepare(); db.prepare("UPDATE action_proposals SET status='approved' WHERE id=?").run(uncertain);
    await amend(uncertain, p => { p.expiresAt = "2000-01-01T00:00:00Z"; });
    const expired = await prepare(); await amend(expired, p => { p.expiresAt = "2000-01-01T00:00:00Z"; });
    for (let i=0; i<55; i++) db.prepare("INSERT INTO action_proposals (id,tenant_id,situation_id,action_type,parameters,autonomy_level,confidence_score,priority,status,created_at,executed_at) SELECT ?, tenant_id, situation_id, action_type, parameters, autonomy_level, confidence_score, 'high', 'pending', ?, NULL FROM action_proposals WHERE id=?").run(`expired-${i}`,`2099-01-01T00:00:${String(i).padStart(2,'0')}.000Z`,expired);
    const response = await call(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plans: [{ id: uncertain, status: "verification_pending" }], truncated: false });
  });

  it("continues past reconciled history to an older unresolved action without dropping scope", async () => {
    const unresolved = await prepare();
    const closure = { status: "reconciled", reconciled: true, evidence_entity: "evidence-1", verification: { state: "reconciled", reconciliation_id: "recon-1", expected: 1, matched: 1, verified_at: new Date().toISOString() } };
    for (let i=0; i<55; i++) {
      const id = `completed-${i}`;
      db.prepare("INSERT INTO action_proposals (id,tenant_id,action_type,parameters,priority,status,created_at) SELECT ?,tenant_id,action_type,parameters,priority,'executed',? FROM action_proposals WHERE id=?").run(id,`2099-01-01T00:00:${String(i).padStart(2,'0')}.000Z`,unresolved);
      db.prepare("INSERT INTO action_runs(id,tenant_id,plan_id,status,actor_id,result,created_at) VALUES(?,'tenant-a',?,'success','user-a',?,'now')").run(`run-${id}`,id,JSON.stringify({ closure }));
    }
    const page = await (await call()).json() as any;
    expect(page).toMatchObject({ plans: [], truncated: true, nextCursor: expect.any(String) });
    const next = `${PATH}&cursor=${encodeURIComponent(page.nextCursor)}`;
    expect(await (await call(next)).json()).toMatchObject({ plans: [{ id: unresolved, status: "pending_approval" }], truncated: false, nextCursor: null });
    principal("tenant-a", "user-b");
    expect(await (await call(next)).json()).toMatchObject({ plans: [] });
    expect((await call(`${PATH}&cursor=malformed`)).status).toBe(400);
  });

});
