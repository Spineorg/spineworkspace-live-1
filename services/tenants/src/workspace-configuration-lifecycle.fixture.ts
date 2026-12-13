import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import app from "./index";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";
import type { Env } from "./context";

export function configurationLifecycleFixture() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new NodeURL("../migrations/0001_init_tenants.sql", import.meta.url), "utf8"));
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  const migration = readFileSync(new NodeURL("../migrations/0017_workspace_configuration_lifecycle.sql", import.meta.url), "utf8");
  raw.exec(migration);
  raw.exec(`INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Fixture A','fixture-a'),('tenant-b','Fixture B','fixture-b');
    INSERT INTO workspaces (id,tenant_id,name,settings) VALUES
    ('workspace-a','tenant-a','Before','{"unrelated":{"privateCredential":"fixture-never-return"}}'),
    ('workspace-a2','tenant-a','Second workspace','{}'),('workspace-b','tenant-b','Other tenant','{}');
    INSERT INTO tenant_users (id,tenant_id,email,principal_id,role,status) VALUES
    ('member-a','tenant-a','fixture@example.invalid','user-a','admin','active');`);
  const hooks: { beforeWrite?: (sql: string) => void; failAll?: boolean; failWrite?: boolean } = {};
  const statement = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...values: SQLInputValue[]) => statement(sql, values),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => hooks.failAll ? { success: false, results: [] } : { success: true, results: raw.prepare(sql).all(...args) },
    run: async () => {
      hooks.beforeWrite?.(sql);
      if (hooks.failWrite) return { success: false, meta: { changes: 0 } };
      return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } };
    },
  });
  const env = { DB: { prepare: (sql: string) => statement(sql) } as unknown as D1Database,
    ENVIRONMENT: "test", CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET } as Env;
  async function request(suffix: string, body?: unknown, options: { tenant?: string; workspace?: string; claimWorkspace?: string;
    claimPath?: string; claimBody?: string; method?: string; noAuth?: boolean; principal?: string } = {}) {
    const tenant = options.tenant ?? "tenant-a", workspace = options.workspace ?? "workspace-a";
    const path = `/v1/tenants/${tenant}/workspaces/${workspace}/configuration/lifecycle${suffix}`;
    const method = options.method ?? (body === undefined ? "GET" : "POST"), text = body === undefined ? "" : JSON.stringify(body);
    const assertion = await assertionFor(tenant, options.principal ?? "user-a", { workspaceId: options.claimWorkspace ?? workspace,
      path: options.claimPath ?? path, method, bodyDigest: await digestContextRequestBody(options.claimBody ?? text) });
    return app.request(path, { method, body: text || undefined, headers: { "content-type": "application/json", "x-tenant-id": tenant,
      ...(!options.noAuth ? { "x-iw-gateway-assertion": assertion } : {}) } }, env);
  }
  return { raw, env, migration, hooks, request, app, close: () => raw.close() };
}
