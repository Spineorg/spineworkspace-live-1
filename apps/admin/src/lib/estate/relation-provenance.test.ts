import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONSOLE_RELATIONS, type RelationDescriptor } from "./spine-db";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const hasMigrations = existsSync(resolve(repoRoot, "sql-migrations"));

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function creates(sql: string, schema: string, table: string): boolean {
  const kind = String.raw`CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?(?:UNLOGGED\s+)?(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?`;
  const name = String.raw`(?=[\s(;]|$)`;
  const qualified = new RegExp(`${kind}"?${escape(schema)}"?\\."?${escape(table)}"?${name}`, "i");
  if (qualified.test(sql)) return true;
  // Only the default schema may be created unqualified; platform and spine never are.
  if (schema !== "public") return false;
  return new RegExp(`${kind}"?${escape(table)}"?${name}`, "i").test(sql);
}

const UNRECORDED = ["public.sync_dead_letter_queue", "public.v_tenant_sync_quota_status"];

describe.skipIf(!hasMigrations)("console relation provenance", () => {
  it("leaves exactly the two draft-only sync relations without a recorded migration", () => {
    const unrecorded = Object.values(CONSOLE_RELATIONS)
      .filter((descriptor) => descriptor.provenance === null)
      .map((descriptor) => `${descriptor.schema}.${descriptor.table}`)
      .sort();
    expect(unrecorded).toEqual(UNRECORDED);
  });

  it("explains every unrecorded relation and never cites an unnumbered draft", () => {
    for (const descriptor of Object.values(CONSOLE_RELATIONS) as RelationDescriptor[]) {
      if (descriptor.provenance === null) {
        expect(descriptor.unrecorded, `${descriptor.table} has no reason`).toMatch(/draft/);
      } else {
        expect(descriptor.provenance, `${descriptor.table} cites a draft`).not.toMatch(/xxx_/);
        expect(descriptor.unrecorded).toBeUndefined();
      }
    }
  });

  for (const descriptor of Object.values(CONSOLE_RELATIONS)) {
    if (descriptor.provenance === null) continue;
    const label = `${descriptor.schema}.${descriptor.table}`;

    it(`${label} is created by every migration it cites`, () => {
      const cited = descriptor.provenance.split(";").map((path) => path.trim());
      expect(cited.length).toBeGreaterThan(0);
      for (const path of cited) {
        const file = resolve(repoRoot, path);
        expect(existsSync(file), `${path} does not exist`).toBe(true);
        expect(
          creates(readFileSync(file, "utf8"), descriptor.schema, descriptor.table),
          `${path} does not create ${label}`
        ).toBe(true);
      }
    });
  }

  it("never cites the dark spine.memory_* family", () => {
    for (const descriptor of Object.values(CONSOLE_RELATIONS)) {
      expect(descriptor.schema === "spine" && descriptor.table.startsWith("memory_")).toBe(false);
    }
  });
});
