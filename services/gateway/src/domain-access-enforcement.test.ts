import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { enforceDomainAccess } from "./domain-access-enforcement";
let raw: DatabaseSync, db: D1Database;
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a" };
const decision = (role: string) => ({
  role,
  decisionId: "decision-a",
  changedAt: "2026-11-11T09:00:00Z",
  changedBy: "admin-a",
});
beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE tenant_users(id TEXT,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT,metadata TEXT);
    CREATE TABLE tenants(id TEXT,status TEXT); CREATE TABLE workspaces(id TEXT,tenant_id TEXT);
    CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,route TEXT,department TEXT,expires_at TEXT);
    INSERT INTO tenants VALUES('tenant-a','active'); INSERT INTO workspaces VALUES('workspace-a','tenant-a');
    INSERT INTO tenant_users VALUES('member-a','tenant-a','actor-a','owner','active','{}');
    INSERT INTO active_work_context VALUES('tenant-a','actor-a','/workspace/work/sales/dashboard','sales','2099-01-01T00:00:00Z');`);
  db = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          return {
            async first() {
              return raw.prepare(sql).get(...args) ?? null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
});
afterEach(() => raw.close());
function policy(sales: string = "viewer") {
  raw.prepare("UPDATE tenant_users SET metadata=?").run(
    JSON.stringify({
      domain_roles: {
        version: 1,
        grants: { sales: decision(sales), finance: decision("contributor") },
      },
    })
  );
}
const guard = (path: string, method = "GET", headers: Record<string, string> = {}) =>
  enforceDomainAccess(new Request(`https://gateway${path}`, { method, headers }), db, scope);
it("keeps legacy policy semantics while rejecting missing current membership for protected requests", async () => {
  expect(await guard("/api/v1/projections/profile?projection=sales")).toBeNull();
  raw.exec("UPDATE tenant_users SET status='revoked'");
  expect((await guard("/api/v1/projections/profile?projection=sales"))?.status).toBe(403);
  expect(await guard("/api/v1/access/domain-roles")).toBeNull();
});
it("permits exact viewer reads, denies revoked canonical reads and unscoped aggregate bypass", async () => {
  policy();
  expect(await guard("/api/v1/projections/profile?projection=sales")).toBeNull();
  expect((await guard("/api/v1/spine/kpis"))?.status).toBe(409);
  policy("revoked");
  expect((await guard("/api/v1/spine/kpis?domain=Sales"))?.status).toBe(403);
  expect(await guard("/api/v1/spine/kpis?domain=Finance")).toBeNull();
});
it("a contributor domain cannot authorize mutation in another viewer domain", async () => {
  policy();
  expect(
    (await guard("/api/v1/workbench/capabilities/crm.account.update/invoke", "POST"))?.status
  ).toBe(403);
  expect((await guard("/api/v1/cognitive/twin/assign", "POST"))?.status).toBe(403);
  expect(await guard("/api/v1/cognitive/twin/ask", "POST")).toBeNull();
  expect(
    (
      await guard("/api/v1/workbench/capability-plans/plan-a/approve", "POST", {
        "x-spine-domain": "finance",
        "x-user-role": "owner",
      })
    )?.status
  ).toBe(409);
});
it("allows preparation only in the persisted contributor context and observes the next revocation", async () => {
  policy("contributor");
  expect(
    await guard("/api/v1/workbench/capabilities/crm.account.update/invoke", "POST")
  ).toBeNull();
  policy("viewer");
  expect((await guard("/api/v1/workbench/capability-plans/plan-a/approve", "POST"))?.status).toBe(
    403
  );
});
it("rejects missing, cross-actor or contradictory Work context without inferring it from headers", async () => {
  policy();
  raw.exec("UPDATE active_work_context SET user_id='other'");
  expect(
    (await guard("/api/v1/cognitive/twin/assign", "POST", { "x-spine-domain": "finance" }))?.status
  ).toBe(409);
  raw.exec("UPDATE active_work_context SET user_id='actor-a',department='finance'");
  expect((await guard("/api/v1/cognitive/twin/assign", "POST"))?.status).toBe(409);
});
it("fails closed on malformed policy and foreign workspace", async () => {
  raw.exec("UPDATE tenant_users SET metadata='{\"domain_roles\":null}'");
  expect((await guard("/api/v1/projections/profile?projection=sales"))?.status).toBe(403);
  raw.exec("DELETE FROM workspaces");
  expect((await guard("/api/v1/projections/profile?projection=sales"))?.status).toBe(403);
});
it("encoded owner paths cannot bypass an explicit domain revocation", async () => {
  policy("revoked");
  expect((await guard("/api/v1/spine/%6bpis?domain=Sales"))?.status).toBe(403);
});
it("preserves Personal Work outside organization domain policy and accepts an exact composition path", async () => {
  policy("revoked");
  expect(await guard("/api/v1/projections/profile?projection=personal")).toBeNull();
  expect(await guard("/api/v1/projections/compose/finance")).toBeNull();
  expect((await guard("/api/v1/projections/compose/sales"))?.status).toBe(403);
});

it("rejects a contributor query hint that contradicts a viewer composition path", async () => {
  policy();
  expect((await guard("/api/v1/projections/compose/sales?projection=finance"))?.status).toBe(409);
  expect(
    (await guard("/api/v1/projections/department/sales", "GET", { "x-spine-domain": "finance" }))
      ?.status
  ).toBe(409);
  expect(await guard("/api/v1/projections/compose/finance?projection=finance")).toBeNull();
});

it("rejects contradictory canonical query and header selectors before another reader can choose differently", async () => {
  policy("revoked");
  expect((await guard("/api/v1/spine/kpis?projection=finance&domain=Sales"))?.status).toBe(409);
  expect(
    (await guard("/api/v1/spine/work?department=Finance", "GET", { "x-spine-domain": "sales" }))
      ?.status
  ).toBe(409);
});

it("requires the actual retained canonical selector and refuses unscoped aggregate or mine bypass", async () => {
  policy("revoked");
  for (const path of [
    "/api/v1/spine/kpis?projection=finance",
    "/api/v1/spine/signals",
    "/api/v1/spine/work?domain=Finance",
    "/api/v1/spine/work?department=finance&mine=true",
    "/api/v1/spine/workbench",
  ])
    expect((await guard(path, "GET", { "x-spine-domain": "finance" }))?.status).toBe(409);
  expect(await guard("/api/v1/spine/work?department=finance")).toBeNull();
  expect((await guard("/api/v1/spine/work?department=sales"))?.status).toBe(403);
});
