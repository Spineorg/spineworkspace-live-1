import govern from "../src/index";
import { app as hermes } from "../../hermes/src/index";
import { afterEach, expect, it, vi } from "vitest";
import {
  hubSpotCompanyCacheId,
  personalHubSpotCompanySourceKey,
  personalIntakeIdentity,
} from "@spineworkspace/capability";
import { reviewFixture } from "./review-fixture";
import { readPersonalWorkDomainTarget } from "../src/personal-work-domain";
const fixtures: Awaited<ReturnType<typeof reviewFixture>>[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.raw.close();
  vi.useRealTimers();
});
const grantId = "11111111-1111-4111-8111-111111111111",
  intentId = "22222222-2222-4222-8222-222222222222",
  activationId = "33333333-3333-4333-8333-333333333333";
const cacheId = hubSpotCompanyCacheId("tenant", personalHubSpotCompanySourceKey("42", "71021"));
async function fixture() {
  const f = await reviewFixture("sales");
  fixtures.push(f);
  f.raw
    .exec(`CREATE TABLE managed_connection_intents(id TEXT PRIMARY KEY,version INTEGER,tenant_id TEXT,workspace_id TEXT,owner_actor_id TEXT,enabled INTEGER,provider_key TEXT,configuration_version TEXT,environment TEXT);
    CREATE TABLE personal_hubspot_company_grants(id TEXT PRIMARY KEY,intent_id TEXT,intent_version INTEGER,portal_id TEXT,company_id TEXT,allow_update INTEGER,revoked_at TEXT);
    CREATE TABLE entity_spine(entity_spine_id TEXT PRIMARY KEY,tenant_id TEXT,primary_workspace_id TEXT,owner_user_id TEXT,canonical_type TEXT,lifecycle_state TEXT,deleted_at TEXT);
    CREATE TABLE spine_entities(id TEXT PRIMARY KEY,tenant_id TEXT,entity_type TEXT,status TEXT,metadata TEXT);
    CREATE TABLE personal_hubspot_activations(id TEXT PRIMARY KEY,tenant_id TEXT,workspace_id TEXT,actor_id TEXT,grant_id TEXT,intent_id TEXT,intent_version INTEGER,
      portal_id TEXT,company_id TEXT,work_id TEXT,trace_id TEXT,state TEXT,claim_id TEXT,lease_until TEXT,envelope_json TEXT,envelope_hash TEXT,intake_event_id TEXT,last_error TEXT,created_at TEXT,updated_at TEXT,
      UNIQUE(tenant_id,workspace_id,actor_id,grant_id,work_id));
    INSERT INTO entity_spine VALUES('work-same-item','tenant','workspace','actor','work','active',NULL);
    INSERT INTO spine_entities VALUES('work-same-item','tenant','work','active','{"owner_user_id":"actor","workspaceId":"workspace"}');`);
  f.raw
    .prepare(
      `INSERT INTO managed_connection_intents VALUES(?,1,'tenant','workspace','actor',1,'hubspot','hubspot-nango-personal-v1','test')`
    )
    .run(intentId);
  f.raw
    .prepare(`INSERT INTO personal_hubspot_company_grants VALUES(?,?,1,'42','71021',1,NULL)`)
    .run(grantId, intentId);
  f.raw
    .prepare(
      `UPDATE tenant_connections SET id=?,connector_id='hubspot',connection_type='hubspot',provider='hubspot',owner_actor_id='actor',granted_scopes='["crm.objects.companies.write"]'`
    )
    .run(grantId);
  const envelope = JSON.stringify({
    tenant_id: "tenant",
    source: "hubspot",
    payload: { _source_id: "71021", _hubspot_portal_id: "42" },
    metadata: {
      trace_id: "fixture-trace",
      workspace_id: "workspace",
      actor_id: "actor",
      binding_id: grantId,
      personal_intake: {
        activationId,
        workId: "work-same-item",
        grantId,
        intentId,
        intentVersion: 1,
        portalId: "42",
        companyId: "71021",
      },
    },
  });
  const identity = await personalIntakeIdentity(
    envelope,
    { tenantId: "tenant", workspaceId: "workspace" },
    "fixture-trace"
  );
  f.raw
    .prepare(
      `INSERT INTO personal_hubspot_activations VALUES(?,'tenant','workspace','actor',?,?,1,'42','71021','work-same-item','fixture-trace','queued',NULL,NULL,?,?,?,NULL,'2026-01-01','2026-01-01')`
    )
    .run(activationId, grantId, intentId, envelope, identity.hash, identity.id);
  const receipt = {
    scope: { tenantId: "tenant", workspaceId: "workspace", actorId: "actor" },
    activationId,
    grantId,
    workId: "work-same-item",
    receipt: {
      eventId: identity.id,
      eventHash: identity.hash,
      canonicalId: "canonical-company-42-71021",
      entityVersion: 2,
      projectionVersion: 2,
      committedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  let pipelineReads = 0;
  f.env.PIPELINE = {
    async fetch(request: Request) {
      pipelineReads++;
      expect(request.headers.get("x-actor-id")).toBe("actor");
      return Response.json(receipt);
    },
  };
  f.env.SPINE = {
    async fetch(request: Request) {
      const target = (await request.json()) as Record<string, unknown>;
      if (f.domainState.status !== 200)
        return Response.json({ error: "work_domain_not_found" }, { status: f.domainState.status });
      return Response.json({
        scope: receipt.scope,
        authority: {
          version: 1,
          source: "spine.work_records",
          workId: "work-same-item",
          domainId: "sales",
          revision: 1,
          writeIntentId: "intent-1",
          target: {
            capabilityId: "crm.account.update",
            canonicalId: target.entityId,
            provider: target.provider,
            providerRecordId: target.providerRecordId,
            entityVersion: 2,
            domainId: "sales",
            intakeEventId: identity.id,
            intakeEventHash: identity.hash,
            personalIntake: target.personalIntake,
          },
        },
      });
    },
  };
  const body = {
    capability_id: "crm.account.update",
    connection_id: grantId,
    preferred_provider: "hubspot",
    work_id: "work-same-item",
    entity_id: cacheId,
    input: { accountId: "71021", fields: { description: "Fixture update" } },
    expected_effects: [
      {
        targetId: "71021",
        description: "Change description",
        assertions: { description: "Fixture update" },
      },
    ],
  };
  const plan = {
    ...f.plan,
    toolCapabilityId: "hubspot.account.update@2",
    connectionId: grantId,
    entityId: cacheId,
    normalizedInput: body.input,
  };
  const prepare = () =>
    f.request("/v1/capability/prepare", body, { "x-actor-id": "actor", "x-actor-roles": "Member" });
  return {
    ...f,
    body,
    plan,
    receipt,
    prepare,
    identity,
    pipelineReads: () => pipelineReads,
    dependencies: () => ({ db: f.db, pipeline: f.env.PIPELINE, secret: "fixture-service" }),
  };
}
it("uses current exact grant, portal/cache anchor, retained envelope and independent receipt", async () => {
  const f = await fixture();
  const target = await readPersonalWorkDomainTarget(f.plan, f.dependencies());
  expect(target).toMatchObject({
    entityId: "canonical-company-42-71021",
    provider: "hubspot",
    providerRecordId: "71021",
    personalIntake: {
      activationId,
      grantId,
      portalId: "42",
      cacheEntityId: cacheId,
      eventId: f.identity.id,
      eventHash: f.identity.hash,
      entityVersion: 2,
    },
  });
});
it("prepares a domain-bound personal company plan while preserving the original cache anchor and same Work", async () => {
  const f = await fixture();
  const response = await f.prepare();
  expect(response.status).toBe(201);
  const result = (await response.json()) as {
    execution_plan: { id: string; planHash: string };
    governance_decision: { id: string };
  };
  expect(result).toMatchObject({
    execution_plan: {
      entityId: cacheId,
      workId: "work-same-item",
      domainAuthority: {
        domainId: "sales",
        target: {
          canonicalId: "canonical-company-42-71021",
          personalIntake: { grantId, portalId: "42" },
        },
      },
    },
  });
  const reviewed = await f.request(
    `/v1/approvals/${result.execution_plan.id}/decide`,
    {
      decision: "approve",
      plan_hash: result.execution_plan.planHash,
      governance_decision_id: result.governance_decision.id,
      idempotency_key: "hubspot-domain-review",
      reason: "Review",
    },
    { "x-actor-id": "actor", "x-actor-roles": "Owner" }
  );
  // Original actor must independently hold approver authority; a forged header never supplies it.
  expect(reviewed.status).toBe(403);
  expect(f.pipelineReads()).toBeGreaterThanOrEqual(2);
});
it.each([
  "UPDATE personal_hubspot_company_grants SET portal_id='43'",
  "UPDATE personal_hubspot_company_grants SET company_id='71022'",
  "UPDATE personal_hubspot_company_grants SET revoked_at='now'",
  "UPDATE personal_hubspot_company_grants SET allow_update=0",
  "UPDATE managed_connection_intents SET owner_actor_id='other'",
  "UPDATE personal_hubspot_activations SET workspace_id='foreign'",
  "UPDATE personal_hubspot_activations SET envelope_hash='forged'",
  "UPDATE personal_hubspot_activations SET grant_id='other'",
  "UPDATE entity_spine SET owner_user_id='other'",
])("rejects %s", async (sql) => {
  const f = await fixture();
  f.raw.exec(sql);
  await expect(readPersonalWorkDomainTarget(f.plan, f.dependencies())).rejects.toThrow();
});
it.each(["eventId", "eventHash", "workId", "grantId", "workspaceId", "missing"])(
  "rejects receipt %s mismatch",
  async (field) => {
    const f = await fixture();
    const bad = structuredClone(f.receipt);
    if (field === "eventId" || field === "eventHash") bad.receipt[field] = "c".repeat(64);
    if (field === "workId") bad.workId = "other";
    if (field === "grantId") bad.grantId = intentId;
    if (field === "workspaceId") bad.scope.workspaceId = "other";
    f.env.PIPELINE = {
      async fetch() {
        return Response.json(field === "missing" ? { ...bad, receipt: null } : bad);
      },
    };
    await expect(readPersonalWorkDomainTarget(f.plan, f.dependencies())).rejects.toThrow();
  }
);
it("rechecks revocation after awaited receipt and refuses legacy Work without canonical relation", async () => {
  const f = await fixture();
  f.env.PIPELINE = {
    async fetch() {
      f.raw.exec("UPDATE personal_hubspot_company_grants SET allow_update=0");
      return Response.json(f.receipt);
    },
  };
  await expect(readPersonalWorkDomainTarget(f.plan, f.dependencies())).rejects.toThrow();
  const g = await fixture();
  g.domainState.status = 404;
  expect((await g.prepare()).status).toBe(409);
  expect(g.raw.prepare("SELECT * FROM execution_plans").all()).toHaveLength(1);
});
it("bounds a hanging receipt owner without relying on its abort implementation", async () => {
  const f = await fixture();
  vi.useFakeTimers();
  let started!: () => void;
  const called = new Promise<void>((resolve) => {
    started = resolve;
  });
  f.env.PIPELINE = {
    fetch: () => {
      started();
      return new Promise<Response>(() => undefined);
    },
  };
  const promise = readPersonalWorkDomainTarget(f.plan, f.dependencies());
  const checked = expect(promise).rejects.toThrow("timeout");
  await called;
  await vi.advanceTimersByTimeAsync(8100);
  await checked;
});

it.each([false, true])(
  "runs actual Govern and Hermes with domain-bound personal proof; portal drift=%s",
  async (drift) => {
    const f = await fixture();
    f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='actor'");
    const response = await f.prepare();
    expect(response.status).toBe(201);
    const prepared = (await response.json()) as {
      execution_plan: import("@spineworkspace/capability").ExecutionPlan;
      governance_decision: { id: string };
    };
    const plan = prepared.execution_plan;
    const approval = await f.request(
      `/v1/approvals/${plan.id}/decide`,
      {
        decision: "approve",
        plan_hash: plan.planHash,
        governance_decision_id: prepared.governance_decision.id,
        idempotency_key: "personal-exact-review",
        reason: "Review",
      },
      { "x-actor-id": "actor", "x-actor-roles": "Admin" }
    );
    expect(approval.status).toBe(201);
    const token = (await approval.json()) as { approval_token: string };
    if (drift) f.raw.exec("UPDATE personal_hubspot_company_grants SET portal_id='43'");
    const calls: string[] = [];
    const executed = await hermes.request(
      "/execute",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-service-secret": "fixture-service" },
        body: JSON.stringify({
          execution_plan_id: plan.id,
          governance_decision_id: prepared.governance_decision.id,
          tenant_id: plan.tenantId,
          workspace_id: plan.workspaceId,
          actor_id: plan.actorId,
          capability_id: plan.capabilityId,
          tool_capability_id: plan.toolCapabilityId,
          connection_id: plan.connectionId,
          idempotency_key: plan.idempotencyKey,
          normalized_input: plan.normalizedInput,
          approval_token: token.approval_token,
        }),
      },
      {
        GOVERN: { fetch: (request: Request) => govern.fetch(request, f.env) },
        SERVICE_SECRET: "fixture-service",
        APPROVAL_SIGNING_SECRET: "fixture-approval",
        CONNECTOR: {
          async fetch(request: Request) {
            calls.push(new URL(request.url).pathname);
            return request.url.endsWith("/dispatch")
              ? Response.json({ acknowledged: true, provider_reference: "71021" })
              : Response.json({
                  observed_effects: [
                    {
                      kind: "crm_account",
                      operation: "update",
                      targetType: "hubspot_company",
                      targetId: "71021",
                      source: "provider_read_back",
                      observedAt: new Date().toISOString(),
                      attributes: { description: "Fixture update" },
                    },
                  ],
                });
          },
        },
      } as never,
      { waitUntil() {}, passThroughOnException() {}, props: {} }
    );
    if (drift) {
      expect(executed.status).toBe(403);
      expect(calls).toEqual([]);
      return;
    }
    expect(executed.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(
      await (
        await f.request(`/v1/approvals/${plan.id}/outcome`, undefined, {
          "x-actor-id": "actor",
          "x-actor-roles": "Admin",
        })
      ).json()
    ).toMatchObject({
      complete: true,
      work_id: "work-same-item",
      execution: { receipt: { verified: true } },
    });
  }
);

it("rechecks the exact current write grant after the canonical Work owner awaits", async () => {
  const f = await fixture();
  f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='actor'");
  const result = (await (await f.prepare()).json()) as {
    execution_plan: { id: string; planHash: string };
    governance_decision: { id: string };
  };
  const original = f.env.SPINE!;
  f.env.SPINE = {
    async fetch(request: Request) {
      const response = await original.fetch(request);
      f.raw.exec("UPDATE personal_hubspot_company_grants SET allow_update=0");
      return response;
    },
  };
  const denied = await f.request(
    `/v1/approvals/${result.execution_plan.id}/decide`,
    {
      decision: "approve",
      plan_hash: result.execution_plan.planHash,
      governance_decision_id: result.governance_decision.id,
      idempotency_key: "revoked-after-canonical",
      reason: "Review",
    },
    { "x-actor-id": "actor", "x-actor-roles": "Admin" }
  );
  expect(denied.status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
