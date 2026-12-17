import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkDomainEvidenceBoundary,
  withDomainEvidenceBoundary,
} from "./domain-evidence-boundary";
import { routeContextFetchRequest, type OneAccessContext } from "./context-fetch";

let raw: DatabaseSync, db: D1Database;
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "user-a" };
const authority: OneAccessContext = {
  ...scope,
  sessionId: "fixture-session",
  roles: ["owner"],
  permissions: ["context:read"],
};
const request = (path = "/api/v1/spine/entities") => new Request(`https://gateway${path}`);
function restrict() {
  raw.prepare("UPDATE tenant_users SET metadata=?").run(
    JSON.stringify({
      domain_roles: {
        version: 1,
        grants: {
          sales: {
            role: "revoked",
            decisionId: "decision-a",
            changedAt: "2026-11-11T00:00:00Z",
            changedBy: "admin-a",
          },
          finance: {
            role: "viewer",
            decisionId: "decision-b",
            changedAt: "2026-11-11T00:00:00Z",
            changedBy: "admin-a",
          },
        },
      },
    })
  );
}
beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE tenants(id TEXT,status TEXT);
    CREATE TABLE tenant_users(id TEXT,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT,metadata TEXT);
    CREATE TABLE workspaces(id TEXT,tenant_id TEXT);
    INSERT INTO tenants VALUES('tenant-a','active'); INSERT INTO workspaces VALUES('workspace-a','tenant-a');
    INSERT INTO tenant_users VALUES('member-a','tenant-a','user-a','owner','active','{}');`);
  db = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          return {
            first: async () => raw.prepare(sql).get(...args) ?? null,
          };
        },
      };
    },
  } as unknown as D1Database;
});
afterEach(() => raw.close());

it("preserves a legacy read and its untouched response stream", async () => {
  let pulls = 0;
  const response = new Response(
    new ReadableStream(
      {
        pull() {
          pulls++;
        },
      },
      { highWaterMark: 0 }
    )
  );
  const dispatch = vi.fn(async () => response);
  expect(await withDomainEvidenceBoundary(db, scope, request(), dispatch)).toBe(response);
  expect(response.bodyUsed).toBe(false);
  expect(pulls).toBe(0);
});
it("blocks unscoped reads even when an allowed domain hint is supplied", async () => {
  restrict();
  const dispatch = vi.fn(async () => Response.json({ unexpected: true }));
  const response = await withDomainEvidenceBoundary(
    db,
    scope,
    request("/api/v1/spine/entities?domain=Finance"),
    dispatch,
    true
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "domain_evidence_not_supported" });
  expect(dispatch).not.toHaveBeenCalled();
});
it.each([
  ["/api/v1/spine/kpis?domain=Finance", 200],
  ["/api/v1/spine/signals?domain=Finance", 200],
  ["/api/v1/spine/work?department=finance", 200],
  ["/api/v1/spine/kpis?projection=finance", 409],
  ["/api/v1/spine/work?domain=Finance", 409],
  ["/api/v1/spine/kpis?domain=Sales", 403],
])("only permits the actual canonical selector %s", async (path, status) => {
  restrict();
  const dispatch = vi.fn(async () => Response.json({ retainedOwner: true }));
  const response = await withDomainEvidenceBoundary(db, scope, request(path), dispatch, true);
  expect(response.status).toBe(status);
  expect(dispatch).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
});
it("suppresses an old response if domain policy is installed during the owner read", async () => {
  const cancel = vi.fn(() => new Promise<void>(() => undefined));
  const response = await withDomainEvidenceBoundary(db, scope, request(), async () => {
    restrict();
    return new Response(new ReadableStream({ cancel }, { highWaterMark: 0 }));
  });
  expect(response.status).toBe(409);
  expect(cancel).toHaveBeenCalledTimes(1);
});
it("rechecks canonical domain revocation after the narrowed read", async () => {
  restrict();
  const response = await withDomainEvidenceBoundary(
    db,
    scope,
    request("/api/v1/spine/kpis?domain=Finance"),
    async () => {
      raw.exec("UPDATE tenant_users SET metadata=replace(metadata,'viewer','revoked')");
      return Response.json({ data: ["not-returned"] });
    },
    true
  );
  expect(response.status).toBe(403);
});
it.each(["membership", "tenant", "workspace", "policy"])(
  "fails closed on invalid current %s",
  async (change) => {
    if (change === "membership") raw.exec("UPDATE tenant_users SET status='revoked'");
    if (change === "tenant") raw.exec("UPDATE tenants SET status='disabled'");
    if (change === "workspace") raw.exec("DELETE FROM workspaces");
    if (change === "policy") raw.exec("UPDATE tenant_users SET metadata='broken-json'");
    expect((await checkDomainEvidenceBoundary(db, scope, request()))?.status).toBe(403);
  }
);
it("requires the live database and verified workspace instead of inferring an empty policy", async () => {
  expect((await checkDomainEvidenceBoundary(undefined, scope, request()))?.status).toBe(503);
  expect(
    (await checkDomainEvidenceBoundary(db, { ...scope, workspaceId: undefined }, request()))?.status
  ).toBe(503);
  raw.close();
  raw = new DatabaseSync(":memory:");
  expect((await checkDomainEvidenceBoundary(db, scope, request()))?.status).toBe(503);
});
it("blocks central Context Fetch for every caller and rechecks a lost authority read", async () => {
  const contextRequest = () =>
    new Request("https://gateway/api/v1/context:fetch", {
      method: "POST",
      body: JSON.stringify({
        projection: { projectionId: "sales", viewId: "accounts" },
        selection: { entityId: "sales-record", entityType: "account" },
        requestedScopes: ["entity"],
      }),
    });
  const fetch = vi.fn(async () => Response.json({ contextId: "unscoped-owner" }));
  restrict();
  const denied = await routeContextFetchRequest(
    contextRequest(),
    { fetch } as unknown as Fetcher,
    authority,
    "fixture-context-secret",
    null,
    db
  );
  expect(denied.status).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
  raw.exec("UPDATE tenant_users SET metadata='{}'");
  fetch.mockImplementation(async () => {
    restrict();
    return Response.json({ contextId: "unscoped-owner" });
  });
  expect(
    (
      await routeContextFetchRequest(
        contextRequest(),
        { fetch } as unknown as Fetcher,
        authority,
        "fixture-context-secret",
        null,
        db
      )
    ).status
  ).toBe(409);
});
