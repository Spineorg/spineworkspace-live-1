const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it } from "vitest";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";
import { ensureVerifiedTenantMembership, type MembershipSyncDb } from "./tenant-membership-sync";

const DDL = `
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active',
  settings TEXT NOT NULL DEFAULT '{}', metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, principal_id),
  UNIQUE(tenant_id, email)
);
`;

function sqliteDb(failWrites = false): { raw: SqliteDatabase; db: MembershipSyncDb } {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(DDL);
  const db: MembershipSyncDb = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const params = args as Array<string | number | null>;
          return {
            async first<T>() {
              return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
            },
            async run() {
              if (failWrites && /^\s*(INSERT|UPDATE)/i.test(sql)) {
                throw new Error("d1_write_rejected");
              }
              const result = raw.prepare(sql).run(...params);
              return { meta: { changes: Number(result.changes) } };
            },
          };
        },
      };
    },
  };
  return { raw, db };
}

describe.skipIf(!DatabaseSync)("ensureVerifiedTenantMembership", () => {
  it("projects any verified tenant, including Customer Zero, without CZ-named settings", async () => {
    const { raw, db } = sqliteDb();
    const result = await ensureVerifiedTenantMembership(
      { DB: db },
      {
        tenantId: "iw-customer-zero",
        principalId: "user-1",
        email: "ada@example.com",
        roles: ["owner"],
      }
    );
    expect(result.ok).toBe(true);
    const tenant = raw.prepare("SELECT id, plan, settings FROM tenants WHERE id = ?").get("iw-customer-zero") as {
      id: string;
      plan: string;
      settings: string;
    };
    expect(tenant).toMatchObject({ id: "iw-customer-zero", plan: "free", settings: "{}" });
    const member = raw
      .prepare("SELECT tenant_id, role, email, principal_id FROM tenant_users WHERE principal_id = ?")
      .get("user-1") as {
      tenant_id: string;
      role: string;
      email: string;
      principal_id: string;
    };
    expect(member).toEqual({
      tenant_id: "iw-customer-zero",
      role: "owner",
      email: "ada@example.com",
      principal_id: "user-1",
    });
  });

  it("does not invent a tenant when identity did not verify one", async () => {
    const { raw, db } = sqliteDb();
    const result = await ensureVerifiedTenantMembership({ DB: db }, { tenantId: "", principalId: "user-1" });
    expect(result).toEqual({ ok: true, skipped: true });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenants").get()).toEqual({ n: 0 });
  });

  it("keeps independent roles for one principal across tenants", async () => {
    const { raw, db } = sqliteDb();
    const owner = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-a", principalId: "user-p", email: "p@example.com", roles: ["owner"] }
    );
    const member = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-b", principalId: "user-p", email: "p@example.com", roles: ["member"] }
    );
    const viewer = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-c", principalId: "user-p", email: "p@example.com", roles: [] }
    );
    const clerkOwner = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-d", principalId: "user-p", email: "p@example.com", roles: ["org:owner"] }
    );
    const clerkAdmin = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-e", principalId: "user-p", email: "p@example.com", roles: ["org:admin"] }
    );
    expect(owner.ok && member.ok && viewer.ok && clerkOwner.ok && clerkAdmin.ok).toBe(true);
    const rows = raw
      .prepare("SELECT tenant_id, role FROM tenant_users WHERE principal_id = ? ORDER BY tenant_id")
      .all("user-p") as Array<{ tenant_id: string; role: string }>;
    expect(rows).toEqual([
      { tenant_id: "tenant-a", role: "owner" },
      { tenant_id: "tenant-b", role: "member" },
      { tenant_id: "tenant-c", role: "member" },
      { tenant_id: "tenant-d", role: "owner" },
      { tenant_id: "tenant-e", role: "admin" },
    ]);
  });

  it("keeps durable roles when a session switches tenants instead of promoting from session claims", async () => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-a", principalId: "user-p", email: "p@example.com", roles: ["owner"] }
    );
    await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-b", principalId: "user-p", email: "p@example.com", roles: ["member"] }
    );
    const switched = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-b", principalId: "user-p", email: "p@example.com", roles: ["admin"] }
    );
    expect(switched.ok).toBe(true);
    expect(raw.prepare("SELECT role FROM tenant_users WHERE tenant_id = 'tenant-a'").get()).toEqual({ role: "owner" });
    expect(raw.prepare("SELECT role FROM tenant_users WHERE tenant_id = 'tenant-b'").get()).toEqual({ role: "member" });
  });

  it("preserves the durable admin role and work profile when refreshed by principal", async () => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-admin", principalId: "user-p", email: "p@example.com", roles: ["admin"],
    });
    const metadata = { work_profile: { role: "sales-manager", projectionId: "sales" }, preferences: { locale: "en" } };
    raw.prepare("UPDATE tenant_users SET metadata = ? WHERE tenant_id = ?")
      .run(JSON.stringify(metadata), "tenant-admin");
    const principalId = "user-p";

    const refreshed = await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-admin", principalId, email: "p@example.com", roles: ["member"],
    });
    expect(refreshed).toMatchObject({ ok: true, role: "admin" });
    const saved = raw.prepare("SELECT role, status, metadata FROM tenant_users WHERE tenant_id = ? AND principal_id = ?")
      .get("tenant-admin", principalId) as { role: string; status: string; metadata: string };
    expect(saved.role).toBe("admin");
    expect(saved.status).toBe("active");
    expect(JSON.parse(saved.metadata)).toEqual({ ...metadata, membership_source: "verified_identity" });
    raw.close();
  });

  it("does not transfer a privileged membership to a different principal with the same email", async () => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-admin", principalId: "original-p", email: "same@example.com", roles: ["admin"],
    });
    const before = raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = ?").get("tenant-admin");

    const result = await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-admin", principalId: "different-p", email: "same@example.com", roles: ["member"],
    });
    expect(result).toMatchObject({ ok: false, code: "MEMBERSHIP_PRINCIPAL_MISMATCH" });
    expect(raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = ?").get("tenant-admin")).toEqual(before);
    raw.close();
  });

  it("rejects a legacy row id bound to another principal without provisioning a second membership", async () => {
    const { raw, db } = sqliteDb();
    raw.prepare(`INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, created_at, updated_at)
      VALUES ('person', 'tenant-a', 'foreign-principal', 'foreign@example.test', 'Foreign', 'admin', ?, ?)`).run(
      "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
    const before = raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = 'tenant-a'").all();

    const result = await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-a", principalId: "person", email: "person@example.test", roles: ["owner"],
    });
    expect(result).toMatchObject({ ok: false, code: "MEMBERSHIP_PRINCIPAL_MISMATCH" });
    expect(raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = 'tenant-a'").all()).toEqual(before);
    raw.close();
  });

  it("preserves a work-profile update that lands while the session refresh is in flight", async () => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-admin", principalId: "user-p", email: "p@example.com", roles: ["admin"],
    });
    let changed = false;
    const interleavedDb: MembershipSyncDb = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return { bind(...params) {
          const bound = statement.bind(...params);
          return { ...bound, async first<T>() {
            const row = await bound.first<T>();
            if (!changed && /SELECT id, .* FROM tenant_users/.test(sql)) {
              changed = true;
              raw.prepare("UPDATE tenant_users SET metadata = ? WHERE tenant_id = ?")
                .run(JSON.stringify({ work_profile: { role: "sales-manager" } }), "tenant-admin");
            }
            return row;
          } };
        } };
      },
    };
    const result = await ensureVerifiedTenantMembership({ DB: interleavedDb }, {
      tenantId: "tenant-admin", principalId: "user-p", email: "p@example.com", roles: ["member"],
    });
    expect(result.ok).toBe(true);
    const saved = raw.prepare("SELECT metadata FROM tenant_users WHERE tenant_id = ?").get("tenant-admin") as { metadata: string };
    expect(JSON.parse(saved.metadata).work_profile).toEqual({ role: "sales-manager" });
    raw.close();
  });

  it.each(["revoked", "suspended"])("does not reactivate a %s membership from a stale selected-tenant claim", async (status) => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-denied", principalId: "user-p", email: "p@example.com", roles: ["owner"],
    });
    raw.prepare("UPDATE tenant_users SET status = ?, metadata = ? WHERE tenant_id = ?")
      .run(status, JSON.stringify({ work_profile: { role: "sales-rep" } }), "tenant-denied");
    const before = raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = ?").get("tenant-denied");

    const result = await ensureVerifiedTenantMembership({ DB: db }, {
      tenantId: "tenant-denied", principalId: "user-p", email: "p@example.com", roles: ["owner"],
    });
    expect(result).toMatchObject({ ok: false, code: "MEMBERSHIP_INACTIVE" });
    expect(raw.prepare("SELECT * FROM tenant_users WHERE tenant_id = ?").get("tenant-denied")).toEqual(before);
    raw.close();
  });

  it("does not project or update a membership under a disabled tenant", async () => {
    const { raw, db } = sqliteDb();
    const input = { tenantId: "tenant-disabled", principalId: "person", email: "person@example.test", roles: ["owner"] };
    await ensureVerifiedTenantMembership({ DB: db }, input);
    raw.exec("UPDATE tenants SET status='suspended'");
    const before = raw.prepare("SELECT * FROM tenant_users").all();
    expect(await ensureVerifiedTenantMembership({ DB: db }, input)).toMatchObject({ ok: false, code: "MEMBERSHIP_INACTIVE", message: "tenant_inactive" });
    expect(await ensureVerifiedTenantMembership({ DB: db }, { ...input, principalId: "new-person", email: "new@example.test" })).toMatchObject({ ok: false, code: "MEMBERSHIP_INACTIVE" });
    expect(raw.prepare("SELECT * FROM tenant_users").all()).toEqual(before);
    raw.close();
  });

  it("treats removal as a deleted row and revocation as inactive", async () => {
    const { raw, db } = sqliteDb();
    await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-a", principalId: "user-p", email: "p@example.com", roles: ["owner"] }
    );
    raw.prepare("DELETE FROM tenant_users WHERE tenant_id = ? AND principal_id = ?").run("tenant-a", "user-p");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE principal_id = ?").get("user-p")).toEqual({ n: 0 });

    await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-b", principalId: "user-p", email: "p@example.com", roles: ["member"] }
    );
    raw.prepare("UPDATE tenant_users SET status = 'revoked' WHERE tenant_id = ?").run("tenant-b");
    const active = raw
      .prepare("SELECT COUNT(*) AS n FROM tenant_users WHERE principal_id = ? AND status = 'active'")
      .get("user-p") as { n: number };
    expect(active.n).toBe(0);
  });

  it("returns a failure when the membership write does not land", async () => {
    const { raw, db } = sqliteDb(true);
    const result = await ensureVerifiedTenantMembership(
      { DB: db },
      { tenantId: "tenant-acme", principalId: "user-2", email: "ops@acme.test", roles: ["member"] }
    );
    expect(result).toMatchObject({ ok: false, code: "MEMBERSHIP_SYNC_FAILED" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("returns a failure when the store is missing", async () => {
    const result = await ensureVerifiedTenantMembership(
      {},
      { tenantId: "tenant-acme", principalId: "user-2", email: "ops@acme.test" }
    );
    expect(result).toEqual({
      ok: false,
      code: "MEMBERSHIP_SYNC_FAILED",
      message: "membership_store_unavailable",
    });
  });
});
