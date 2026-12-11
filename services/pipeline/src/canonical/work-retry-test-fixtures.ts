import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";

export const sqliteAvailable = Boolean(
  (process as any).getBuiltinModule?.("node:sqlite")?.DatabaseSync
);
export function createWorkRetryDatabase(upgrade = true) {
  const DatabaseSync = (process as any).getBuiltinModule("node:sqlite").DatabaseSync;
  const database = new DatabaseSync(":memory:");
  database.exec(
    readFileSync(
      new NodeURL(
        "../../../../sql-migrations/103_work_canonical_retry_outbox.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  const migrate = () =>
    database.exec(
      readFileSync(
        new NodeURL("../../../../sql-migrations/109_work_retry_revisions.sql", import.meta.url),
        "utf8"
      )
    );
  if (upgrade) migrate();
  const d1 = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...parameters: unknown[]) {
          values = parameters;
          return statement;
        },
        async run() {
          const result = database.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
        async first() {
          return database.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { success: true, results: database.prepare(sql).all(...values) };
        },
      };
      return statement;
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      database.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  return { database, d1, migrate };
}
