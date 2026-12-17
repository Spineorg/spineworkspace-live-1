import { beforeEach, expect, it, vi } from "vitest";
import { contentHash, PERSONAL_HUBSPOT_UPDATE_TOOL } from "@spineworkspace/capability";
import type { ApprovalOutcome } from "@spineworkspace/contracts";
import { handleWorkspaceApprovalWorkflow } from "./workspace-approval-workflow";
import type { ApprovalReviewScope } from "./workspace-approval-review";

const scope: ApprovalReviewScope = { tenantId: "tenant", workspaceId: "workspace", actorId: "reviewer", membershipRole: "admin", productSessionVerified: true };
let plan: Record<string, unknown>;
let outcome: ApprovalOutcome;
let independentOutcomeAvailable: boolean;
const govern = { fetch: vi.fn<(request: Request) => Promise<Response>>() };
const hermes = { fetch: vi.fn<(request: Request) => Promise<Response>>() };
let domainMembers: Map<string, unknown>;
let databaseAvailable: boolean;
const db = { prepare(sql: string) {
  if (!sql.includes("SELECT m.metadata, m.role FROM tenant_users m")) throw Error("Unexpected domain query");
  return { bind(workspace: string, tenant: string, actor: string) {
    return { async first() { return workspace === scope.workspaceId && tenant === scope.tenantId && domainMembers.has(actor)
      ? { metadata: domainMembers.get(actor), role: "admin" } : null; } };
  } };
} } as D1Database;
async function bodyOf(response: Response) {
  return await response.json() as { outcome: ApprovalOutcome; inputReview: unknown; error?: string };
}
const decisionBody = (decision = "approve") => ({ decision, plan_hash: plan.planHash, governance_decision_id: "gvd_fixture", idempotency_key: "review-request", reason: "Reviewed" });
function call(action = "workflow", body?: unknown, changed: Partial<ApprovalReviewScope> = {}, headers: Record<string, string> = {}) {
  return handleWorkspaceApprovalWorkflow(new Request(`https://gateway.fixture/api/v1/govern/approvals/xpl_fixture/${action}`, {
    method: action === "decide" ? "POST" : "GET", headers: { "x-expected-workspace-id": scope.workspaceId, ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), { ...scope, ...changed }, { govern, hermes, db: databaseAvailable ? db : undefined, serviceSecret: "fixture-secret" });
}
beforeEach(async () => {
  vi.resetAllMocks(); independentOutcomeAvailable = true; databaseAvailable = true;
  domainMembers = new Map([["original-actor", null], [scope.actorId, null]]);
  const content = { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actorId: "original-actor", actorType: "human",
    capabilityId: "crm.account.update", toolCapabilityId: "salesforce.account.update@1", connectionId: "private-connection",
    normalizedInput: { accountId: "company-fixture", fields: { name: "Reviewed company" } },
    expectedEffects: [{ kind: "crm.account", operation: "update", targetType: "account", description: "Update reviewed company", assertions: { name: "Reviewed company" } }],
    riskClass: "medium", reversibility: "reversible", route: "connector", idempotencyKey: "immutable-dispatch-key", createdAt: "2026-11-10T00:00:00Z", workId: "work-fixture" };
  plan = { id: "xpl_fixture", ...content, planHash: await contentHash(content) };
  outcome = { scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId }, execution_plan_id: "xpl_fixture",
    governance_decision_id: "gvd_fixture", plan_hash: String(plan.planHash), work_id: "work-fixture", decision: null, history: [], execution: null, complete: false };
  govern.fetch.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/plans/xpl_fixture")) return Response.json({ found: true, plan });
    if (path.endsWith("/outcome")) return independentOutcomeAvailable ? Response.json(outcome) : new Response(null, { status: 503 });
    if (path.endsWith("/decide")) {
      const body = await request.json() as { decision: "approve" | "reject" };
      outcome.decision = { id: "hrd_fixture", decision: body.decision, decided_by: scope.actorId, decided_at: "2026-11-10T00:01:00Z", reason: "Reviewed" };
      outcome.history = [outcome.decision];
      return Response.json({ ...outcome, approval_token: "private-approval-token" }, { status: 201 });
    }
    throw new Error("Unexpected owner route");
  });
  hermes.fetch.mockImplementation(async () => {
    outcome.execution = { id: "exec_fixture", claimed_at: "2026-11-10T00:02:00Z", receipt: {
      id: "receipt_fixture", state: "reconciled", reconciled_at: "2026-11-10T00:03:00Z", expected_effect_count: 1, matched_effect_count: 1, independent_readback_count: 1, verified: true } };
    outcome.complete = true;
    return Response.json({ complete: true, execution_id: "untrusted-command-reply" });
  });
});

it("presents exact business input, keeps tokens/connections private and obtains current outcome from Govern", async () => {
  const response = await call();
  expect(response.status).toBe(200);
  const body = await bodyOf(response);
  expect(body.inputReview).toMatchObject({ available: true, value: { input: plan.normalizedInput } });
  expect(body.outcome.work_id).toBe("work-fixture");
  expect(JSON.stringify(body)).not.toMatch(/private-connection|approval_token|immutable-dispatch-key/);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("records a decision, dispatches only saved plan input as original actor and independently reads its durable outcome", async () => {
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(200);
  const body = await bodyOf(response);
  expect(body.outcome).toMatchObject({ complete: true, work_id: "work-fixture", execution: { id: "exec_fixture", receipt: { verified: true } } });
  expect(JSON.stringify(body)).not.toMatch(/approval_token|private-|untrusted-command-reply/);
  const command = await hermes.fetch.mock.calls[0][0].json();
  expect(command).toMatchObject({ actor_id: "original-actor", normalized_input: plan.normalizedInput, idempotency_key: "immutable-dispatch-key", approval_token: "private-approval-token" });
  expect(hermes.fetch.mock.calls[0][0].headers.get("x-actor-id")).toBe("reviewer");
  expect(govern.fetch.mock.calls.at(-1)?.[0].url).toContain("/outcome");
});
it("does not dispatch a rejection", async () => {
  const response = await call("decide", decisionBody("reject"));
  expect(response.status).toBe(200);
  expect((await bodyOf(response)).outcome.decision).toMatchObject({ decision: "reject" });
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("rejects injected command input, stale hash, stale decision, missing scope and non-admins before mutation", async () => {
  expect((await call("decide", { ...decisionBody(), normalized_input: { accountId: "other" } })).status).toBe(400);
  expect((await call("decide", { ...decisionBody(), plan_hash: "a".repeat(64) })).status).toBe(409);
  expect((await call("decide", { ...decisionBody(), governance_decision_id: "gvd_other" })).status).toBe(409);
  expect((await call("decide", decisionBody(), {}, { "x-expected-workspace-id": "" })).status).toBe(409);
  expect((await call("decide", decisionBody(), { membershipRole: "member" })).status).toBe(403);
  expect((await call("decide", decisionBody(), { productSessionVerified: false })).status).toBe(401);
  expect(govern.fetch.mock.calls.every(([request]) => request.method === "GET")).toBe(true);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("blocks approval of unsafe inputs but retains the circuit-breaker rejection", async () => {
  plan.normalizedInput = { api_key: "private-credential" };
  const { id: _id, planHash: _hash, ...content } = plan; plan.planHash = await contentHash(content); outcome.plan_hash = String(plan.planHash);
  expect((await bodyOf(await call())).inputReview).toEqual({ available: false });
  expect((await call("decide", decisionBody())).status).toBe(409);
  expect((await call("decide", decisionBody("reject"))).status).toBe(200);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("never treats a successful command reply as independently verified completion", async () => {
  hermes.fetch.mockResolvedValue(Response.json({ complete: true, execution_id: "invented" }));
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(202);
  expect((await bodyOf(response)).outcome).toMatchObject({ complete: false, execution: null });
});
it("does not replay after a dispatch timeout and retains the durable claim for resumption", async () => {
  hermes.fetch.mockImplementation(async () => {
    outcome.execution = { id: "exec_claimed", claimed_at: "2026-11-10T00:02:00Z", receipt: null };
    throw new Error("Transport timed out after claim");
  });
  expect((await call("decide", decisionBody())).status).toBe(202);
  expect(hermes.fetch).toHaveBeenCalledTimes(1);
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(202);
  expect(hermes.fetch).toHaveBeenCalledTimes(1);
  expect((await bodyOf(response)).outcome.work_id).toBe("work-fixture");
});
it("fails closed when final independent readback is unavailable", async () => {
  hermes.fetch.mockImplementation(async () => { independentOutcomeAvailable = false; return Response.json({ complete: true }); });
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "decision_readback_unavailable" });
});
it.each([403, 503])("preserves a definite execution service refusal (%s) without claiming pending dispatch", async (status) => {
  hermes.fetch.mockResolvedValue(Response.json({ private: "provider detail" }, { status }));
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(status === 403 ? 409 : 503);
  const body = await bodyOf(response);
  expect(body.error).toBe(status === 403 ? "execution_authority_denied" : "execution_service_unavailable");
  expect(body.outcome).toMatchObject({ complete: false, execution: null, decision: { decision: "approve" } });
  expect(JSON.stringify(body)).not.toContain("provider detail");
});
it("preserves current reviewer permission loss from the owner before mutation", async () => {
  const original = govern.fetch.getMockImplementation()!;
  govern.fetch.mockImplementation(async (request) => request.url.endsWith("/outcome") ? new Response(null, { status: 403 }) : original(request));
  expect((await call("decide", decisionBody())).status).toBe(403);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("keeps another actor's personal plan private", async () => {
  plan.toolCapabilityId = PERSONAL_HUBSPOT_UPDATE_TOOL;
  expect((await call()).status).toBe(404);
});

it.each(["original-actor", "reviewer"])("refuses current explicit domain policy for %s before any decision or Hermes call", async actor => {
  domainMembers.set(actor, JSON.stringify({domain_roles: {version: 1, grants: {sales: {role: "viewer", decisionId: "domain-decision", changedBy: "owner", changedAt: "2026-11-11T00:00:00Z"}}}}));
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({error: "plan_domain_context_required"});
  expect(govern.fetch.mock.calls.every(([request]) => request.method === "GET")).toBe(true);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("fails closed on missing domain authority storage", async () => {
  databaseAvailable = false;
  expect((await call("decide", decisionBody())).status).toBe(503);
  expect(govern.fetch.mock.calls.every(([request]) => request.method === "GET")).toBe(true);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("rechecks domain authority after the awaited saved decision before forwarding to Hermes", async () => {
  const owner = govern.fetch.getMockImplementation()!;
  govern.fetch.mockImplementation(async request => {
    const response = await owner(request);
    if (request.url.endsWith("/decide")) domainMembers.set("original-actor", {domain_roles: {version: 1, grants: {}}});
    return response;
  });
  expect((await call("decide", decisionBody())).status).toBe(409);
  expect(hermes.fetch).not.toHaveBeenCalled();
});
it("surfaces definite post-claim authority denial without implying a pending provider receipt", async () => {
  hermes.fetch.mockImplementation(async () => {
    outcome.execution = {id: "exec-claimed", claimed_at: "2026-11-10T00:02:00Z", receipt: null};
    return Response.json({error: "execution_authority_revoked"}, {status: 403});
  });
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({error: "execution_authority_denied", outcome: {complete: false, execution: {id: "exec-claimed", receipt: null}}});
});
it("preserves a definitive owner domain denial if authority changes after Gateway's first check", async () => {
  const owner = govern.fetch.getMockImplementation()!;
  govern.fetch.mockImplementation(async request => request.url.endsWith("/decide")
    ? Response.json({error: "plan_domain_context_required", private: "owner-only"}, {status: 409}) : owner(request));
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(409);
  const text = await response.text(); expect(JSON.parse(text).error).toBe("plan_domain_context_required");
  expect(text).not.toContain("owner-only"); expect(hermes.fetch).not.toHaveBeenCalled();
});
it.each([403, 503])("retains the owner domain denial when subsequent outcome read returns %s", async status => {
  const owner = govern.fetch.getMockImplementation()!;
  let denied = false;
  govern.fetch.mockImplementation(async request => {
    if (request.url.endsWith("/decide")) {
      denied = true;
      return Response.json({error: "plan_domain_context_required"}, {status: 409});
    }
    if (denied && request.url.endsWith("/outcome")) return Response.json({error: "unavailable"}, {status});
    return owner(request);
  });
  const response = await call("decide", decisionBody());
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({error: "plan_domain_context_required", outcome: null});
  expect(hermes.fetch).not.toHaveBeenCalled();
});
