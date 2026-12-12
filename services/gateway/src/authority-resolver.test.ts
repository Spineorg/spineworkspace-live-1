const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it } from "vitest";
import { ALL_DEPARTMENTS } from "./domain-grants";
import { AuthorityResolver } from "./index";

/**
 * The AuthorityResolver must never auto-provision membership. Membership is
 * created exclusively by the Descope-verified sign-in sync path; a request
 * naming an unknown (tenantId, principalId) pair is denied.
 */
const DDL = `
CREATE TABLE tenants (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active');
INSERT INTO tenants(id) VALUES ('tenant-x');
CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, domains TEXT, industry TEXT,
  schema_version TEXT DEFAULT '1', subscription_tier TEXT DEFAULT 'free', connected_connectors TEXT,
  created_at TEXT, updated_at TEXT);
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}',
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, principal_id),
  UNIQUE(tenant_id, email)
);
`;

function sqliteDb(seedMemberships: Array<{ role: string; status: string; metadata?: string }> = []) {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(DDL);
  const executed: string[] = [];
  if (seedMemberships.length > 0) {
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES (?, 'tenant-x', 'principal-p', 'p@example.com', 'P', ?, ?, '{}', 'x', 'x')`
      )
      .run(`mem-${Math.random().toString(36).slice(2)}`, ...seedMemberships.flatMap((m) => [m.role, m.status]));
    if (seedMemberships[0].metadata) raw.prepare("UPDATE tenant_users SET metadata = ?").run(seedMemberships[0].metadata);
  }
  const db = {
    __executed: executed,
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              executed.push(`first: ${sql}`);
              return (raw.prepare(sql).get(...(args as never[])) as T | undefined) ?? null;
            },
            async all<T>() {
              executed.push(`all: ${sql}`);
              return { results: raw.prepare(sql).all(...(args as never[])) as T[] };
            },
            async run() {
              executed.push(`run: ${sql}`);
              raw.prepare(sql).run(...(args as never[]));
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
  return { raw, db };
}

function resolveRequest() {
  return new Request("https://gateway.test/authority-resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId: "tenant-x", principalId: "principal-p", workspaceId: "ws-1" }),
  });
}

async function resolveWith(db: unknown) {
  const resolver = new AuthorityResolver({} as never, { DB: db } as never);
  return resolver.fetch(resolveRequest());
}

describe.skipIf(!DatabaseSync)("AuthorityResolver — deny by default, never auto-provision", () => {
  it("keeps an owner's complete account when a work role is saved", async () => {
    const { raw, db } = sqliteDb([{ role: "owner", status: "active", metadata: JSON.stringify({ work_profile: { role: "sales-rep" } }) }]);
    const response = await resolveWith(db);
    const grant = await response.json() as { departmentIds: string[]; roleIds: string[]; effectiveCapabilities: string[] };
    expect(grant.departmentIds).toEqual([...ALL_DEPARTMENTS]);
    expect(grant.roleIds).toContain("sales-rep");
    expect(grant.effectiveCapabilities).toContain("sales.*");
    expect(grant.effectiveCapabilities).toContain("finance.*");
    raw.close();
  });
  it("denies an unknown principal and creates no membership row", async () => {
    const { raw, db } = sqliteDb([]);
    const res = await resolveWith(db);
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull(); // DENY_GRANT
    // The pre-024 auto-provision INSERT would have created a row here.
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
  });

  it("denies a revoked membership without reactivating or inserting", async () => {
    const { raw, db } = sqliteDb([{ role: "owner", status: "revoked" }]);
    const res = await resolveWith(db);
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
    expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users").get()).toEqual({ n: 1 });
    expect(
      raw.prepare("SELECT status FROM tenant_users WHERE principal_id = 'principal-p'").get()
    ).toEqual({ status: "revoked" });
  });

  it("denies a legacy row id collision with another explicit membership principal", async () => {
    const { raw, db } = sqliteDb([{ role: "owner", status: "active", metadata: JSON.stringify({ work_profile: { role: "sales-rep" } }) }]);
    raw.prepare("UPDATE tenant_users SET id = 'principal-p', principal_id = 'different-principal'").run();
    const before = raw.prepare("SELECT * FROM tenant_users").get();
    const response = await resolveWith(db);
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
    expect(raw.prepare("SELECT * FROM tenant_users").get()).toEqual(before);
    raw.close();
  });

  it("bootstraps tenant_spine_config metadata for an unknown tenant without granting authority", async () => {
    const { raw, db } = sqliteDb([]);
    const res = await resolveWith(db);
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
    const bootstrap = raw
      .prepare("SELECT domains, industry, subscription_tier FROM tenant_spine_config WHERE tenant_id = 'tenant-x'")
      .get() as { domains: string; industry: string; subscription_tier: string } | undefined;
    expect(bootstrap).toBeDefined();
    expect(JSON.parse(bootstrap!.domains)).toEqual([]);
    expect(bootstrap!.industry).toBe("unknown");
  });
});
