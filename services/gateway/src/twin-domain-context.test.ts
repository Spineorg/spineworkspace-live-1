import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readTwinDomainContext } from "@spineworkspace/contracts";
import { handleWorkspaceTwinOperation, handleWorkspaceTwinChat } from "./intelligence-console";
import { resolveTwinDomainContext } from "./twin-domain-context";
let raw: DatabaseSync, db: D1Database;
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "owner",
  productSessionVerified: true,
};
const policy = JSON.stringify({
  domain_roles: {
    version: 1,
    grants: {
      sales: {
        role: "revoked",
        decisionId: "d",
        changedAt: "2026-11-11T10:00:00Z",
        changedBy: "owner",
      },
      finance: {
        role: "contributor",
        decisionId: "f",
        changedAt: "2026-11-11T10:00:00Z",
        changedBy: "owner",
      },
    },
  },
});
beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE tenants(id TEXT,status TEXT);CREATE TABLE workspaces(id TEXT,tenant_id TEXT);CREATE TABLE tenant_users(id TEXT,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT,metadata TEXT);
    CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,route TEXT,department TEXT,context_id TEXT,view_id TEXT,entity_id TEXT,work_id TEXT,expires_at TEXT);
    INSERT INTO tenants VALUES('tenant-a','active'); INSERT INTO workspaces VALUES('workspace-a','tenant-a'); INSERT INTO tenant_users VALUES('m','tenant-a','actor-a','owner','active','{}');
    INSERT INTO active_work_context VALUES('tenant-a','actor-a','/workspace/work/finance/dashboard','finance','ctx','dashboard',NULL,'work-a','2099-01-01T00:00:00Z');`);
  raw.prepare("UPDATE tenant_users SET metadata=?").run(policy);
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
const request = (operation: string, body: unknown = {}) =>
  new Request(`https://gateway/api/v1/cognitive/twin/${operation}`, {
    method: "POST",
    headers: {
      "x-expected-workspace-id": scope.workspaceId,
      "x-twin-domain-context": encodeURIComponent(
        JSON.stringify({ version: 1, mode: "unrestricted", domainId: null, contextKey: null })
      ),
    },
    body: JSON.stringify(body),
  });
it("cannot turn revoked Sales access into workspace evidence by choosing Finance or Personal", async () => {
  const fetch = vi.fn();
  for (const domain of ["finance", "personal"]) {
    raw
      .prepare("UPDATE active_work_context SET route=?,department=?")
      .run(
        domain === "personal" ? "/workspace/personal/tasks" : "/workspace/work/finance/dashboard",
        domain
      );
    const deps = { DB: db, intelligence: { fetch }, serviceSecret: "fixture" };
    expect((await handleWorkspaceTwinOperation(request("signals"), scope, deps)).status).toBe(409);
    expect(
      (
        await handleWorkspaceTwinOperation(
          request("ask", { query: "read", entity_id: "sales-record" }),
          scope,
          deps
        )
      ).status
    ).toBe(409);
    expect(
      (
        await handleWorkspaceTwinOperation(
          request("assign", {
            objective: "read",
            request_key: "fixture",
            context: { focus: { entityId: "sales-record" } },
          }),
          scope,
          deps
        )
      ).status
    ).toBe(409);
    expect(
      (
        await handleWorkspaceTwinChat(
          request("chat", { message: "read", entity_id: "sales-record" }),
          scope,
          deps
        )
      ).status
    ).toBe(409);
  }
  expect(fetch).not.toHaveBeenCalled();
});
it("forwards only fresh owner-derived context and refuses a context switch during the owner response", async () => {
  const answer = {
    version: "workspace-twin-answer.v1",
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
    response: "Text only",
    citations: [],
    canonicalAuthority: false,
  };
  const fetch = vi.fn(async (forwarded: Request) => {
    expect(readTwinDomainContext(forwarded)).toMatchObject({
      mode: "restricted",
      domainId: "finance",
    });
    return Response.json(answer);
  });
  expect(
    (
      await handleWorkspaceTwinOperation(request("ask", { query: "Text only" }), scope, {
        DB: db,
        intelligence: { fetch },
        serviceSecret: "fixture",
      })
    ).status
  ).toBe(200);
  fetch.mockImplementationOnce(async () => {
    raw.exec(
      "UPDATE active_work_context SET route='/workspace/personal/tasks',department='personal'"
    );
    return Response.json(answer);
  });
  expect(
    (
      await handleWorkspaceTwinOperation(request("ask", { query: "Text only" }), scope, {
        DB: db,
        intelligence: { fetch },
        serviceSecret: "fixture",
      })
    ).status
  ).toBe(409);
});
it("binds actual context identity and rejects revoked/missing current membership", async () => {
  const before = await resolveTwinDomainContext(db, scope);
  raw.exec("UPDATE active_work_context SET work_id='other-work'");
  expect((await resolveTwinDomainContext(db, scope)).contextKey).not.toBe(before.contextKey);
  raw.exec(
    "UPDATE active_work_context SET route='/workspace/work/sales/dashboard',department='sales'"
  );
  await expect(resolveTwinDomainContext(db, scope)).rejects.toThrow("not_authorized");
  raw.exec("UPDATE tenant_users SET status='revoked'");
  await expect(resolveTwinDomainContext(db, scope)).rejects.toThrow("not_authorized");
});


it.each([
  ["selected Work", "UPDATE active_work_context SET work_id='other-work'", 409],
  ["domain policy mode", "UPDATE tenant_users SET metadata='{}'", 409],
  ["current membership", "UPDATE tenant_users SET status='revoked'", 503],
])("cancels a not-yet-delivered chat stream when %s changes during startup", async (_label, mutation, status) => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const upstream = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: {"text":"private pending answer"}\n\n')); },
    cancel,
  }), { headers: { "content-type": "text/event-stream" } });
  const fetch = vi.fn(async () => {
    await Promise.resolve();
    raw.exec(mutation);
    return upstream;
  });
  const response = await handleWorkspaceTwinChat(request("chat", { message: "Text only" }), scope, {
    DB: db, intelligence: { fetch }, serviceSecret: "fixture",
  });
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.text()).not.toContain("private pending answer");
  expect(cancel).toHaveBeenCalledOnce();
});
