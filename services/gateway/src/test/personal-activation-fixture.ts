import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
export const personalFixtureScope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "owner",
  productSessionVerified: true,
};
export const personalFixtureGrant = "11111111-1111-4111-8111-111111111111";
export const personalFixtureIntent = "22222222-2222-4222-8222-222222222222";
export function personalActivationFixture() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(
    readFileSync(
      new NodeURL(
        "../../../../sql-migrations/d1/040_personal_hubspot_activations.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);CREATE TABLE managed_connection_intents(id TEXT PRIMARY KEY,version INTEGER,tenant_id TEXT,workspace_id TEXT,owner_actor_id TEXT,enabled INTEGER,provider_key TEXT,configuration_version TEXT,environment TEXT);
    CREATE TABLE personal_hubspot_company_grants(id TEXT PRIMARY KEY,intent_id TEXT,intent_version INTEGER,portal_id TEXT,company_id TEXT,allow_update INTEGER,revoked_at TEXT);
    CREATE TABLE tenant_connections(id TEXT PRIMARY KEY,tenant_id TEXT,workspace_id TEXT,owner_actor_id TEXT,provider TEXT,connection_type TEXT,authorization_status TEXT,status TEXT);
    CREATE TABLE entity_spine(entity_spine_id TEXT PRIMARY KEY,tenant_id TEXT,primary_workspace_id TEXT,owner_user_id TEXT,canonical_type TEXT,lifecycle_state TEXT,deleted_at TEXT);
    CREATE TABLE spine_entities(id TEXT PRIMARY KEY,tenant_id TEXT,entity_type TEXT,status TEXT,metadata TEXT);
    INSERT INTO tenants VALUES('tenant-a','active');INSERT INTO tenant_users VALUES('member-a','tenant-a','actor-a','owner','active');INSERT INTO workspaces VALUES('workspace-a','tenant-a');
    INSERT INTO entity_spine VALUES('work-a','tenant-a','workspace-a','actor-a','work','active',NULL);
    INSERT INTO spine_entities VALUES('work-a','tenant-a','work','active','{"owner_user_id":"actor-a","workspaceId":"workspace-a"}');`);
  raw
    .prepare(
      "INSERT INTO managed_connection_intents VALUES(?,1,'tenant-a','workspace-a','actor-a',1,'hubspot','hubspot-nango-personal-v1','development')"
    )
    .run(personalFixtureIntent);
  raw
    .prepare("INSERT INTO personal_hubspot_company_grants VALUES(?,?,1,'42','71021',0,NULL)")
    .run(personalFixtureGrant, personalFixtureIntent);
  raw
    .prepare(
      "INSERT INTO tenant_connections VALUES(?,'tenant-a','workspace-a','actor-a','hubspot','hubspot','active','healthy')"
    )
    .run(personalFixtureGrant);
  const db = {
    prepare(query: string) {
      let values: SQLInputValue[] = [];
      const compiled = () => {
        const statement = raw.prepare(query);
        statement.setAllowBareNamedParameters(true);
        return statement;
      };
      const args = () =>
        query.includes("?1")
          ? [Object.fromEntries(values.map((value, index) => [String(index + 1), value]))]
          : values;
      const statement = {
        bind(...next: SQLInputValue[]) {
          values = next;
          return statement;
        },
        async first() {
          return compiled().get(...(args() as SQLInputValue[])) ?? null;
        },
        async all() {
          return { success: true, results: compiled().all(...(args() as SQLInputValue[])) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(compiled().run(...(args() as SQLInputValue[])).changes) },
          };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  return { raw, db };
}
