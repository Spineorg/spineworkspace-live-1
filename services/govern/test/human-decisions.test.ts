import { afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { buildAuthorizedCommand, contentHash, PERSONAL_HUBSPOT_UPDATE_TOOL, type ReconciliationResult } from "@spineworkspace/capability";
import { app as hermes } from "../../hermes/src/index";
import govern from "../src/index";
import { reviewFixture } from "./review-fixture";

const fixtures: Awaited<ReturnType<typeof reviewFixture>>[] = [];
async function fixture(domain?: string) { const value = await reviewFixture(domain); fixtures.push(value); return value; }
afterEach(() => { for (const f of fixtures.splice(0)) f.raw.close(); });

it("allows the current original actor to read their own outcome without acquiring approval authority", async () => {
  const f = await fixture(); await f.decide();
  const ownerHeaders = { "x-actor-id": "actor", "x-actor-roles": "Member" };
  const read = await f.request(`/v1/approvals/${f.plan.id}/outcome`, undefined, ownerHeaders);
  expect(read.status).toBe(200);
  expect(await read.text()).not.toContain("approval_token");
  expect((await f.request(`/v1/approvals/${f.plan.id}/decide`, f.decideBody(), ownerHeaders)).status).toBe(403);
  f.raw.exec("INSERT INTO tenant_users(id,principal_id,tenant_id,status,role) VALUES ('membership-c','other','tenant','active','member')");
  expect((await f.request(`/v1/approvals/${f.plan.id}/outcome`, undefined, { "x-actor-id": "other" })).status).toBe(403);
  f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
  expect((await f.request(`/v1/approvals/${f.plan.id}/outcome`, undefined, ownerHeaders)).status).toBe(403);
});

it("records exact-plan approval once and independently reads the decision without a token or raw input", async () => {
  const f = await fixture();
  const first = await f.decide(); const body = await first.json() as { decision: unknown };
  expect(first.status).toBe(201);
  expect(body).toMatchObject({ success: true, execution_plan_id: f.plan.id, plan_hash: f.plan.planHash,
    decision: { decision: "approve", decided_by: "reviewer" }, work_id: "work-same-item", complete: false });
  expect((await f.decide()).status).toBe(201);
  expect((await f.decide("approve", "fresh-key-after-reload")).status).toBe(201);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(1);
  const read = await f.outcome(); const text = await read.text();
  expect(read.headers.get("cache-control")).toBe("private, no-store");
  expect(JSON.parse(text)).toMatchObject({ decision: body.decision, history: [body.decision], execution: null });
  expect(text).not.toMatch(/approval_token|Private business body|fixture@example.test|connection/);
  const conflict = await f.request(`/v1/approvals/${f.plan.id}/decide`, { ...f.decideBody(), reason: "Changed" });
  expect(conflict.status).toBe(409);
});

it("records rejection before dispatch, preserves approval history, and blocks an already issued token", async () => {
  const f = await fixture();
  expect((await f.decide()).status).toBe(201);
  expect((await f.decide("reject")).status).toBe(200);
  expect((await f.decide("reject")).status).toBe(200);
  expect((await f.claim()).status).toBe(409);
  const preflight = await f.request("/v1/authority/execution-preflight", {
    execution_plan_id: f.plan.id, governance_decision_id: f.decision.id, approved_by: "reviewer",
  });
  expect(preflight.status).toBe(403);
  expect(await preflight.json()).toEqual({ error: "plan_rejected" });
  expect(await (await f.outcome()).json()).toMatchObject({ decision: { decision: "reject" },
    history: [{ decision: "approve" }, { decision: "reject" }], execution: null, complete: false });
  const replay = await f.decide(); expect(replay.status).toBe(200);
  expect(await replay.text()).not.toContain("approval_token");
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(0);
  expect(await (await f.request("/v1/approvals/workspace-queue")).json()).toMatchObject({ approvals: [] });
});

it("cannot reject or dispatch twice after execution has claimed the plan", async () => {
  const f = await fixture(); await f.decide();
  expect((await f.claim()).status).toBe(200);
  expect((await f.decide("reject")).status).toBe(409);
  expect((await f.claim("other-execution")).status).toBe(409);
  const replay = await f.decide(); expect(replay.status).toBe(200);
  expect(await replay.text()).not.toContain("approval_token");
  expect(await (await f.outcome()).json()).toMatchObject({ execution: { id: "execution-fixture", receipt: null }, complete: false });
});

it("does not turn a Hermes lookup into a dispatch claim", async () => {
  const f = await fixture(); await f.decide();
  expect(await (await f.claim("__lookup__")).json()).toEqual({ claimed: false, execution_id: null });
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(0);
});

it.each(["reject", "claim"])("atomically arbitrates concurrent rejection and dispatch when %s wins", async (winner) => {
  const f = await fixture(); await f.decide();
  const blocked = new Map<string, () => void>();
  let ready!: () => void;
  const bothReady = new Promise<void>((resolve) => { ready = resolve; });
  f.hooks.beforeRun = async (sql) => {
    const kind = sql.startsWith("INSERT INTO governance_human_decisions") ? "reject" : sql.startsWith("INSERT INTO execution_idempotency") ? "claim" : null;
    if (!kind) return;
    await new Promise<void>((resolve) => { blocked.set(kind, resolve); if (blocked.size === 2) ready(); });
  };
  const rejection = f.decide("reject"); const claim = f.claim();
  await bothReady; blocked.get(winner)!();
  const won = await (winner === "reject" ? rejection : claim); expect(won.status).toBe(200);
  blocked.get(winner === "reject" ? "claim" : "reject")!();
  expect((await (winner === "reject" ? claim : rejection)).status).toBe(409);
  const rejected = f.raw.prepare("SELECT * FROM governance_human_decisions WHERE decision='reject'").all().length;
  const claimed = f.raw.prepare("SELECT * FROM execution_idempotency").all().length;
  expect(rejected + claimed).toBe(1);
});

it("deduplicates concurrent approval requests and keeps the decision ledger immutable", async () => {
  const f = await fixture();
  expect((await Promise.all([f.decide(), f.decide()])).map((r) => r.status)).toEqual([201, 201]);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(1);
  expect(() => f.raw.exec("UPDATE governance_human_decisions SET decision='reject'")).toThrow("immutable");
  expect(() => f.raw.exec("DELETE FROM governance_human_decisions")).toThrow("immutable");
});

it.each(["reviewer revoked", "reviewer demoted", "actor revoked", "workspace removed", "forged role", "nonhuman", "foreign tenant", "foreign workspace"])("refuses %s using current owner records", async (change) => {
  const f = await fixture(); const extra: Record<string, string> = {};
  if (change === "reviewer revoked") f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='reviewer'");
  if (change === "reviewer demoted" || change === "forged role") f.raw.exec("UPDATE tenant_users SET role='member' WHERE principal_id='reviewer'");
  if (change === "actor revoked") f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
  if (change === "workspace removed") f.raw.exec("DELETE FROM workspaces");
  if (change === "nonhuman") extra["x-actor-type"] = "agent";
  if (change === "foreign tenant") extra["x-tenant-id"] = "foreign";
  if (change === "foreign workspace") extra["x-workspace-id"] = "foreign";
  const response = await f.request(`/v1/approvals/${f.plan.id}/decide`, f.decideBody(), extra);
  expect(response.status).toBe(403);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});

it.each(["hash", "decision", "unknown field", "missing key", "unknown decision"])("refuses %s mismatch without writing a decision", async (change) => {
  const f = await fixture(); const body: Record<string, unknown> = { ...f.decideBody() };
  if (change === "hash") body.plan_hash = "f".repeat(64);
  if (change === "decision") body.governance_decision_id = "missing";
  if (change === "unknown field") body.workspace_id = "foreign";
  if (change === "missing key") delete body.idempotency_key;
  if (change === "unknown decision") body.decision = "permit";
  expect([400, 404, 409]).toContain((await f.request(`/v1/approvals/${f.plan.id}/decide`, body)).status);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});

it("fails closed on missing ledger or membership storage, without using forwarded roles as fallback", async () => {
  const f = await fixture(); f.raw.exec("DROP TABLE tenant_users");
  expect((await f.decide()).status).toBe(503);
  expect((await f.outcome()).status).toBe(503);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
  const second = await fixture(); second.raw.exec("DROP TABLE governance_human_decisions");
  expect((await second.decide()).status).toBe(503);
  expect((await second.claim()).status).toBe(503);
});

async function execute(f: Awaited<ReturnType<typeof fixture>>, options: { responseOnly?: boolean; staleObservation?: boolean; noObservation?: boolean; recordingFailure?: boolean; approvalToken?: string } = {}) {
  const approval = options.approvalToken ? { approval_token: options.approvalToken } : await (await f.decide()).json() as { approval_token: string };
  const command = buildAuthorizedCommand(f.plan, f.decision, approval.approval_token);
  const calls: string[] = []; const pending: Promise<unknown>[] = [];
  const connector = { fetch: async (request: Request) => {
    calls.push(new URL(request.url).pathname);
    expect(request.headers.get("x-actor-id")).toBe("actor"); // Reviewer does not impersonate the subject.
    const body = await request.json() as { expected_effects?: ExecutionPlanEffects };
    if (request.url.endsWith("/dispatch")) return Response.json({ acknowledged: true, provider_reference: "fixture-message" });
    return Response.json({ observed_effects: options.noObservation ? [] : body.expected_effects?.map((effect) => ({
      kind: effect.kind, operation: effect.operation, targetType: effect.targetType,
      ...(f.plan.capabilityId === "crm.account.update" ? {targetId:"sf-123"} : {}),
      observedAt: options.staleObservation ? "2000-01-01T00:00:00.000Z" : new Date().toISOString(), source: options.responseOnly ? "provider_response" : "provider_read_back", attributes: f.plan.capabilityId === "crm.account.update" ? {name:"Fixture"} : { status: "SENT" },
    })) });
  } };
  const response = await hermes.request("/execute", { method: "POST", headers: { "content-type": "application/json", "x-service-secret": "fixture-service" },
    body: JSON.stringify({ execution_plan_id: command.executionPlanId, governance_decision_id: command.governanceDecisionId,
      tenant_id: command.tenantId, workspace_id: command.workspaceId, actor_id: command.actorId,
      capability_id: command.capabilityId, tool_capability_id: command.toolCapabilityId, connection_id: command.connectionId,
      idempotency_key: command.idempotencyKey, normalized_input: command.normalizedInput, approval_token: command.approvalToken }) },
    { GOVERN: { fetch: (request: Request) => options.recordingFailure && request.url.endsWith("/reconciliations")
      ? Promise.resolve(Response.json({ error: "fixture_unavailable" }, { status: 503 })) : govern.fetch(request, f.env) },
      CONNECTOR: connector, SERVICE_SECRET: "fixture-service", APPROVAL_SIGNING_SECRET: "fixture-approval" } as never,
    { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {}, props: {} });
  await Promise.all(pending);
  return { response, calls };
}
type ExecutionPlanEffects = Awaited<ReturnType<typeof fixture>>["plan"]["expectedEffects"];

it("executes through actual Hermes + Govern, independently reads durable verification, and retains the same Work", async () => {
  const f = await fixture(); const { response, calls } = await execute(f);
  expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ complete: true });
  expect(calls).toEqual(["/internal/capability/dispatch", "/internal/capability/observe"]);
  const outcome = await f.outcome(); expect(outcome.status).toBe(200);
  expect(await outcome.json()).toMatchObject({ work_id: "work-same-item", complete: true,
    execution: { receipt: { state: "reconciled", verified: true, expected_effect_count: 1, independent_readback_count: 1 } } });
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toHaveLength(1);
});

it.each(["response only", "stale observation", "no observation", "recording failure"])("does not report a verified durable outcome for %s", async (mode) => {
  const f = await fixture(); const { response, calls } = await execute(f, { responseOnly: mode === "response only", staleObservation: mode === "stale observation", noObservation: mode === "no observation", recordingFailure: mode === "recording failure" });
  expect(calls).toHaveLength(2);
  if (mode === "recording failure") expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ complete: false, promotable: false });
  expect(await (await f.outcome()).json()).toMatchObject({ complete: false });
  if (mode === "recording failure") expect(await (await f.outcome()).json()).toMatchObject({ execution: { receipt: null } });
  if (mode === "response only" || mode === "stale observation") {
    expect(await (await f.outcome()).json()).toMatchObject({ execution: { receipt: { state: "provider_acknowledged", verified: false } } });
    const row = f.raw.prepare("SELECT result_json, state FROM execution_reconciliations").get() as { result_json: string; state: string };
    expect(row.state).toBe("provider_acknowledged");
    const original = { ...JSON.parse(row.result_json) as ReconciliationResult, state: "reconciled" };
    expect((await f.request("/v1/authority/reconciliations", original)).status).toBe(201);
    expect(f.raw.prepare("SELECT result_json FROM execution_reconciliations").get()).toEqual({ result_json: row.result_json });
  }
});

it("resumes a saved approval after denied preflight with a new client request key and one dispatch", async () => {
  const f = await fixture(); const original = await (await f.decide()).json() as { approval_token: string; decision: unknown };
  f.raw.exec("UPDATE tenant_connections SET authorization_status='revoked'");
  expect((await execute(f, { approvalToken: original.approval_token })).response.status).toBe(403);
  f.raw.exec("UPDATE tenant_connections SET authorization_status='active'");
  const resumed = await (await f.decide("approve", "new-key-after-reload")).json() as { approval_token: string; decision: unknown };
  expect(resumed.decision).toEqual(original.decision);
  const executed = await execute(f, { approvalToken: resumed.approval_token });
  expect(executed.response.status).toBe(200); expect(executed.calls).toHaveLength(2);
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(1);
  expect(await (await f.outcome()).json()).toMatchObject({ complete: true, work_id: "work-same-item" });
});

it("rejects a receipt for an unrelated execution and never accepts its declared success", async () => {
  const f = await fixture(); await execute(f);
  const row = f.raw.prepare("SELECT result_json FROM execution_reconciliations").get() as { result_json: string };
  const receipt = JSON.parse(row.result_json) as ReconciliationResult;
  const wrong = await f.request("/v1/authority/reconciliations", { ...receipt, id: "foreign-receipt", executionId: "other" });
  expect(wrong.status).toBe(409);
  const falseSuccess = await f.request("/v1/authority/reconciliations", { ...receipt, id: "false-receipt", matches: receipt.matches.map((match) => ({ ...match, observed: undefined })) });
  expect(falseSuccess.status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toHaveLength(1);
});

it.each(["actor", "reviewer", "connection"])("rechecks %s revocation through actual Hermes before dispatching an issued token", async (subject) => {
  const f = await fixture(); const approval = await (await f.decide()).json() as { approval_token: string };
  if (subject === "connection") f.raw.exec("UPDATE tenant_connections SET authorization_status='revoked'");
  else f.raw.prepare("UPDATE tenant_users SET status='revoked' WHERE principal_id=?").run(subject);
  const { response, calls } = await execute(f, { approvalToken: approval.approval_token });
  expect(response.status).toBe(403); expect(calls).toHaveLength(0);
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(0);
  expect(f.raw.prepare("SELECT * FROM approval_token_uses").all()).toHaveLength(0);
});

it("rejects a tampered plan, changed policy and expired decision without appending approval", async () => {
  const f = await fixture();
  f.raw.prepare("UPDATE execution_plans SET plan_json=?").run(JSON.stringify({ ...f.plan, normalizedInput: { arbitrary: true } }));
  expect((await f.decide()).status).toBe(409);
  f.raw.prepare("UPDATE execution_plans SET plan_json=?").run(JSON.stringify(f.plan));
  f.raw.prepare("UPDATE governance_decisions SET decision_json=?").run(JSON.stringify({ ...f.decision, policySnapshotHash: "changed" }));
  expect((await f.decide()).status).toBe(409);
  f.raw.prepare("UPDATE governance_decisions SET decision_json=?").run(JSON.stringify({ ...f.decision, expiresAt: "2000-01-01T00:00:00.000Z" }));
  expect((await f.decide()).status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});

it("keeps personal company plans restricted to the original grant owner", async () => {
  const f = await fixture();
  const plan = { ...f.plan, toolCapabilityId: PERSONAL_HUBSPOT_UPDATE_TOOL };
  const contents: Record<string, unknown> = { ...plan };
  delete contents.id;
  delete contents.planHash;
  plan.planHash = await contentHash(contents);
  f.raw.prepare("UPDATE execution_plans SET plan_json=?, plan_hash=?").run(JSON.stringify(plan), plan.planHash);
  expect((await f.decide()).status).toBe(403);
  expect((await f.outcome()).status).toBe(403);
});

it("denies revoked or cross-workspace outcome reads after a durable decision", async () => {
  const f = await fixture(); await f.decide();
  expect((await f.request(`/v1/approvals/${f.plan.id}/outcome`, undefined, { "x-workspace-id": "foreign" })).status).toBe(403);
  f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='reviewer'");
  expect((await f.outcome()).status).toBe(403);
});

it("reapplies the additive migration without altering decisions or execution receipts", async () => {
  const f = await fixture(); await execute(f);
  const decisions = f.raw.prepare("SELECT * FROM governance_human_decisions").all();
  const receipts = f.raw.prepare("SELECT * FROM execution_reconciliations").all();
  f.raw.exec(readFileSync(new NodeURL("../migrations/001_human_decisions.sql", import.meta.url), "utf8"));
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toEqual(decisions);
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toEqual(receipts);
});


it.each(["disabled", "missing"])("denies %s tenant approval and outcome despite active membership", async (state) => {
  const f = await fixture();
  if (state === "disabled") f.raw.exec("UPDATE tenants SET status='disabled'");
  else f.raw.exec("DELETE FROM tenants");
  expect((await f.decide()).status).toBe(403);
  expect((await f.outcome()).status).toBe(403);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});

it("does not dispatch an issued approval after the tenant is disabled", async () => {
  const f = await fixture();
  const approved = await f.decide();
  const { approval_token: approvalToken } = await approved.json() as { approval_token: string };
  expect(approved.status).toBe(201);
  f.raw.exec("UPDATE tenants SET status='disabled'");
  const { response, calls } = await execute(f, { approvalToken });
  expect(response.status).toBe(403);
  expect(calls).toEqual([]);
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(0);
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toHaveLength(0);
});

it("fails closed when current tenant status cannot be read", async () => {
  const f = await fixture(); f.raw.exec("DROP TABLE tenants");
  expect((await f.decide()).status).toBe(503);
  expect((await f.outcome()).status).toBe(503);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});

function restrictDomain(f: Awaited<ReturnType<typeof fixture>>, principal: string, role = "revoked") {
  f.raw.prepare("UPDATE tenant_users SET metadata=? WHERE principal_id=?").run(JSON.stringify({
    domain_roles: { version: 1, grants: { sales: { role, decisionId: "domain-change", changedBy: "owner", changedAt: new Date().toISOString() } } }
  }), principal);
}
it.each(["actor", "reviewer"])("refuses unbound plan approval for current explicit domain policy on %s through both Console approval routes", async principal => {
  const f = await fixture(); restrictDomain(f, principal);
  const response = await f.decide();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "plan_domain_context_required" });
  const legacy = await f.request("/v1/approvals", { execution_plan_id: f.plan.id, governance_decision_id: f.decision.id });
  expect(legacy.status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
it.each(["viewer", "contributor"])("does not infer an unbound plan's domain from a current %s grant", async role => {
  const f = await fixture(); restrictDomain(f, "actor", role);
  expect((await f.decide()).status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
it.each(["actor", "reviewer"])("blocks a previously issued token after %s domain revocation at the actual Hermes owner boundary", async principal => {
  const f = await fixture(); const approval = await (await f.decide()).json() as { approval_token: string };
  restrictDomain(f, principal);
  const { response, calls } = await execute(f, { approvalToken: approval.approval_token });
  expect(response.status).toBe(403); expect(calls).toEqual([]);
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toHaveLength(0);
});
it("persists an independently readable refusal after revocation during the awaited dispatch claim", async () => {
  const f = await fixture(); const approval = await (await f.decide()).json() as { approval_token: string };
  f.hooks.beforeRun = async sql => { if (sql.startsWith("INSERT INTO execution_idempotency")) restrictDomain(f, "actor"); };
  const { response, calls } = await execute(f, { approvalToken: approval.approval_token });
  expect(response.status).toBe(403); expect(calls).toEqual([]);
  expect(f.raw.prepare("SELECT * FROM execution_reconciliations").all()).toHaveLength(0);
  const outcome = await (await f.outcome()).json();
  expect(outcome).toMatchObject({ complete: false, execution: { receipt: null, refusal: {
    reason: "execution_authority_revoked", providerDispatched: false, requiresNewPlan: true,
  } } });
  expect((await f.claim("unsafe-retry")).status).toBe(409);
});
it.each(['{broken', '[]', '17'])("fails closed on malformed current membership metadata %s", async metadata => {
  const f = await fixture();
  f.raw.prepare("UPDATE tenant_users SET metadata=? WHERE principal_id='actor'").run(metadata);
  expect((await f.decide()).status).toBe(403);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
it("never hands out an approval token when domain authority changes during the durable decision write", async () => {
  const f = await fixture();
  f.hooks.beforeRun = async sql => { if (sql.startsWith("INSERT INTO governance_human_decisions")) restrictDomain(f, "reviewer"); };
  const response = await f.decide();
  expect(response.status).toBe(409); expect(await response.text()).not.toContain("approval_token");
  // The append-only history survives; it cannot authorize dispatch under the new policy.
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(1);
  const preflight = await f.request("/v1/authority/execution-preflight", {
    execution_plan_id: f.plan.id, governance_decision_id: f.decision.id, approved_by: "reviewer",
  });
  expect(preflight.status).toBe(409);
});
it("checks domain policy again after asynchronous binding resolution", async () => {
  const f = await fixture(); const approval = await (await f.decide()).json() as { approval_token: string };
  let reads = 0;
  f.hooks.beforeFirst = async sql => {
    if (sql.startsWith("SELECT m.metadata, m.role FROM tenant_users m") && ++reads === 3) restrictDomain(f, "actor");
  };
  const { response, calls } = await execute(f, { approvalToken: approval.approval_token });
  expect(response.status).toBe(403); expect(calls).toEqual([]);
  expect(f.raw.prepare("SELECT * FROM execution_idempotency").all()).toHaveLength(0);
});
it("refuses expired owner authority even through the direct execution-preflight endpoint", async () => {
  const f = await fixture(); await f.decide();
  const changed = {...f.decision, expiresAt: "2000-01-01T00:00:00.000Z"};
  f.raw.prepare("UPDATE governance_decisions SET decision_json=? WHERE id=?").run(JSON.stringify(changed), f.decision.id);
  const response = await f.request("/v1/authority/execution-preflight", {
    execution_plan_id: f.plan.id, governance_decision_id: f.decision.id, approved_by: "reviewer",
  });
  expect(response.status).toBe(403); expect(await response.json()).toEqual({error: "decision_expired"});
});

it("prepares owner-domain-bound authority, approves and executes with current contributors and retains the Work", async () => {
  const f = await fixture("sales");
  expect(f.plan.domainAuthority).toMatchObject({ version: 1, source: "spine.work_records", workId: "work-same-item", domainId: "sales", revision: 1, writeIntentId: "work-intent-1" });
  const { response, calls } = await execute(f);
  expect(response.status).toBe(200); expect(calls).toHaveLength(2);
  expect(await (await f.outcome()).json()).toMatchObject({ complete: true, work_id: "work-same-item" });
});
it.each(["actor", "reviewer"])("denies bound execution when %s loses the specific domain grant", async principal => {
  const f = await fixture("sales");
  const approval = await (await f.decide()).json() as { approval_token: string };
  restrictDomain(f, principal, "viewer");
  const result = await execute(f, { approvalToken: approval.approval_token });
  expect(result.response.status).toBe(403); expect(result.calls).toEqual([]);
});
it("requires a new plan if the canonical Work revision or domain changes", async () => {
  const f = await fixture("sales");
  f.domainState.revision++;
  expect((await f.decide()).status).toBe(409);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
it("records a refusal if canonical Work changes while acquiring the execution claim", async () => {
  const f = await fixture("sales");
  const approval = await (await f.decide()).json() as { approval_token: string };
  f.hooks.beforeRun = async sql => { if (sql.startsWith("INSERT INTO execution_idempotency")) f.domainState.revision++; };
  const result = await execute(f, { approvalToken: approval.approval_token });
  expect(result.response.status).toBe(403); expect(result.calls).toEqual([]);
  expect(await (await f.outcome()).json()).toMatchObject({ complete: false, execution: { refusal: { providerDispatched: false, requiresNewPlan: true } } });
});
it("distinguishes an unavailable owner from revoked authority and persists the pre-dispatch stop", async () => {
  const f = await fixture("sales");
  const approval = await (await f.decide()).json() as { approval_token: string };
  f.hooks.beforeRun = async sql => { if (sql.startsWith("INSERT INTO execution_idempotency")) f.domainState.status = 503; };
  const result = await execute(f, { approvalToken: approval.approval_token });
  expect(result.response.status).toBe(503); expect(result.calls).toEqual([]);
  expect(await (await f.outcome()).json()).toMatchObject({ execution: { refusal: { reason: "execution_authority_unavailable", providerDispatched: false } } });
});
