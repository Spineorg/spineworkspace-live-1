// Local SQLite fixture only. Shared by browser proof; never mounted in service runtime.
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { handleDomainRoles } from "./domain-roles";
export function domainRolesFixture(migrations: NodeURL) {
  const raw = new DatabaseSync(":memory:");
  for (const name of ["0001_init_tenants", "0013_membership_audit"])
    raw.exec(readFileSync(new NodeURL(`${name}.sql`, migrations), "utf8"));
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,route TEXT,department TEXT,expires_at TEXT);
    INSERT INTO tenants(id,name,slug) VALUES('domain-org','Domain fixture','domain-fixture');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('domain-workspace','domain-org','Fixture workspace');
    INSERT INTO tenant_users(id,tenant_id,principal_id,name,email,role,metadata) VALUES
      ('member-admin','domain-org','domain-admin','Fixture Administrator','admin@example.test','owner','{"work_profile":{"role":"sales-rep"}}'),
      ('mem:domain-org:domain-member','domain-org','domain-member','Fixture Member','member@example.test','member','{"work_profile":{"role":"sales-rep"},"allowed_domains":["sales","personal"]}');
    INSERT INTO active_work_context VALUES('domain-org','domain-member','/workspace/work/sales/dashboard','sales','2099-01-01T00:00:00Z');`);
  const db = {
    prepare(sql: string) {
      const statement = (args: SQLInputValue[]) => ({
        bind: (...values: SQLInputValue[]) => statement(values),
        async first() {
          return raw.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { success: true, results: raw.prepare(sql).all(...args) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(raw.prepare(sql).run(...args).changes) },
          };
        },
      });
      return statement([]);
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      raw.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        if (raw.isTransaction) raw.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const secret = "local-domain-role-owner-assertion";
  return {
    raw,
    db,
    secret,
    fetch: (request: Request) =>
      handleDomainRoles(request, { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: secret }),
  };
}
