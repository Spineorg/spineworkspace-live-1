import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  twinDomainContextHeader,
  TWIN_DOMAIN_CONTEXT_HEADER,
  parsePersonalContinuity,
} from "@spineworkspace/contracts";
import { handlePersonalContinuity } from "./personal-continuity";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "actor-a",
};
const save = {
  requestKey: "11111111-1111-4111-8111-111111111111",
  threadId: "22222222-2222-4222-8222-222222222222",
  title: "My unfinished thought",
  content: "My private next step",
};
const forget = { requestKey: "33333333-3333-4333-8333-333333333333" };
let sql: DatabaseSync, db: D1Database, dir: string, key: string;
let beforeBatch: (() => void | Promise<void>) | undefined,
  afterAll: (() => void) | undefined,
  loseAck = false;
function adapter(): D1Database {
  let tail = Promise.resolve();
  return {
    prepare(query: string) {
      let values: SQLInputValue[] = [];
      const stmt = {
        bind(...args: SQLInputValue[]) {
          values = args;
          return stmt;
        },
        async first() {
          return sql.prepare(query).get(...values) ?? null;
        },
        async all() {
          const results = sql.prepare(query).all(...values);
          const hook = afterAll;
          afterAll = undefined;
          await hook?.();
          return { success: true, results };
        },
        async run() {
          return {
            success: true,
            meta: {
              changes: Number(sql.prepare(query).run(...values).changes),
            },
          };
        },
      };
      return stmt;
    },
    batch(statements: Array<{ run(): Promise<unknown> }>) {
      const job = tail.then(async () => {
        const hook = beforeBatch;
        beforeBatch = undefined;
        await hook?.();
        sql.exec("BEGIN");
        try {
          const result = [];
          for (const s of statements) result.push(await s.run());
          sql.exec("COMMIT");
          if (loseAck) {
            loseAck = false;
            throw new Error("ack lost");
          }
          return result;
        } catch (error) {
          if (sql.isTransaction) sql.exec("ROLLBACK");
          throw error;
        }
      });
      tail = job.then(
        () => undefined,
        () => undefined
      );
      return job;
    },
  } as unknown as D1Database;
}
const request = (method = "GET", body?: unknown, id = "", overrides: Record<string, string> = {}) =>
  new Request(`https://pipeline/internal/personal-continuity${id ? `/${id}` : ""}`, {
    method,
    headers: {
      "x-service-secret": "fixture",
      "x-tenant-id": scope.tenantId,
      "x-workspace-id": scope.workspaceId,
      "x-actor-id": scope.principalId,
      "content-type": "application/json",
      [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({
        version: 1,
        mode: "unrestricted",
        domainId: "personal",
        contextKey: key,
      }),
      ...overrides,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (req: Request) =>
  handlePersonalContinuity(req, { CACHE_DB: db, SERVICE_SECRET: "fixture" });
async function saved(input = save) {
  const response = await call(request("POST", input));
  expect(response.status).toBe(200);
  return (await response.json()) as { recordId: string; commandId: string };
}
async function read(id = "") {
  const response = await call(request("GET", undefined, id));
  expect(response.status).toBe(200);
  const value = parsePersonalContinuity(await response.json(), scope);
  expect(value).not.toBeNull();
  return value!;
}
beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "spine-personal-owner-"));
  sql = new DatabaseSync(path.join(dir, "personal.sqlite"));
  sql.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT);CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,route TEXT,department TEXT,context_id TEXT,view_id TEXT,entity_id TEXT,work_id TEXT,expires_at TEXT,PRIMARY KEY(tenant_id,user_id));
 INSERT INTO tenants VALUES('tenant-a','active'),('tenant-b','active');INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a'),('workspace-other','tenant-b');
 INSERT INTO tenant_users VALUES('m-a','tenant-a','actor-a','member','active'),('m-b','tenant-a','actor-b','owner','active'),('m-other','tenant-b','actor-a','owner','active');
 INSERT INTO active_work_context VALUES('tenant-a','actor-a','/workspace/personal/notes','personal','ctx-personal','notes',NULL,NULL,'2099-01-01T00:00:00Z'),('tenant-a','actor-b','/workspace/personal/notes','personal','ctx-personal','notes',NULL,NULL,'2099-01-01T00:00:00Z'),('tenant-b','actor-a','/workspace/personal/notes','personal','ctx-personal','notes',NULL,NULL,'2099-01-01T00:00:00Z');
 CREATE TABLE personal_memory(id TEXT,tenant_id TEXT,user_id TEXT,content TEXT); INSERT INTO personal_memory VALUES('legacy','tenant-a','actor-a','mixed historical content');`);
  sql.exec(
    readFileSync(new URL("../migrations/0019_personal_continuity.sql", import.meta.url), "utf8")
  );
  db = adapter();
  beforeBatch = undefined;
  afterAll = undefined;
  loseAck = false;
  key = Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          JSON.stringify([
            "personal",
            "/workspace/personal/notes",
            "ctx-personal",
            "notes",
            null,
            null,
          ])
        )
      )
    ),
    (b) => b.toString(16).padStart(2, "0")
  ).join("");
});
afterEach(() => {
  sql.close();
  rmSync(dir, { recursive: true, force: true });
});
describe("Pipeline-owned human Personal continuity", () => {
  it("persists explicit human context and independently reads it after process restart", async () => {
    expect((await read()).records).toEqual([]);
    const ack = await saved();
    sql.close();
    sql = new DatabaseSync(path.join(dir, "personal.sqlite"));
    db = adapter();
    const observed = (await read(ack.recordId)).records[0];
    expect(observed).toMatchObject({
      title: save.title,
      content: save.content,
      authorship: "human",
      source: "explicit_user_note",
      threadId: save.threadId,
      origin: {
        contextKey: key,
        threadProvenance: "user_supplied_correlation",
      },
      state: "active",
    });
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_commands").get()?.n).toBe(1);
    expect(JSON.stringify(await read())).not.toContain("mixed historical");
  });
  it("requires service scope and actual Personal context, ignores actor role privilege", async () => {
    expect((await call(request("GET", undefined, "", { "x-service-secret": "" }))).status).toBe(
      403
    );
    expect(
      (
        await call(
          request("GET", undefined, "", {
            "x-actor-id": "unregistered",
            "x-actor-role": "owner",
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await call(
          request("GET", undefined, "", {
            [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({
              version: 1,
              mode: "unrestricted",
              domainId: "sales",
              contextKey: key,
            }),
          })
        )
      ).status
    ).toBe(409);
  });
  it("does not let any other principal, workspace or tenant read or delete a private record", async () => {
    const ack = await saved();
    for (const headers of [
      { "x-actor-id": "actor-b" },
      { "x-workspace-id": "workspace-b" },
      { "x-tenant-id": "tenant-b", "x-workspace-id": "workspace-other" },
    ] as Array<Record<string, string>>) {
      expect((await call(request("GET", undefined, ack.recordId, headers))).status).toBe(404);
      expect((await call(request("DELETE", forget, ack.recordId, headers))).status).toBe(404);
    }
    expect((await read(ack.recordId)).records[0].state).toBe("active");
  });
  it.each([
    "UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'",
    "UPDATE tenants SET status='disabled' WHERE id='tenant-a'",
    "DELETE FROM workspaces WHERE id='workspace-a'",
  ])("denies current authority loss: %s", async (change) => {
    const ack = await saved();
    sql.exec(change);
    expect((await call(request("GET", undefined, ack.recordId))).status).toBe(403);
    expect((await call(request("POST", save))).status).toBe(403);
  });
  it.each([
    "UPDATE active_work_context SET route='/workspace/work/sales/dashboard' WHERE user_id='actor-a'",
    "UPDATE active_work_context SET expires_at='2000-01-01T00:00:00Z' WHERE user_id='actor-a'",
    "UPDATE active_work_context SET entity_id='business-account' WHERE user_id='actor-a'",
    "UPDATE active_work_context SET context_id='changed' WHERE user_id='actor-a'",
  ])("denies stale or business context: %s", async (change) => {
    sql.exec(change);
    expect((await call(request("POST", save))).status).toBe(409);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_records").get()?.n).toBe(0);
  });
  it("atomically fences authority revoked immediately before commit", async () => {
    beforeBatch = () =>
      sql.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
    expect((await call(request("POST", save))).status).toBe(403);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_commands").get()?.n).toBe(0);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_records").get()?.n).toBe(0);
  });
  it("uses the database clock when Personal context expires while awaiting a commit", async () => {
    beforeBatch = async () => {
      sql
        .prepare("UPDATE active_work_context SET expires_at=? WHERE user_id='actor-a'")
        .run(new Date(Date.now() + 30).toISOString());
      await new Promise((resolve) => setTimeout(resolve, 60));
    };
    expect((await call(request("POST", save))).status).toBe(409);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_commands").get()?.n).toBe(0);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_records").get()?.n).toBe(0);
  });
  it("suppresses read data when membership is revoked during owner read", async () => {
    const ack = await saved();
    afterAll = () =>
      sql.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
    const response = await call(request("GET", undefined, ack.recordId));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(save.content);
  });
  it("recovers a lost commit response and concurrent replay without duplicate memory or rewritten provenance", async () => {
    loseAck = true;
    expect((await call(request("POST", save))).status).toBe(503);
    const results = await Promise.all([saved(), saved()]);
    expect(results[0]).toEqual(results[1]);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_records").get()?.n).toBe(1);
    expect(sql.prepare("SELECT count(*) n FROM personal_memory_commands").get()?.n).toBe(1);
    expect((await call(request("POST", { ...save, content: "changed" }))).status).toBe(409);
    expect((await read()).records[0].content).toBe(save.content);
  });
  it("forgets content with durable receipt, survives restart and never resurrects on an old save replay", async () => {
    const ack = await saved();
    expect((await call(request("DELETE", forget, ack.recordId))).status).toBe(200);
    sql.close();
    sql = new DatabaseSync(path.join(dir, "personal.sqlite"));
    db = adapter();
    expect((await read()).records).toEqual([]);
    expect((await read(ack.recordId)).records[0]).toMatchObject({
      state: "deleted",
      title: null,
      content: null,
    });
    expect((await call(request("DELETE", forget, ack.recordId))).status).toBe(200);
    expect(await saved()).toEqual(ack);
    expect((await read(ack.recordId)).records[0].state).toBe("deleted");
    expect(
      JSON.stringify(sql.prepare("SELECT * FROM personal_memory_commands").all())
    ).not.toContain(save.content);
  });
  it("requires exact owned parent for continuation and preserves original thread", async () => {
    const prior = await saved();
    const child = await saved({
      ...save,
      requestKey: "44444444-4444-4444-8444-444444444444",
      parentRecordId: prior.recordId,
    } as typeof save);
    expect((await read(child.recordId)).records[0]).toMatchObject({
      parentRecordId: prior.recordId,
      threadId: save.threadId,
    });
    expect(
      (
        await call(
          request(
            "POST",
            {
              ...save,
              requestKey: "55555555-5555-4555-8555-555555555555",
              parentRecordId: prior.recordId,
            },
            "",
            { "x-actor-id": "actor-b" }
          )
        )
      ).status
    ).not.toBe(200);
  });
  it("rejects forged authorship, scope, AI response and malformed commands", async () => {
    for (const extra of [
      { principalId: "other" },
      { authorship: "ai" },
      { assistantReply: "model inference" },
      { scope: "org" },
    ])
      expect((await call(request("POST", { ...save, ...extra }))).status).toBe(400);
  });
  it("fails closed on missing schema and preserves all legacy rows", async () => {
    sql.exec("DROP TABLE personal_memory_records");
    expect((await call(request())).status).toBe(503);
    expect(sql.prepare("SELECT content FROM personal_memory").get()?.content).toBe(
      "mixed historical content"
    );
  });
});
