import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { vi, type Mock } from "vitest";

export const knowledgeHeaders = {
  "cf-worker": "spineworkspace-gateway",
  "x-iw-gateway-auth": "fixture-private-assertion",
  "x-tenant-id": "tenant-a",
  "x-user-id": "user-a",
  "x-workspace-id": "workspace-a",
};

/** Actual checked-in D1 schema, local membership, and no external providers. */
export function knowledgeFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for (const migration of ["0001_unified_schema.sql", "028_knowledge_private_scopes.sql"])
    db.exec(readFileSync(new NodeURL(`../../../../sql-migrations/d1/${migration}`, import.meta.url), "utf8"));
  db.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,status TEXT,role TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
    INSERT INTO tenant_users VALUES('member-a','user-a','tenant-a','active','member'),
      ('member-b','user-b','tenant-a','active','member'),('member-c','user-a','tenant-b','active','member');
    INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a'),('workspace-c','tenant-b');`);
  function prepare(sql: string, parameters: SQLInputValue[] = []) {
    const numbered: SQLInputValue[] = [];
    const query = sql.replace(/\?(\d+)/g, (_match, n) => {
      numbered.push(parameters[Number(n) - 1]); return "?";
    });
    const values = numbered.length ? numbered : parameters;
    return {
      bind: (...args: SQLInputValue[]) => prepare(sql, args),
      first: async () => db.prepare(query).get(...values) ?? null,
      all: async () => ({ success: true, results: db.prepare(query).all(...values) }),
      run: async () => ({ success: true, meta: { changes: Number(db.prepare(query).run(...values).changes) } }),
    };
  }
  const DB: { prepare: Mock<(sql: string) => ReturnType<typeof prepare>> } = {
    prepare: vi.fn((sql: string) => prepare(sql)),
  };
  const env: {
    DATABASE_URL: string;
    ENVIRONMENT: string;
    GATEWAY_CONNECTOR_AUTH_SECRET: string;
    DB: D1Database;
    AI: { run: Mock };
    FILES: { put: Mock };
    STORE: { fetch: Mock };
    TASKS_QUEUE: { send: Mock };
    VECTORIZE_INDEX: { upsert: Mock };
  } = {
    DATABASE_URL: "", ENVIRONMENT: "test", GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-private-assertion",
    DB: DB as unknown as D1Database, AI: { run: vi.fn() }, FILES: { put: vi.fn() },
    STORE: { fetch: vi.fn() }, TASKS_QUEUE: { send: vi.fn() }, VECTORIZE_INDEX: { upsert: vi.fn() },
  };
  function file(id: string, version: string, user = "user-a", workspace = "workspace-a", tenant = "tenant-a") {
    db.prepare("INSERT INTO files(id,tenant_id,name,metadata) VALUES(?,?,?,?)")
      .run(id, tenant, id, JSON.stringify({ user_id: user, workspace_id: workspace }));
    db.prepare("INSERT INTO file_versions(id,tenant_id,file_id,status) VALUES(?,?,?,'completed')").run(version, tenant, id);
  }
  return { db, env, DB, file };
}
