import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PERSONAL_HUBSPOT_UPDATE_TOOL, type D1Like } from "@spineworkspace/capability";
import app, { type Env } from "./index";

const TENANT = "fixture-tenant";
const WORKSPACE = "fixture-workspace";
const GRANT = "11111111-1111-4111-8111-111111111111";
const WORK = "fixture-private-work";
const ISSUED = "2020-01-01T00:00:00Z";
const EXPIRY = "2099-01-01T00:00:00Z";
const SECRET = "fixture-service-secret";
const PATH = "/v1/approvals/workspace-queue";

let raw: DatabaseSync;
let env: Env;

beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/013_capability_fabric_authority.sql", import.meta.url), "utf8"));
  raw.exec(readFileSync(new NodeURL("../migrations/001_human_decisions.sql", import.meta.url), "utf8"));
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);
    INSERT INTO tenants VALUES ('fixture-tenant','active');
    CREATE TABLE tenant_users(id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT, role TEXT);
    CREATE TABLE workspaces(id TEXT, tenant_id TEXT, created_at TEXT);
    INSERT INTO tenant_users VALUES ('member','fixture-reviewer','fixture-tenant','active','admin');
    INSERT INTO workspaces VALUES ('fixture-workspace','fixture-tenant','2026-01-01');`);
  const db: D1Like = {
    prepare(sql) {
      let values: SQLInputValue[] = [];
      const statement = {
        bind(...args: unknown[]) { values = args as SQLInputValue[]; return statement; },
        async first<T>() { return (raw.prepare(sql).get(...values) ?? null) as T | null; },
        async all<T>() { return { results: raw.prepare(sql).all(...values) as T[] }; },
        async run() { throw new Error("Queue fixture only allows reads"); },
      };
      return statement;
    },
  };
  env = { DB: db, CONNECTIONS_DB: db, SERVICE_SECRET: SECRET, APPROVAL_SIGNING_SECRET: "fixture-signing-secret" };
});

afterEach(() => raw.close());

function seed(id: string, options: {
  tenant?: string; workspace?: string; actor?: string; expiresAt?: string | null; decision?: string;
  decisionHash?: string; decisionActor?: string; personal?: boolean;
} = {}) {
  const { tenant = TENANT, workspace = WORKSPACE, actor = "fixture-owner", expiresAt = EXPIRY,
    decision = "approval_required", decisionHash = "hash", decisionActor = actor, personal = false } = options;
  const tool = personal ? PERSONAL_HUBSPOT_UPDATE_TOOL : "jira.ticket.create";
  raw.prepare(`INSERT INTO execution_plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'medium', 'reversible', 'hash', ?, ?)`)
    .run(id, tenant, workspace, actor, "ticket.create", tool, personal ? GRANT : "fixture-connection",
      `idem-${id}`, `correlation-${id}`, JSON.stringify({ id, actorId: actor, tenantId: tenant, workspaceId: workspace,
        toolCapabilityId: tool, workId: WORK, normalizedInput: { company: "secret-company", description: "secret-description" } }), ISSUED);
  raw.prepare(`INSERT INTO governance_decisions VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'policy', ?, ?, ?)`)
    .run(`decision-${id}`, tenant, workspace, decisionActor, id, decisionHash, decision,
      JSON.stringify({ id: `decision-${id}`, executionPlanId: id, planHash: decisionHash }), ISSUED, expiresAt);
}

function request(path = PATH, headers: Record<string, string> = {}, body?: object) {
  return app.request(path, {
    method: body ? "POST" : "GET",
    headers: { "x-service-secret": SECRET, "x-actor-id": "fixture-reviewer", "x-actor-type": "human",
      "x-actor-roles": "Admin", "x-tenant-id": TENANT, "x-workspace-id": WORKSPACE, "content-type": "application/json", ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, env);
}

it("returns only unexpired decisions paired to an exact plan in the actor's workspace without a claim or receipt", async () => {
  seed("xpl_visible");
  seed("xpl_other_tenant", { tenant: "another-tenant" });
  seed("xpl_other_workspace", { workspace: "another-workspace" });
  seed("xpl_expired", { expiresAt: ISSUED });
  seed("xpl_no_expiry", { expiresAt: null });
  seed("xpl_malformed_expiry", { expiresAt: "bad-expiry" });
  seed("xpl_allowed", { decision: "allowed" });
  seed("xpl_bad_hash", { decisionHash: "bad-hash" });
  seed("xpl_bad_actor", { decisionActor: "wrong-actor" });
  seed("xpl_claimed");
  raw.prepare("INSERT INTO execution_idempotency VALUES (?, 'idem-xpl_claimed', 'exec-claimed', ?)").run(TENANT, ISSUED);
  seed("xpl_reconciled");
  raw.prepare("INSERT INTO execution_reconciliations VALUES ('receipt', ?, ?, 'exec-reconciled', 'xpl_reconciled', 'reconciled', '{}', ?)").run(TENANT, WORKSPACE, ISSUED);
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    scope: { tenantId: TENANT, workspaceId: WORKSPACE },
    approvals: [{ kind: "workspace", planId: "xpl_visible", capabilityId: "ticket.create", risk: "medium", issuedAt: ISSUED, expiresAt: EXPIRY }],
    truncated: false,
  });
});

it("redacts another actor's HubSpot plan and returns the safe readback reference only to its grant owner", async () => {
  seed("xpl_private", { personal: true });
  const response = await request();
  expect(await response.json()).toEqual({
    scope: { tenantId: TENANT, workspaceId: WORKSPACE },
    approvals: [{ kind: "personal_hubspot", issuedAt: ISSUED, expiresAt: EXPIRY }], truncated: false,
  });
  const owner = await request(PATH, { "x-actor-id": "fixture-owner", "x-actor-roles": "Owner" });
  expect(await owner.json()).toMatchObject({
    approvals: [{ kind: "personal_hubspot", work: { grantId: GRANT, planId: "xpl_private", workId: WORK } }],
  });
  const legacy = await request("/v1/approvals");
  expect(await legacy.json()).toEqual({ approvals: [] });
});

it("requires trusted human admin or owner and surfaces a storage failure", async () => {
  expect((await request(PATH, { "x-service-secret": "forged" })).status).toBe(403);
  expect((await request(PATH, { "x-actor-type": "service" })).status).toBe(403);
  expect((await request(PATH, { "x-actor-roles": "Member" })).status).toBe(403);
  expect((await request(PATH, {}, {})).status).toBe(404);
  raw.exec("DROP TABLE execution_reconciliations");
  expect((await request()).status).toBe(503);
});

it("does not let generic approval issuers authorize another actor's personal grant", async () => {
  seed("xpl_private", { personal: true });
  const response = await request("/v1/approvals", {}, {
    execution_plan_id: "xpl_private", governance_decision_id: "decision-xpl_private",
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "personal_grant_owner_required" });
  const generic = await request("/v1/approvals/xpl_private/decide", {}, { decision: "approve" });
  expect(generic.status).toBe(400);
  expect(await generic.json()).toEqual({ error: "invalid_decision_request" });
});

it.each(["reject", "deny"])("refuses an ambiguous legacy %s payload without exact-plan review identifiers", async (decision) => {
  seed("xpl_pending");
  const before = raw.prepare("SELECT * FROM governance_decisions").all();
  const queueBefore = await (await request()).json();

  for (const approvalId of ["xpl_pending", "decision-xpl_pending", "xpl_missing"]) {
    const response = await request(`/v1/approvals/${approvalId}/decide`, {}, { decision });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_decision_request" });
  }

  expect(raw.prepare("SELECT * FROM governance_decisions").all()).toEqual(before);
  expect(await (await request()).json()).toEqual(queueBefore);
  expect(raw.prepare("SELECT * FROM approval_token_uses").all()).toEqual([]);
  expect(raw.prepare("SELECT * FROM execution_idempotency").all()).toEqual([]);
  expect(raw.prepare("SELECT * FROM execution_reconciliations").all()).toEqual([]);
});

it("preserves trusted actor checks before parsing the decision request", async () => {
  const path = "/v1/approvals/xpl_missing/decide";
  expect((await request(path, { "x-service-secret": "forged" }, { decision: "reject" })).status).toBe(403);
  expect((await request(path, { "x-actor-id": "" }, { decision: "reject" })).status).toBe(401);
  env.DB = undefined;
  expect((await request(path, {}, { decision: "reject" })).status).toBe(503);
});
