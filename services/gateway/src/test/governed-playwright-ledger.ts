/**
 * Browser proof fixture: use actual migrated SQL for action authority while the
 * identity, provider and canonical services retain their explicit test fixtures.
 */
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { createGovernedWorkbenchDb } from "./governed-workbench-harness";

interface LedgerStatement {
  bind(...values: SQLInputValue[]): LedgerStatement;
  first(): Promise<Record<string, SQLOutputValue> | null>;
  all(): Promise<{ results: Record<string, SQLOutputValue>[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export function createGovernedPlaywrightLedger() {
  const fixture = createGovernedWorkbenchDb();
  const ledger = new DatabaseSync(":memory:");
  ledger.exec("PRAGMA foreign_keys = ON");
  ledger.exec(readFileSync(new NodeURL("../../../../sql-migrations/d1/027_workbench_action_ledger.sql", import.meta.url), "utf8"));
  const statement = (sql: string, values: SQLInputValue[] = []): LedgerStatement => ({
    bind: (...params: SQLInputValue[]) => statement(sql, params),
    first: async () => ledger.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: ledger.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(ledger.prepare(sql).run(...values).changes) } }),
  });
  return {
    db: {
      prepare(sql: string) {
        return /\b(?:action_proposals|action_runs|action_audit)\b/i.test(sql)
          ? statement(sql)
          : fixture.db.prepare(sql);
      },
    },
    close: () => ledger.close(),
  };
}
