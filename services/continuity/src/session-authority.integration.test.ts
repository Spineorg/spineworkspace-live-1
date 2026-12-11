/** Real Worker routes and SQLite. No deployed/provider resources. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import worker, { handleScheduled } from "./index";

type Env = Parameters<typeof worker.queue>[1];
const ASSERTION = "local-only-session-test-assertion";
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

function makeD1(db: DatabaseSync, statements: string[]): D1Database {
  return {
    prepare(sql: string) {
      statements.push(sql);
      let params: SQLInputValue[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          params = values as SQLInputValue[];
          return stmt;
        },
        async all() {
          return { results: db.prepare(sql).all(...params), success: true, meta: {} };
        },
        async first() {
          return db.prepare(sql).get(...params) ?? null;
        },
        async run() {
          const r = db.prepare(sql).run(...params);
          return { success: true, meta: { changes: r.changes } };
        },
      };
      return stmt;
    },
    async batch(items: { run(): Promise<unknown> }[]) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const item of items) results.push(await item.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}

function seed(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE session_containers (id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, account_id TEXT,
      started_at TEXT, last_event_at TEXT, event_count INTEGER, status TEXT, tags TEXT, metadata TEXT,
      created_at TEXT, updated_at TEXT, triage_status TEXT, triage_outcome TEXT);
    CREATE TABLE session_events (id TEXT PRIMARY KEY, tenant_id TEXT, session_id TEXT, user_id TEXT,
      account_id TEXT, event_type TEXT, source TEXT, content TEXT, metadata TEXT, lineage TEXT, created_at TEXT);
    CREATE TABLE continuity_checkpoints (id TEXT PRIMARY KEY, tenant_id TEXT, session_id TEXT, user_id TEXT,
      checkpoint_at TEXT, event_range TEXT, compressed_state TEXT, created_at TEXT);
    CREATE TABLE active_work_context (tenant_id TEXT, user_id TEXT, context TEXT);
    CREATE TABLE spine_entities (id TEXT, tenant_id TEXT, entity_type TEXT, name TEXT, status TEXT, updated_at TEXT, created_at TEXT, data TEXT);
  `);
  for (const [id, tenant, user] of [
    ["mine", "t1", "u1"],
    ["other", "t1", "u2"],
    ["foreign", "t2", "u1"],
  ]) {
    db.prepare(
      "INSERT INTO session_containers (id,tenant_id,user_id,last_event_at,event_count,status,tags,metadata) VALUES (?,?,?,'2026-10-27',1,'paused','[]','{}')"
    ).run(id, tenant, user);
    db.prepare(
      "INSERT INTO session_events (id,tenant_id,session_id,user_id,event_type,source,content,created_at) VALUES (?,?,?,?,'cognition.event','test',?,'2026-10-27')"
    ).run(`e-${id}`, tenant, id, user, JSON.stringify({ text: `needle ${id}` }));
    db.prepare(
      "INSERT INTO continuity_checkpoints (id,tenant_id,session_id,user_id,checkpoint_at,compressed_state) VALUES (?,?,?,?,'2026-10-27',?)"
    ).run(`c-${id}`, tenant, id, user, `private ${id}`);
  }
}

describe("participant session authority", () => {
  let db: DatabaseSync;
  let env: Env;
  let statements: string[];
  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    seed(db);
    statements = [];
    const fetch = vi.fn(async () => {
      throw new Error("Unexpected external call");
    });
    env = {
      DB: makeD1(db, statements),
      DEFAULT_TTL_DAYS: "7",
      MAX_EVENTS_PER_SESSION: "1000",
      CHECKPOINT_INTERVAL: "50",
      GATEWAY_CONNECTOR_AUTH_SECRET: ASSERTION,
      PIPELINE: { fetch } as unknown as Fetcher,
      KNOWLEDGE: { fetch } as unknown as Fetcher,
    };
  });
  afterEach(() => db.close());
  const request = (path: string, method = "GET", body?: unknown, user: string | null = "u1") => {
    const headers: Record<string, string> = {
      "cf-worker": "gateway",
      "x-iw-gateway-auth": ASSERTION,
      "x-tenant-id": "t1",
      "content-type": "application/json",
    };
    if (user) headers["x-user-id"] = user;
    return worker.fetch(
      new Request(`http://local/v1/continuity${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
      ctx
    );
  };
  it("lists only actor sessions and returns the scoped count", async () => {
    const res = await request("/sessions");
    expect(res.status).toBe(200);
    const result: any = await res.json();
    expect(result.data.sessions.map((x: any) => x.id)).toEqual(["mine"]);
    expect(result.data.total).toBe(1);
  });
  it.each(["/sessions", "/sessions/mine", "/entity-read?op=recency"])(
    "requires an actor for %s",
    async (path) => {
      const res = await request(path, "GET", undefined, null);
      expect(res.status).toBe(403);
      expect(statements).toEqual([]);
    }
  );
  it("rejects substituted query identity before SQL", async () => {
    expect((await request("/sessions?user_id=u2")).status).toBe(403);
    expect(statements).toEqual([]);
  });
  it.each(["other", "foreign"])("does not expose or mutate session %s", async (id) => {
    const before = db.prepare("SELECT * FROM session_containers WHERE id=?").get(id);
    for (const [method, suffix, body] of [
      ["GET", "", undefined],
      ["POST", "/resume", {}],
      ["POST", "/close", {}],
      ["POST", "/triage", { outcome: "archive" }],
      ["DELETE", "", undefined],
    ] as const) {
      expect((await request(`/sessions/${id}${suffix}`, method, body)).status).toBe(404);
    }
    expect(db.prepare("SELECT * FROM session_containers WHERE id=?").get(id)).toEqual(before);
    expect(db.prepare("SELECT count(*) AS n FROM session_events").get()?.n).toBe(3);
  });
  it("reads and resumes owned content across requests", async () => {
    const read: any = await (await request("/sessions/mine")).json();
    expect(read.data.events[0].content.text).toBe("needle mine");
    const resumed = await request("/sessions/mine/resume", "POST", {});
    expect(resumed.status).toBe(200);
    const result: any = await resumed.json();
    expect(result.data.session.status).toBe("active");
    expect(result.data.checkpoint.compressed_state).toBe("private mine");
    expect(result.data.recent_events.map((x: any) => x.id)).toEqual(["e-mine"]);
  });
  it("searches literal content inside actor-owned sessions", async () => {
    const res: any = await (await request("/search", "POST", { q: "needle" })).json();
    expect(res.data.results.map((x: any) => x.id)).toEqual(["e-mine"]);
    expect((await request("/search", "POST", { q: "needle", user_id: "u2" })).status).toBe(403);
    const literal: any = await (await request("/search", "POST", { q: "%' OR 1=1 --" })).json();
    expect(literal.data.results).toEqual([]);
  });
  it("rejects forged event owner, another session, and another owner's parent", async () => {
    const body = {
      type: "cognition.event",
      user_id: "u1",
      content: { text: "new" },
      source: "test",
    };
    expect((await request("/events", "POST", { ...body, user_id: "u2" })).status).toBe(403);
    expect((await request("/events", "POST", { ...body, session_id: "other" })).status).toBe(404);
    expect(
      (
        await request("/events", "POST", {
          ...body,
          session_id: "mine",
          parent_event_id: "e-other",
        })
      ).status
    ).toBe(404);
    expect(db.prepare("SELECT count(*) AS n FROM session_events").get()?.n).toBe(3);
  });
  it("creates and appends actor-owned events", async () => {
    const body = {
      type: "cognition.event",
      user_id: "u1",
      content: { text: "new" },
      source: "test",
      session_id: "new-session",
    };
    expect((await request("/events", "POST", body)).status).toBe(201);
    expect((await request("/events", "POST", body)).status).toBe(201);
    expect(
      db.prepare("SELECT user_id,event_count FROM session_containers WHERE id='new-session'").get()
    ).toEqual({ user_id: "u1", event_count: 2 });
  });
  it("purges owned session atomically and preserves other participants", async () => {
    const res = await request("/sessions/mine", "DELETE");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { deleted_scope: "local_session" } });
    for (const table of ["session_containers", "session_events", "continuity_checkpoints"])
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(2);
  });
  it("rolls back purge when a dependent delete fails", async () => {
    db.exec(
      "CREATE TRIGGER reject_purge BEFORE DELETE ON continuity_checkpoints BEGIN SELECT RAISE(ABORT,'test failure'); END;"
    );
    expect((await request("/sessions/mine", "DELETE")).status).toBe(503);
    expect(db.prepare("SELECT count(*) AS n FROM session_events").get()?.n).toBe(3);
  });
  it("rejects bare promotion assertions and does not call Knowledge", async () => {
    expect(
      (
        await request("/sessions/mine/triage", "POST", {
          outcome: "promote_to_knowledge",
          approved_by: "u1",
        })
      ).status
    ).toBe(403);
    expect(env.KNOWLEDGE.fetch).not.toHaveBeenCalled();
  });
  it("never converts missing context tables into empty-success", async () => {
    db.exec("DROP TABLE continuity_checkpoints");
    expect((await request("/sessions/mine")).status).toBe(503);
  });
  it("queues review without auto-promoting a high-volume private session", async () => {
    for (let n = 0; n < 51; n++)
      db.prepare(
        "INSERT INTO session_events (id,tenant_id,session_id,user_id,event_type,source,content,created_at) VALUES (?,'t1','mine','u1','cognition.event','test','{}','2026-10-27')"
      ).run(`extra-${n}`);
    const ack = vi.fn(),
      retry = vi.fn();
    await worker.queue(
      {
        messages: [
          {
            body: {
              type: "session_ready_for_triage",
              tenant_id: "t1",
              session_id: "mine",
              event_count: 52,
            },
            ack,
            retry,
          },
        ],
      } as unknown as Parameters<typeof worker.queue>[0],
      env
    );
    expect(env.KNOWLEDGE.fetch).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
    expect(
      db.prepare("SELECT triage_status FROM session_containers WHERE id='mine'").get()
        ?.triage_status
    ).toBe("in_review");
  });
  it("TTL cleanup purges only expired closed sessions and their dependents", async () => {
    db.prepare(
      "UPDATE session_containers SET status='closed',last_event_at='2000-01-01' WHERE id='mine'"
    ).run();
    await handleScheduled({ cron: "0 */6 * * *" } as ScheduledEvent, env);
    for (const table of ["session_containers", "session_events", "continuity_checkpoints"])
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(2);
  });
  it("does not permit recency to select another user's checkpoint", async () => {
    expect((await request("/entity-read?op=recency&user_id=u2")).status).toBe(403);
    expect(statements).toEqual([]);
  });
});
