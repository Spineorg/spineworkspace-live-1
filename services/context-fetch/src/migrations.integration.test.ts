import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as typeof import("node:sqlite").DatabaseSync;

const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");
const migration0001 = readFileSync(
  resolve(migrationsDirectory, "0001_tenant_linked_views.sql"),
  "utf8"
);
const migration0002 = readFileSync(
  resolve(migrationsDirectory, "0002_active_context_operational.sql"),
  "utf8"
);
const migration0004 = readFileSync(
  resolve(migrationsDirectory, "0004_context_invalidation.sql"),
  "utf8"
);
const migration0005 = readFileSync(
  resolve(migrationsDirectory, "0005_context_invalidation_indexes.sql"),
  "utf8"
);
// Exact 0001 from pre-Task-5 repository commit a1b2b8d9abcdfa58674b20c8bc2bb3ae54d4bd3c.
const priorMigration0001 = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/0001_prior_to_active_context.sql"),
  "utf8"
);

const ACTIVE_CONTEXT_TABLES = [
  "entity_context_unresolved_links",
  "entity_context_uncertainties",
  "evidence_bound_ai_outputs",
  "entity360_projection_snapshots",
  "context_gateway_assertion_nonces",
  "context_invalidation_events",
] as const;

function existingTables(db: InstanceType<typeof DatabaseSync>): string[] {
  return (
    db
      .prepare(
        `SELECT name FROM sqlite_master
          WHERE type = 'table' AND name IN (${ACTIVE_CONTEXT_TABLES.map(() => "?").join(",")})
          ORDER BY name`
      )
      .all(...ACTIVE_CONTEXT_TABLES) as Array<{ name: string }>
  ).map((row) => row.name);
}

describe.skipIf(!DatabaseSync)("Active Context migrations", () => {
  it("installs all operational tables on a fresh database", () => {
    const db = new DatabaseSync(":memory:");

    db.exec(migration0001);
    db.exec(migration0002);
    db.exec(migration0004);
    db.exec(migration0005);

    expect(existingTables(db)).toEqual([...ACTIVE_CONTEXT_TABLES].sort());
    const indexes = (
      db
        .prepare(
          `SELECT name FROM sqlite_master
            WHERE type = 'index'
              AND name IN (
                'idx_context_snapshots_invalidate_workspace',
                'idx_context_snapshots_invalidate_principal',
                'idx_entity360_invalidate_anchor'
              )
            ORDER BY name`
        )
        .all() as Array<{ name: string }>
    ).map((row) => row.name);
    expect(indexes).toEqual([
      "idx_context_snapshots_invalidate_principal",
      "idx_context_snapshots_invalidate_workspace",
      "idx_entity360_invalidate_anchor",
    ]);
  });

  it("upgrades a database that already ran the prior 0001 and is idempotent", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(priorMigration0001);

    expect(existingTables(db)).toEqual([]);

    db.exec(migration0002);
    db.exec(migration0002);
    db.exec(migration0004);
    db.exec(migration0004);
    db.exec(migration0005);
    db.exec(migration0005);

    expect(existingTables(db)).toEqual([...ACTIVE_CONTEXT_TABLES].sort());
  });
});
