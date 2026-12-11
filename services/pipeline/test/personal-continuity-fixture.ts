import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
/** Disposable local file fixture; never opens configured runtime databases. */
export function personalContinuityFixture(migration = new URL("../migrations/0019_personal_continuity.sql", import.meta.url)) {
  const directory = mkdtempSync(path.join(tmpdir(), "spine-personal-journey-")),
    file = path.join(directory, "personal.sqlite");
  let sql = new DatabaseSync(file),
    tail = Promise.resolve();
  const db = {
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
          return { success: true, results: sql.prepare(query).all(...values) };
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
        sql.exec("BEGIN");
        try {
          const result = [];
          for (const s of statements) result.push(await s.run());
          sql.exec("COMMIT");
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
  sql.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT,metadata TEXT);
 INSERT INTO tenants VALUES('tenant-a','active');INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a');INSERT INTO tenant_users VALUES('m-a','tenant-a','actor-a','member','active',NULL),('m-b','tenant-a','actor-b','owner','active',NULL);
 CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,context_id TEXT,role TEXT,department TEXT,route TEXT,view_id TEXT,context_type TEXT,entity_type TEXT,entity_id TEXT,work_id TEXT,event_type TEXT,event_id TEXT,occurred_at TEXT,correlation_id TEXT,metadata TEXT,updated_at TEXT,expires_at TEXT,PRIMARY KEY(tenant_id,user_id));`);
  sql.exec(
    readFileSync(fileURLToPath(migration.toString()), "utf8")
  );
  return {
    db,
    get sql() {
      return sql;
    },
    restart() {
      sql.close();
      sql = new DatabaseSync(file);
    },
    close() {
      sql.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
