import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  isTenantMembershipRowId,
  membershipPrincipalId,
  SQL_PRINCIPAL_MATCH,
  SQL_TENANT_PRINCIPAL_MATCH,
  tenantMembershipRowId,
} from "./tenant-membership";

describe("tenant membership association", () => {
  it("keys a membership row by tenant and principal, not by principal alone", () => {
    expect(tenantMembershipRowId("tenant-a", "user-p")).toBe("mem:tenant-a:user-p");
    expect(tenantMembershipRowId("tenant-b", "user-p")).toBe("mem:tenant-b:user-p");
    expect(isTenantMembershipRowId("mem:tenant-a:user-p")).toBe(true);
    expect(isTenantMembershipRowId("user-p")).toBe(false);
  });

  it("prefers principal_id over a membership row id", () => {
    expect(membershipPrincipalId({ id: "mem:tenant-a:user-p", principal_id: "user-p" })).toBe("user-p");
    expect(membershipPrincipalId({ id: "user-p", principal_id: null })).toBe("user-p");
  });

  it("exports predicates that bind principal twice so legacy id rows still match", () => {
    expect(SQL_TENANT_PRINCIPAL_MATCH).toContain("principal_id = ?");
    expect(SQL_PRINCIPAL_MATCH).toContain("id = ?");
  });

  it.each([null, ""])("retains a legacy id only when its principal binding is absent (%s)", (principalId) => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT)");
      db.prepare("INSERT INTO tenant_users VALUES ('person', ?, 'legacy-tenant', 'active')").run(principalId);
      const rows = db.prepare(`SELECT tenant_id FROM tenant_users WHERE ${SQL_PRINCIPAL_MATCH} AND status = 'active'`)
        .all("person", "person");
      expect(rows).toEqual([{ tenant_id: "legacy-tenant" }]);
    } finally { db.close(); }
  });

  it("uses explicit principal bindings, rejects colliding row ids, and preserves active filtering", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT);
        INSERT INTO tenant_users VALUES
          ('membership-valid', 'person', 'authorized-tenant', 'active'),
          ('person', 'someone-else', 'foreign-tenant', 'active'),
          ('membership-revoked', 'person', 'revoked-tenant', 'revoked');`);
      const rows = db.prepare(`SELECT tenant_id FROM tenant_users WHERE ${SQL_PRINCIPAL_MATCH} AND status = 'active'`)
        .all("person", "person");
      expect(rows).toEqual([{ tenant_id: "authorized-tenant" }]);
    } finally { db.close(); }
  });

  it("scopes the strict principal match to a tenant without accepting a foreign row id", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT);
        INSERT INTO tenant_users VALUES
          ('person', 'someone-else', 'tenant-a', 'active'),
          ('member-person', 'person', 'tenant-a', 'active'),
          ('revoked-person', 'person', 'tenant-a', 'revoked'),
          ('member-other-tenant', 'person', 'tenant-b', 'active');`);
      expect(db.prepare(`SELECT id FROM tenant_users WHERE ${SQL_TENANT_PRINCIPAL_MATCH} AND status = 'active'`)
        .all("tenant-a", "person", "person")).toEqual([{ id: "member-person" }]);
    } finally { db.close(); }
  });

  it.each([null, ""])("preserves tenant-scoped legacy id rows with no principal binding (%s)", (principalId) => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT)");
      db.prepare("INSERT INTO tenant_users VALUES ('person', ?, 'tenant-a', 'active')").run(principalId);
      expect(db.prepare(`SELECT id FROM tenant_users WHERE ${SQL_TENANT_PRINCIPAL_MATCH} AND status = 'active'`)
        .all("tenant-a", "person", "person")).toEqual([{ id: "person" }]);
    } finally { db.close(); }
  });
});
