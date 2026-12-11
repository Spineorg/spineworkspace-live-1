import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { vi, type Mock } from "vitest";

// Minimal local contract fixture: no claim that a deployed D1 has this table.
export const TRIAGE_FIXTURE_SCHEMA = `
CREATE TABLE tenant_users(id TEXT PRIMARY KEY, principal_id TEXT, tenant_id TEXT, status TEXT, role TEXT);
CREATE TABLE workspaces(id TEXT PRIMARY KEY, tenant_id TEXT);
CREATE TABLE ai_conversations(id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, status TEXT, expires_at TEXT, workspace_id TEXT, metadata TEXT);
CREATE TABLE triage_results(id TEXT PRIMARY KEY, platform TEXT, message_id TEXT,
 approval_status TEXT, content TEXT, metadata TEXT, approved_by TEXT, approved_at TEXT, updated_at TEXT, created_at TEXT DEFAULT '2026-01-01');
INSERT INTO tenant_users VALUES ('membership-a','user-a','tenant-a','active','member');
INSERT INTO workspaces VALUES ('workspace-a','tenant-a');
INSERT INTO ai_conversations VALUES ('conversation-a','tenant-a','user-a','archived','2099-01-01T00:00:00Z','workspace-a','{}');
INSERT INTO triage_results(id,platform,message_id,approval_status,content,metadata,approved_by,approved_at,updated_at) VALUES ('triage-a','ai_conversation','conversation-a','pending','synthetic source',
 '{"tenant_id":"tenant-a","user_id":"user-a","conversation_id":"conversation-a","workspace_id":"workspace-a"}',NULL,NULL,'2026-01-01T00:00:00Z');
`;

export function sqliteFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(TRIAGE_FIXTURE_SCHEMA);
  let beforeUpdate: (() => void) | undefined;
  const DB = { prepare: (sql: string) => ({ bind: (...params: unknown[]) => {
    // The legacy db-shim uses numbered placeholders; only normalize binding
    // notation, leaving actual SQLite filtering/mutation/RETURNING semantics.
    const ordered: unknown[] = [];
    const normalized = sql.replace(/\?(\d+)/g, (_match, n) => { ordered.push(params[Number(n) - 1]); return "?"; });
    const values = (ordered.length ? ordered : params) as any[];
    function execute<T>(method: "get" | "all" | "run"): T {
      if (/^\s*UPDATE triage_results/i.test(sql) && beforeUpdate) {
        const hook = beforeUpdate; beforeUpdate = undefined; hook();
      }
      return db.prepare(normalized)[method](...values) as T;
    }
    return {
      first: async () => execute("get") ?? null,
      all: async () => ({ success: true, results: execute("all") }),
      run: async () => { const result = execute<{ changes: number }>("run"); return { success: true, meta: { changes: Number(result.changes) }, results: [] }; },
    };
  } }) };
  const send: Mock<() => Promise<undefined>> = vi.fn().mockResolvedValue(undefined);
  return {
    db, send, DB,
    beforeUpdate: (hook: () => void) => { beforeUpdate = hook; },
    env: { DB: DB as unknown as D1Database, TASKS_QUEUE: { send }, DATABASE_URL: "", ENVIRONMENT: "test", GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-private-assertion" },
    row: () => db.prepare("SELECT * FROM triage_results WHERE id='triage-a'").get() as Record<string, unknown>,
  };
}

export function fixtureReviewRevision(row?: Record<string,unknown>): string {
  const initial = row ?? {id:"triage-a",platform:"ai_conversation",message_id:"conversation-a",approval_status:"pending",content:"synthetic source",metadata:'{"tenant_id":"tenant-a","user_id":"user-a","conversation_id":"conversation-a","workspace_id":"workspace-a"}',updated_at:"2026-01-01T00:00:00Z"};
  return "triage-v1:" + createHash("sha256").update(JSON.stringify([initial.id,initial.platform,initial.message_id,initial.approval_status,initial.content,initial.metadata,initial.updated_at])).digest("hex");
}

export function decisionRequest(path = "/v1/knowledge/triage/triage-a", body: unknown = { action: "approve", expected_revision: fixtureReviewRevision() }, headers: Record<string, string> = {}) {
  return new Request("https://knowledge.internal" + path, { method: "PATCH", headers: {
    "content-type": "application/json", "x-tenant-id": "tenant-a", "x-user-id": "user-a", "x-workspace-id": "workspace-a",
    "cf-worker": "spineworkspace-gateway", "x-iw-gateway-auth": "fixture-private-assertion", ...headers,
  }, body: JSON.stringify(body) });
}
