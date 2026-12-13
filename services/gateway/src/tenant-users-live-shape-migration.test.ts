import { readFileSync } from "node:fs";
const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SQL_TENANT_PRINCIPAL_MATCH } from "@spineworkspace/types";

const migrationSql = readFileSync(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../sql-migrations/d1/024_tenant_users_membership_live_shape.sql"
  ),
  "utf8"
);

/**
 * The LIVE TEST D1 shape, read verbatim from sqlite_master on
 * spineworkspace-spine-test (2026-10-08). Neither 023 (expects department /
 * awareness_profile_id / plan) nor tenants 0011 (expects avatar_url) can run
 * against this shape — 024 is the rebuild that applies to it.
 */
const LIVE_TEST_D1_DDL = `
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, last_seen_at TEXT)
`;

describe.skipIf(!DatabaseSync)("024 tenant_users live-shape membership rebuild", () => {
  it("preserves every row, backfills principal_id from id, and drops the global email unique", () => {
    if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
    const raw = new DatabaseSync(":memory:");
    raw.exec(LIVE_TEST_D1_DDL);
    const seed = raw.prepare(
      `INSERT INTO tenant_users (id, tenant_id, email, name, role, status, metadata, created_at, updated_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, 'active', '{}', '2026-08-17T16:16:15.946Z', '2026-08-17T16:16:15.946Z', NULL)`
    );
    seed.run("ae5a565a-2a59-4e5e-932d-8fce6c95cd04", "16f93b56-1752-4818-82c2-55356cec286a", "admin@integratewise.ai", "IntegrateWise Admin", "owner");
    seed.run("K3JxIbbzqBaFZVBjDLG05AIuSEto", "iw-customer-zero", "", "legacy-cz-row", "admin");
    seed.run("U3JTnantN8p3F9RWrVP55mp53Alh", "iw-customer-zero", "founder@spineworkspace.com", "founder", "owner");
    seed.run("U3KIod3JhSNoudyQxZmyTESVJwRJ", "tenant-demo-uat-acme", "owner@demo-uat-acme.example", "Demo UAT Owner", "owner");

    raw.exec(migrationSql);

    const rows = raw.prepare("SELECT id, tenant_id, principal_id, email, name, role, status FROM tenant_users ORDER BY tenant_id, id").all() as Array<{
      id: string;
      tenant_id: string;
      principal_id: string;
      email: string;
      name: string;
      role: string;
      status: string;
    }>;
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.principal_id).toBe(row.id);
      expect(row.name.length).toBeGreaterThan(0);
    }

    // The legacy empty-email CZ row survives with its membership id intact.
    const legacy = rows.find((r) => r.email === "");
    expect(legacy?.principal_id).toBe("K3JxIbbzqBaFZVBjDLG05AIuSEto");

    // Global UNIQUE(email) is gone: the same email is now legal in two tenants
    // (that is the many-to-many point), while per-tenant uniqueness holds.
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES ('mem-2', 'tenant-b', 'U3JTnantN8p3F9RWrVP55mp53Alh', 'founder@spineworkspace.com', 'founder', 'owner', 'active', '{}', 'x', 'x')`
      )
      .run();
    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE email = 'founder@spineworkspace.com'").get()
    ).toEqual({ n: 2 });

    expect(() =>
      raw
        .prepare(
          `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
           VALUES ('mem-3', 'tenant-b', 'U3JTnantN8p3F9RWrVP55mp53Alh', 'founder@spineworkspace.com', 'founder', 'owner', 'active', '{}', 'x', 'x')`
        )
        .run()
    ).toThrow();
  });

  it("keeps name NOT NULL and resolves legacy rows through the gateway principal match", () => {
    if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
    const raw = new DatabaseSync(":memory:");
    raw.exec(LIVE_TEST_D1_DDL);
    raw.exec(migrationSql);

    const columns = raw.prepare("PRAGMA table_info(tenant_users)").all() as Array<{
      name: string;
      notnull: number;
    }>;
    const nameCol = columns.find((c) => c.name === "name");
    expect(nameCol?.notnull).toBe(1);
    const principalCol = columns.find((c) => c.name === "principal_id");
    expect(principalCol?.notnull).toBe(1);

    // Legacy row (principal_id backfilled from id) resolves through the same
    // predicate the gateway and tenants service use.
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES ('legacy-id', 'tenant-a', 'legacy-id', 'p@example.com', 'P', 'owner', 'active', '{}', 'x', 'x')`
      )
      .run();
    expect(
      raw
        .prepare(`SELECT id FROM tenant_users WHERE tenant_id = 'tenant-a' AND ${SQL_TENANT_PRINCIPAL_MATCH}`)
        .get("tenant-a", "legacy-id", "legacy-id")
    ).toBeDefined();

    // A principal joining a second tenant through the sync path succeeds.
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES ('mem-2', 'tenant-b', 'legacy-id', 'p@example.com', 'P', 'member', 'active', '{}', 'x', 'x')`
      )
      .run();
    expect(
      raw.prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE principal_id = 'legacy-id'").get()
    ).toEqual({ n: 2 });
  });
});
