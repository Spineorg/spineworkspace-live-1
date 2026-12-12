import { beforeEach, describe, expect, it } from "vitest";

import app, { type Env } from "../src/index";
import { FakeD1 } from "./fake-d1";
import { reviewFixture } from "./review-fixture";

const TENANT = "ten_acme";
const WORKSPACE = "wsp_revenue";
const SERVICE_SECRET = "svc-secret";
const APPROVAL_SIGNING_SECRET = "approval-secret";

let db: FakeD1;
let env: Env;

const memberHeaders = {
  "content-type": "application/json",
  "x-tenant-id": TENANT,
  "x-workspace-id": WORKSPACE,
  "x-actor-id": "act_rep",
  "x-actor-type": "human",
  "x-actor-roles": "Member",
  "x-actor-permissions": "capability.execute",
  "x-service-secret": SERVICE_SECRET,
};

const approverHeaders = {
  ...memberHeaders,
  "x-actor-id": "act_manager",
  "x-actor-roles": "Manager",
};

const prepareBody = {
  capability_id: "email.send",
  input: { to: ["dana@customer.example"], subject: "Renewal", body: "Following up." },
  expected_effects: [
    {
      kind: "email_message",
      operation: "send",
      targetType: "gmail_message",
      description: "Send the follow-up email.",
      assertions: { status: "SENT" },
    },
  ],
  evidence: [{ id: "evi_1", kind: "twin_reasoning", capturedAt: "2026-08-19T11:59:00.000Z" }],
  work_id: "wrk_deal_4711",
  entity_id: "ent_account_88",
};

function seedGmailConnection(status = "healthy"): void {
  db.tables.tenant_connections.push({
    id: "con_gmail_acme",
    tenant_id: TENANT,
    workspace_id: WORKSPACE,
    connector_id: "cnr_google_workspace",
    connection_type: "google_workspace",
    provider: "gmail",
    granted_scopes: JSON.stringify([
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.readonly",
    ]),
    status,
    owner_actor_id: "act_admin",
    last_checked_at: "2026-08-19T11:00:00.000Z",
  });
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object");
  return value as Record<string, unknown>;
}

async function prepare(headers = memberHeaders) {
  const res = await app.request(
    "/v1/capability/prepare",
    { method: "POST", headers, body: JSON.stringify(prepareBody) },
    env
  );
  return { res, body: jsonObject(await res.json()) };
}

beforeEach(() => {
  db = new FakeD1();
  db.tables.tenants.push({id:TENANT,status:"active"});
  db.tables.workspaces.push({id:WORKSPACE,tenant_id:TENANT});
  db.tables.tenant_users.push(
    {id:"membership-rep",principal_id:"act_rep",tenant_id:TENANT,status:"active",role:"member",metadata:null},
    {id:"membership-manager",principal_id:"act_manager",tenant_id:TENANT,status:"active",role:"manager",metadata:null},
  );
  env = {
    DB: db,
    CONNECTIONS_DB: db,
    ENVIRONMENT: "test",
    SERVICE_SECRET,
    APPROVAL_SIGNING_SECRET,
  };
});

describe("govern service", () => {
  it("reports degraded, not healthy, when governance storage is unavailable", async () => {
    const res = await app.request(
      "/health",
      {},
      {
        ENVIRONMENT: "test",
        CONNECTIONS_DB: new FakeD1(),
        SERVICE_SECRET,
        APPROVAL_SIGNING_SECRET,
      } satisfies Env
    );
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.service).toBe("govern");
    expect(body.status).toBe("degraded");
    expect(body.reason).toBe("governance_storage_unavailable");
  });

  it("reports healthy when governance storage is bound", async () => {
    const res = await app.request("/health", {}, env);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("healthy");
  });

  it("refuses to prepare without a resolved actor", async () => {
    const res = await app.request(
      "/v1/capability/prepare",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-service-secret": SERVICE_SECRET },
        body: "{}",
      },
      env
    );
    expect(res.status).toBe(401);
  });

  it("rejects forged actor headers without the service secret", async () => {
    const { "x-service-secret": _omit, ...forgedHeaders } = memberHeaders;

    const res = await app.request(
      "/v1/capability/prepare",
      { method: "POST", headers: forgedHeaders, body: JSON.stringify(prepareBody) },
      env
    );
    expect(res.status).toBe(403);

    const list = await app.request("/v1/capabilities", { headers: forgedHeaders }, env);
    expect(list.status).toBe(403);
  });

  it("prepares an immutable plan and a governance decision", async () => {
    seedGmailConnection();
    const { res, body } = await prepare();

    expect(res.status).toBe(201);
    expect(jsonObject(body.execution_plan).planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(jsonObject(body.governance_decision).decision).toBe("approval_required");
    expect(jsonObject(body.governance_decision).executionPlanId).toBe(jsonObject(body.execution_plan).id);
    expect(jsonObject(body.provenance).tool_capability).toBe("gmail.email.send@2");
    expect(db.tables.execution_plans).toHaveLength(1);
    expect(db.tables.governance_decisions).toHaveLength(1);
  });

  it("refuses to prepare when the tenant owns no usable connection", async () => {
    const { res, body } = await prepare();

    expect(res.status).toBe(409);
    expect(body.success).toBe(false);
    expect(jsonObject(body.result).state).toBe("failed");
    expect(jsonObject(jsonObject(body.result).error).code).toBe("no_connection");
  });

  it("refuses to prepare when the connection is not healthy", async () => {
    seedGmailConnection("expired");
    const { res, body } = await prepare();

    expect(res.status).toBe(409);
    expect(jsonObject(jsonObject(body.result).error).code).toBe("connection_unhealthy");
  });

  it("issues an approval token only to a current approver role", async () => {
    const f = await reviewFixture();
    try {
      const body = { governance_decision_id: f.decision.id, execution_plan_id: f.plan.id };
      expect((await f.request("/v1/approvals", body, { "x-actor-id": "actor", "x-actor-roles": "Admin" })).status).toBe(403);
      const granted = await f.request("/v1/approvals", body);
      expect(granted.status).toBe(201);
      expect(await granted.json()).toMatchObject({ approved_by: "reviewer", approval_token: expect.stringContaining(".") });
      expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(1);
    } finally { f.raw.close(); }
  });

  it("refuses to sign approvals when no signing secret is configured", async () => {
    seedGmailConnection();
    const prepared = await prepare();

    const res = await app.request(
      "/v1/approvals",
      {
        method: "POST",
        headers: approverHeaders,
        body: JSON.stringify({
          governance_decision_id: jsonObject(prepared.body.governance_decision).id,
          execution_plan_id: jsonObject(prepared.body.execution_plan).id,
        }),
      },
      { DB: db, CONNECTIONS_DB: db, SERVICE_SECRET, APPROVAL_SIGNING_SECRET: "" } satisfies Env
    );
    expect(res.status).toBe(503);
  });

  it("keeps authority records off the public surface", async () => {
    seedGmailConnection();
    const prepared = await prepare();
    const planId = jsonObject(prepared.body.execution_plan).id;

    const forbidden = await app.request(
      `/v1/authority/plans/${planId}`,
      { headers: { "x-tenant-id": TENANT } },
      env
    );
    expect(forbidden.status).toBe(403);

    const allowed = await app.request(
      `/v1/authority/plans/${planId}`,
      { headers: { "x-tenant-id": TENANT, "x-service-secret": SERVICE_SECRET } },
      env
    );
    expect(allowed.status).toBe(200);
  });

  it("does not leak another tenant's authority record", async () => {
    seedGmailConnection();
    const prepared = await prepare();

    const res = await app.request(
      `/v1/authority/plans/${jsonObject(prepared.body.execution_plan).id}`,
      { headers: { "x-tenant-id": "ten_globex", "x-service-secret": SERVICE_SECRET } },
      env
    );
    expect(res.status).toBe(404);
  });

  it("consumes an approval token exactly once", async () => {
    const consume = () =>
      app.request(
        "/v1/authority/approvals/consume",
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-service-secret": SERVICE_SECRET },
          body: JSON.stringify({ jti: "apt_1", expires_at_ms: Date.now() + 60_000 }),
        },
        env
      );

    expect((await consume()).status).toBe(200);
    expect((await consume()).status).toBe(409);
  });

  it("marks /v1/check as advisory, never as an authorization", async () => {
    const res = await app.request(
      "/v1/check",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": TENANT,
          "x-service-secret": SERVICE_SECRET,
        },
        body: JSON.stringify({ action_type: "create_task", priority: "medium" }),
      },
      env
    );
    const body = jsonObject(await res.json());

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(jsonObject(body.data).allowed).toBe(true);
    expect(jsonObject(body.data).authoritative).toBe(false);
    expect(jsonObject(body.data).requires_execution_plan).toBe(true);
  });

  it("refuses root-prohibited actions at pre-flight", async () => {
    const res = await app.request(
      "/v1/check",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": TENANT,
          "x-service-secret": SERVICE_SECRET,
        },
        body: JSON.stringify({ action_type: "delete_tenant" }),
      },
      env
    );
    expect(res.status).toBe(403);
  });

  it("describes the contextual capability surface with policy state", async () => {
    seedGmailConnection();
    const res = await app.request("/v1/capabilities", { headers: memberHeaders }, env);
    const body = (await res.json()) as { capabilities: Record<string, unknown>[] };

    const send = body.capabilities.find((item) => item.capabilityId === "email.send");
    expect(send?.policyState).toBe("approval_required");
    expect(send?.providerBacking).toBe("gmail");

    const refund = body.capabilities.find((item) => item.capabilityId === "finance.refund.issue");
    expect(refund?.policyState).toBe("unavailable");
  });
});

it.each(["membership revoked","tenant disabled","foreign workspace","foreign principal","invalid metadata","explicit domain policy"])(
  "does not prepare through a fixture authority mismatch: %s",async change=>{
    seedGmailConnection();
    if(change==="membership revoked")db.tables.tenant_users[0].status="revoked";
    if(change==="tenant disabled")db.tables.tenants[0].status="disabled";
    if(change==="foreign workspace")db.tables.workspaces[0].tenant_id="foreign";
    if(change==="foreign principal")db.tables.tenant_users[0].principal_id="other";
    if(change==="invalid metadata")db.tables.tenant_users[0].metadata="{broken";
    if(change==="explicit domain policy")db.tables.tenant_users[0].metadata=JSON.stringify({domain_roles:{version:1,grants:{}}});
    const response=await prepare();expect(response.res.status).toBe(change==="explicit domain policy"?409:403);
    expect(db.tables.execution_plans).toHaveLength(0);expect(db.tables.governance_decisions).toHaveLength(0);
  }
);
