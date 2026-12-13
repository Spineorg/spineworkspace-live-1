import { readFileSync } from "node:fs";
const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationSql = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../sql-migrations/d1/023_tenant_users_principal_membership.sql"),
  "utf8"
);

const BEFORE = `
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  role TEXT DEFAULT 'member',
  status TEXT DEFAULT 'active',
  department TEXT,
  awareness_profile_id TEXT,
  plan TEXT DEFAULT 'free',
  metadata TEXT DEFAULT '{}',
  last_seen_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(tenant_id, email)
);
`;

describe.skipIf(!DatabaseSync)("023 tenant_users principal membership", () => {
  it("keeps existing rows and then accepts the same principal in another tenant", () => {
    if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
    const raw = new DatabaseSync(":memory:");
    raw.exec(BEFORE);
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, email, name, role) VALUES ('user-p', 'tenant-a', 'p@example.com', 'P', 'owner')`
      )
      .run();
    raw.exec(migrationSql);
    const preserved = raw.prepare("SELECT principal_id, role FROM tenant_users WHERE tenant_id = 'tenant-a'").get() as {
      principal_id: string;
      role: string;
    };
    expect(preserved).toEqual({ principal_id: "user-p", role: "owner" });
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role)
         VALUES ('mem:tenant-b:user-p', 'tenant-b', 'user-p', 'p@example.com', 'P', 'member')`
      )
      .run();
    const roles = raw
      .prepare("SELECT tenant_id, role FROM tenant_users WHERE principal_id = 'user-p' ORDER BY tenant_id")
      .all() as Array<{ tenant_id: string; role: string }>;
    expect(roles).toEqual([
      { tenant_id: "tenant-a", role: "owner" },
      { tenant_id: "tenant-b", role: "member" },
    ]);
  });
});
