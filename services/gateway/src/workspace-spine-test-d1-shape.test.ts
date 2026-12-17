const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it } from "vitest";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";
import { getSpineEntities, routeWorkspaceSpineRequest } from "./workspace-spine";

/**
 * Regression for the Seeded UAT dry run (2026-10-06): on the TEST lane D1,
 * `tenant_users` has no `department` column and `spine_entities` has no
 * `payload` column (body lives in `metadata`). Work profile and the spine
 * entity slice returned 500 there. Shapes mirror PRAGMA table_info on test D1.
 */
const TEST_D1_DDL = `
CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
  email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active', metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT, updated_at TEXT,
  UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));
CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'production', settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT, updated_at TEXT);
CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, domains TEXT, industry TEXT,
  department TEXT, updated_at TEXT, schema_version TEXT DEFAULT 'v1',
  connected_connectors TEXT DEFAULT '[]', subscription_tier TEXT DEFAULT 'free');
CREATE TABLE spine_entities (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, entity_type TEXT NOT NULL,
  name TEXT, status TEXT DEFAULT 'active', metadata TEXT DEFAULT '{}', source_tool TEXT,
  source_id TEXT, created_at TEXT, updated_at TEXT, data TEXT, source TEXT);
`;

function d1(): { raw: SqliteDatabase; db: D1Database } {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(TEST_D1_DDL);
  const stmt = (sql: string, params: Array<string | number | null> = []) => ({
    bind: (...args: unknown[]) => stmt(sql, args as Array<string | number | null>),
    async first<T>() {
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: raw.prepare(sql).all(...params) as T[] };
    },
    async run() {
      const r = raw.prepare(sql).run(...params);
      return { meta: { changes: Number(r.changes) } };
    },
  });
  return { raw, db: { prepare: (sql: string) => stmt(sql) } as unknown as D1Database };
}

const T = "tenant-demo-uat-acme";

describe.skipIf(!DatabaseSync)("workspace-spine on the TEST lane D1 shape", () => {
  it("GET /workspace/profile does not 500 without tenant_users.department", async () => {
    const { raw, db } = d1();
    raw.exec(`INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, metadata)
      VALUES ('demo-uat-acme', '${T}', 'demo-uat-acme', 'owner@demo-uat-acme.example', 'Owner', 'owner', '{"department":"CUSTOMER_SUCCESS"}');
      INSERT INTO workspaces (id, tenant_id, name) VALUES ('ws-${T}', '${T}', 'Primary');
      INSERT INTO tenant_spine_config (tenant_id, domains, department) VALUES ('${T}', '["CUSTOMER_SUCCESS"]', 'CUSTOMER_SUCCESS');`);
    const res = await routeWorkspaceSpineRequest(
      new Request("https://gw.test/api/v1/workspace/profile", { headers: { "x-user-id": "demo-uat-acme" } }),
      { DB: db } as never,
      T
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as Record<string, any>;
    expect(body.role).toBe("owner");
    expect(body.department).toBe("CUSTOMER_SUCCESS");
    expect(body.workspace?.id).toBe(`ws-${T}`);
  });

  it("getSpineEntities reads `metadata` when spine_entities has no `payload`", async () => {
    const { raw, db } = d1();
    raw.exec(`INSERT INTO spine_entities (id, tenant_id, entity_type, name, status, metadata, updated_at)
      VALUES ('demo-uat-acme-acct-northwind', '${T}', 'account', 'Northwind', 'active', '{"is_demo":true,"health_score":38}', '2026-10-06');`);
    const res = await getSpineEntities({ DB: db } as never, T, { limit: 5 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entities: Array<{ id: string; metadata: Record<string, unknown> }> };
    expect(body.entities).toHaveLength(1);
    expect(body.entities[0].metadata).toMatchObject({ is_demo: true, health_score: 38 });
  });
});
