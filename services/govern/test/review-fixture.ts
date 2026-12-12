import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL } from "node:url";
import { type D1Like, type ExecutionPlan, type GovernanceDecision } from "@spineworkspace/capability";
import app, { type Env } from "../src/index";

export async function reviewFixture(domain?: string) {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new URL("../../../sql-migrations/d1/013_capability_fabric_authority.sql", import.meta.url), "utf8"));
  raw.exec(readFileSync(new URL("../migrations/001_human_decisions.sql", import.meta.url), "utf8"));
  raw.exec(readFileSync(new URL("../migrations/003_execution_refusals.sql", import.meta.url), "utf8"));
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY, status TEXT);
    INSERT INTO tenants VALUES ('tenant','active');
    CREATE TABLE tenant_users(id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT, role TEXT);
    CREATE TABLE workspaces(id TEXT, tenant_id TEXT, created_at TEXT);
    CREATE TABLE tenant_integrations(tenant_id TEXT,provider_config_key TEXT,nango_connection_id TEXT,status TEXT,metadata TEXT,updated_at TEXT);
    ALTER TABLE tenant_connections ADD COLUMN authorization_status TEXT DEFAULT 'active';
    INSERT INTO tenant_users VALUES ('membership-a','actor','tenant','active','member'),('membership-b','reviewer','tenant','active','admin');
    INSERT INTO workspaces VALUES ('workspace','tenant','2026-01-01');
    INSERT INTO tenant_connections(id,tenant_id,workspace_id,connector_id,connection_type,provider,granted_scopes,status,created_at,updated_at)
      VALUES('connection','tenant','workspace','google','google_workspace','gmail','["https://www.googleapis.com/auth/gmail.send"]','healthy','2026-01-01','2026-01-01');`);
  raw.exec("ALTER TABLE tenant_users ADD COLUMN metadata TEXT");
  const hooks: { beforeRun?: (sql: string) => Promise<void>; beforeFirst?: (sql: string) => Promise<void> } = {};
  const db: D1Like = { prepare(sql) {
    let values: SQLInputValue[] = [];
    const statement = {
      bind(...args: unknown[]) { values = args as SQLInputValue[]; return statement; },
      async first<T>() { await hooks.beforeFirst?.(sql); return (raw.prepare(sql).get(...values) ?? null) as T | null; },
      async all<T>() { return { results: raw.prepare(sql).all(...values) as T[] }; },
      async run() { await hooks.beforeRun?.(sql); const result = raw.prepare(sql).run(...values);
        return { success: true, meta: { changes: Number(result.changes) } }; },
    }; return statement;
  } };
  const env: Env = { DB: db, CONNECTIONS_DB: db, SERVICE_SECRET: "fixture-service", APPROVAL_SIGNING_SECRET: "fixture-approval", ENVIRONMENT: "test" };
  const domainState = { domainId: domain ?? "sales", revision: 1, writeIntentId: "work-intent-1", status: 200 };
  if (domain) {
    raw.exec(`UPDATE tenant_connections SET connector_id='salesforce',connection_type='salesforce',provider='salesforce',granted_scopes='["api","refresh_token"]'`);
    const policy = { domain_roles: { version: 1, grants: { [domain]: { role: "contributor", decisionId: "domain-grant", changedAt: "2026-01-01T00:00:00Z", changedBy: "owner" } } } };
    raw.prepare("UPDATE tenant_users SET metadata=?").run(JSON.stringify(policy));
    env.SPINE = { async fetch(request: Request) {
      if (request.headers.get("x-tenant-id") !== "tenant" || request.headers.get("x-workspace-id") !== "workspace" ||
        request.headers.get("x-service-secret") !== "fixture-service") return Response.json({ error: "forbidden" }, { status: 403 });
      if (domainState.status !== 200) return Response.json({ error: "work_domain_unavailable" }, { status: domainState.status });
      return Response.json({ scope: { tenantId: "tenant", workspaceId: "workspace" }, authority: {
        version: 1, source: "spine.work_records", workId: "work-same-item", domainId: domainState.domainId,
        revision: domainState.revision, writeIntentId: domainState.writeIntentId,
        target: { capabilityId: "crm.account.update", canonicalId: "account-canonical", entityVersion: 1,
          domainId: domainState.domainId, provider: "salesforce", providerRecordId: "sf-123",
          intakeEventId: "a".repeat(64), intakeEventHash: "b".repeat(64) },
      } });
    } };
  }
  const headers = { "content-type": "application/json", "x-service-secret": "fixture-service", "x-tenant-id": "tenant",
    "x-workspace-id": "workspace", "x-actor-id": "reviewer", "x-actor-type": "human", "x-actor-roles": "Admin", "x-actor-permissions": "capability.execute" };
  function request(path: string, body?: unknown, extra: Record<string, string> = {}) {
    return app.request(path, { method: body === undefined ? "GET" : "POST", headers: { ...headers, ...extra },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }, env);
  }
  const prepared = await request("/v1/capability/prepare", { capability_id: domain ? "crm.account.update" : "email.send",
    input: domain ? { accountId: "sf-123", fields: {name:"Fixture"} } : { to: ["fixture@example.test"], subject: "Fixture", body: "Private business body" },
    ...(domain ? {entity_id:"account-canonical"} : {}),
    work_id: "work-same-item", expected_effects: [{ description: domain ? "Update fixture" : "Send fixture",
      ...(domain ? {targetId:"sf-123",assertions:{name:"Fixture"}} : {assertions:{status:"SENT"}}) }] },
    { "x-actor-id": "actor", "x-actor-roles": "Member" });
  if (prepared.status !== 201) throw new Error(`fixture_prepare_${prepared.status}: ${await prepared.text()}`);
  const { execution_plan: plan, governance_decision: decision } = await prepared.json() as {
    execution_plan: ExecutionPlan; governance_decision: GovernanceDecision;
  };
  const decideBody = (action: "approve" | "reject" = "approve", key = `request-${action}`) => ({
    decision: action, plan_hash: plan.planHash, governance_decision_id: decision.id, idempotency_key: key, reason: "Reviewed fixture",
  });
  const decide = (action: "approve" | "reject" = "approve", key?: string) => request(`/v1/approvals/${plan.id}/decide`, decideBody(action, key));
  const outcome = () => request(`/v1/approvals/${plan.id}/outcome`);
  const claim = (id = "execution-fixture") => request("/v1/authority/idempotency/claim", {
    tenant_id: "tenant", idempotency_key: plan.idempotencyKey, execution_id: id,
  });
  return { raw, db, env, domainState, request, plan, decision, decideBody, decide, outcome, claim, hooks };
}
