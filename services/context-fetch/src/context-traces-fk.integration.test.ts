import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadContextAssemblyDashboard, recordContextAssemblyTrace } from "./context-assembly-trace";

const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as typeof import("node:sqlite").DatabaseSync;
const migrations = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");
const read = (name: string) => readFileSync(resolve(migrations, name), "utf8");

const TENANT = "tenant-u3kp0tvmnupr6l9jp2zphwxzorbg";

/** node:sqlite binds positional `?`. D1 numbered `?N` indexes are expanded first. */
function sqliteBind(sql: string, params: unknown[]): { sql: string; params: unknown[] } {
  if (!/\?\d+/.test(sql)) return { sql, params };
  const ordered: unknown[] = [];
  const rewritten = sql.replace(/\?(\d+)/g, (_match, digits: string) => {
    ordered.push(params[Number(digits) - 1]);
    return "?";
  });
  return { sql: rewritten, params: ordered };
}

/** Minimal D1 facade over node:sqlite (prepare/bind/run/all/first). */
function d1(db: InstanceType<typeof DatabaseSync>): D1Database {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          params = values;
          return stmt;
        },
        async run() {
          const bound = sqliteBind(sql, params);
          db.prepare(bound.sql).run(...(bound.params as never[]));
          return { success: true };
        },
        async all() {
          const bound = sqliteBind(sql, params);
          return { results: db.prepare(bound.sql).all(...(bound.params as never[])) };
        },
        async first() {
          const bound = sqliteBind(sql, params);
          return db.prepare(bound.sql).get(...(bound.params as never[])) ?? null;
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
}

/** Shape of the shared spine D1 `tenants` table on TEST (pre-dates 0001). */
function sharedSpineD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`CREATE TABLE tenants (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active',
    settings TEXT NOT NULL DEFAULT '{}', metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.exec("ALTER TABLE tenants ADD COLUMN tenant_id TEXT");
  db.exec("ALTER TABLE tenants ADD COLUMN tenant_slug TEXT");
  db.exec(read("0001_tenant_linked_views.sql"));
  db.exec(read("0002_active_context_operational.sql"));
  db.exec(read("0004_context_invalidation.sql"));
  db.prepare(
    "INSERT INTO tenants (id, name, slug, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(TENANT, TENANT, TENANT, "2026-10-08T00:00:00Z", "2026-10-08T00:00:00Z", TENANT);
  return db;
}

const trace = {
  fetchRunId: "run-1",
  tenantId: TENANT,
  principalId: "U3KP0tvmnuPR6L9jP2zPhWXzorBG",
  contextId: "ctx-1",
  status: "assembled" as const,
  latencyMs: 42,
  exclusions: [],
  configSha: null,
  configAuthority: "unknown" as const,
  startedAt: "2026-10-09T06:00:00.000Z",
  completedAt: "2026-10-09T06:00:00.042Z",
};

describe.skipIf(!DatabaseSync)("context:traces over the shared spine D1", () => {
  it("reproduces the defect: without a unique tenants.tenant_id every trace insert fails", async () => {
    const db = sharedSpineD1();
    await expect(recordContextAssemblyTrace(d1(db), trace)).rejects.toThrow(/foreign key mismatch/i);
    expect((await loadContextAssemblyDashboard(d1(db), TENANT)).traces).toEqual([]);
  });

  it("after 0006, traces recorded by context:fetch are returned for the tenant only", async () => {
    const db = sharedSpineD1();
    db.exec(read("0006_tenants_tenant_id_unique.sql"));
    db.exec(read("0006_tenants_tenant_id_unique.sql")); // idempotent
    await recordContextAssemblyTrace(d1(db), trace);
    const dashboard = await loadContextAssemblyDashboard(d1(db), TENANT);
    expect(dashboard.traces).toHaveLength(1);
    expect(dashboard.traces[0]).toMatchObject({ fetchRunId: "run-1", tenantId: TENANT, status: "assembled" });
    expect((await loadContextAssemblyDashboard(d1(db), "tenant-other")).traces).toEqual([]);
    // FK still enforced: an unknown tenant cannot write traces.
    await expect(
      recordContextAssemblyTrace(d1(db), { ...trace, fetchRunId: "run-2", tenantId: "tenant-unknown" })
    ).rejects.toThrow(/FOREIGN KEY constraint failed/i);
  });
});
