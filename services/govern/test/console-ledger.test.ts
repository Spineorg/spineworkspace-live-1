import { afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { PERSONAL_HUBSPOT_UPDATE_TOOL, contentHash, compareEffects, type ObservedEffect } from "@spineworkspace/capability";
import { parseGovernanceConsoleEvidence } from "../../../packages/contracts/src/governance-console";
import govern from "../src/index";
import { reviewFixture } from "./review-fixture";

const fixtures: Awaited<ReturnType<typeof reviewFixture>>[] = [];
async function fixture() {
  const f = await reviewFixture(); fixtures.push(f);
  f.raw.exec(readFileSync(new URL("../migrations/002_console_policy_changes.sql", import.meta.url), "utf8"));
  const read = (view = "audit", headers: Record<string, string> = {}) => f.request(`/v1/console/${view}`, undefined, headers);
  const change = (body: unknown, extra: Record<string, string> = {}) => govern.request("/v1/console/policies", {
    method: "PUT", headers: { "content-type": "application/json", "x-service-secret": "fixture-service", "x-tenant-id": "tenant",
      "x-workspace-id": "workspace", "x-actor-id": "reviewer", "x-actor-type": "human", ...extra }, body: JSON.stringify(body),
  }, f.env);
  const body = async () => {
    const response = await read("policies");
    const data = await response.json() as { policy: { id: string; hash: string } };
    return { expectedPolicyId: data.policy.id, expectedPolicyHash: data.policy.hash, idempotencyKey: "fixture-policy-request",
      reason: "Limit the review window", decisionTtlSeconds: 120, approverRoles: ["Owner", "Admin"], blockedCapabilityIds: ["email.send"] };
  };
  return { ...f, read, change, body };
}
afterEach(() => { for (const f of fixtures.splice(0)) f.raw.close(); });

it.each(["activity", "executions", "audit", "traces", "observability", "policies"])("reads %s from actual owner records with a valid safe public contract", async view => {
  const f = await fixture(); await f.decide(); await f.claim();
  const response = await f.read(view, view === "activity" ? { "x-actor-id": "actor" } : {});
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toMatch(/Private business body|fixture@example.test|approval_token|normalizedInput|result_json/);
  const parsed = parseGovernanceConsoleEvidence(JSON.parse(text), { tenantId: "tenant", workspaceId: "workspace", principalId: view === "activity" ? "actor" : "reviewer" });
  expect(parsed).not.toBeNull();
  if (view !== "policies") expect(parsed?.counts).toMatchObject({ sampleSize: 1, approved: 1, claimed: 1, unreceiptedClaims: 1, independentlyVerified: 0 });
  else expect(parsed?.policy?.source).toBe("default");
});

it.each(["allowed", "denied", "approval_required", "bounded_delegation", "blocked"] as const)("projects the retained owner outcome %s without inferring approval or execution", async decision => {
  const f = await fixture();
  f.raw.prepare("UPDATE governance_decisions SET decision_json=json_set(decision_json, '$.decision', ?) WHERE execution_plan_id=?").run(decision, f.plan.id);
  const response = await f.read("audit"); expect(response.status).toBe(200);
  const parsed = parseGovernanceConsoleEvidence(await response.json(), { tenantId: "tenant", workspaceId: "workspace", principalId: "reviewer" });
  expect(parsed?.rows[0].policyDecision).toBe(decision);
  expect(parsed?.counts).toMatchObject({ sampleSize: 1, policyBlocked: Number(decision === "blocked"), awaitingReview: Number(decision === "approval_required"), approved: 0, rejected: 0, claimed: 0, independentlyVerified: 0 });
});

it("limits member activity to their own plans and requires current admin membership for the shared ledger", async () => {
  const f = await fixture();
  expect((await f.read("audit", { "x-actor-id": "actor", "x-actor-roles": "Admin" })).status).toBe(403);
  expect(await (await f.read("activity", { "x-actor-id": "actor" })).json()).toMatchObject({ rows: [{ planId: f.plan.id }] });
  expect(await (await f.read("activity")).json()).toMatchObject({ rows: [] });
  f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
  expect((await f.read("activity", { "x-actor-id": "actor" })).status).toBe(403);
});

it.each<Record<string, string>>([{ "x-service-secret": "forged" }, { "x-tenant-id": "other" }, { "x-workspace-id": "other" }])("rejects forged service and cross-scope ledger access", async headers => {
  const f = await fixture(); expect((await f.read("audit", headers)).status).toBe(403);
});

it("does not expose another actor's personal grant plan even to an administrator", async () => {
  const f = await fixture();
  const { planHash: _oldHash, ...original } = f.plan;
  const body = { ...original, toolCapabilityId: PERSONAL_HUBSPOT_UPDATE_TOOL };
  const plan = { ...body, planHash: await contentHash(body) };
  f.raw.prepare("UPDATE execution_plans SET tool_capability_id=?,plan_json=?,plan_hash=? WHERE id=?")
    .run(PERSONAL_HUBSPOT_UPDATE_TOOL, JSON.stringify(plan), plan.planHash, plan.id);
  expect(await (await f.read("audit")).json()).toMatchObject({ rows: [], counts: { sampleSize: 0 } });
});

it("reports durable rejection and never infers dispatch or a receipt", async () => {
  const f = await fixture(); await f.decide("reject");
  expect(await (await f.read("observability")).json()).toMatchObject({ rows: [{ outcome: { decision: { decision: "reject" }, execution: null, complete: false } }], counts: { rejected: 1, claimed: 0, receipts: 0 } });
});

it("counts verified completion only after an actual independently observed receipt is durably recorded", async () => {
  const f = await fixture(); await f.decide(); await f.claim();
  const now = new Date().toISOString();
  const observedEffects: ObservedEffect[] = f.plan.expectedEffects.map(effect => ({ kind: effect.kind, operation: effect.operation,
    targetType: effect.targetType, targetId: effect.targetId, source: "provider_read_back", observedAt: now, attributes: effect.assertions }));
  const comparison = compareEffects({ expectedEffects: f.plan.expectedEffects, observedEffects });
  const recorded = await f.request("/v1/authority/reconciliations", { id: "receipt-console", executionId: "execution-fixture",
    executionPlanId: f.plan.id, tenantId: "tenant", workspaceId: "workspace", reconciledAt: now, state: comparison.state,
    matches: comparison.matches, unexpectedEffects: comparison.unexpectedEffects });
  expect(recorded.status).toBe(201);
  expect(await (await f.read("observability")).json()).toMatchObject({ rows: [{ outcome: { complete: true,
    execution: { receipt: { id: "receipt-console", verified: true, independent_readback_count: 1 } } } }],
    counts: { independentlyVerified: 1, receipts: 1, unreceiptedClaims: 0 } });
});

it("returns unavailable for missing owner storage instead of empty healthy ledgers", async () => {
  const f = await fixture(); f.raw.exec("DROP TABLE execution_plans");
  expect((await f.read("observability")).status).toBe(503);
});

it("atomically publishes an audited policy and independently reads it through the retained policy source", async () => {
  const f = await fixture(), input = await f.body();
  const response = await f.change(input); expect(response.status).toBe(200);
  const ack = await response.json() as { policyId: string };
  const read = await f.read("policies");
  expect(await read.json()).toMatchObject({ policy: { id: ack.policyId, source: "persisted", decisionTtlSeconds: 120,
    approverRoles: ["Admin", "Owner"], blockedCapabilityIds: ["email.send"] },
    policyChanges: [{ policyId: ack.policyId, changedBy: "reviewer", reason: input.reason }] });
  const effective = await f.request("/v1/policies");
  expect(await effective.json()).toMatchObject({ policy_snapshot: { id: ack.policyId, decision_ttl_seconds: 120, blocked_capability_ids: ["email.send"] } });
  expect((await f.change(input)).status).toBe(200);
  expect(f.raw.prepare("SELECT id FROM governance_policy_changes").all()).toHaveLength(1);
  expect(f.raw.prepare("SELECT id FROM governance_policy_snapshots").all()).toHaveLength(1);
  expect((await f.change({ ...input, reason: "Changed note" })).status).toBe(409);
  expect((await f.decide()).status).toBe(409);
});

it.each(["default", "persisted"])("CAS admits only one racing policy publication from %s state", async mode => {
  const f = await fixture();
  if (mode === "persisted") await f.change(await f.body());
  const input = { ...await f.body(), idempotencyKey: "race-first-request" };
  let entered = 0, release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  f.hooks.beforeRun = async sql => { if (sql.includes("INSERT INTO governance_policy_changes")) { entered++; if (entered === 2) release(); await ready; } };
  const responses = await Promise.all([f.change(input), f.change({ ...input, idempotencyKey: "race-second-request", decisionTtlSeconds: 180 })]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
  expect(f.raw.prepare("SELECT id FROM governance_policy_changes").all()).toHaveLength(mode === "persisted" ? 2 : 1);
  expect(f.raw.prepare("SELECT id FROM governance_policy_snapshots").all()).toHaveLength(mode === "persisted" ? 2 : 1);
});

it.each([
  { approverRoles: ["Admin"] }, { approverRoles: ["Owner"] }, { approverRoles: ["Owner", "Admin", "Member"] },
  { decisionTtlSeconds: 29 }, { decisionTtlSeconds: 3601 }, { delegatedCapabilityIds: ["email.send"] },
])("rejects policy weakening or unsupported input without publication", async patch => {
  const f = await fixture();
  expect((await f.change({ ...await f.body(), ...patch })).status).toBe(400);
  expect(f.raw.prepare("SELECT id FROM governance_policy_changes").all()).toHaveLength(0);
});

it("rejects a member write and a stale policy, and rolls back audit when publication fails", async () => {
  const f = await fixture(), input = await f.body();
  expect((await f.change(input, { "x-actor-id": "actor", "x-actor-roles": "Admin" })).status).toBe(403);
  expect((await f.change({ ...input, expectedPolicyHash: "0".repeat(64) })).status).toBe(409);
  f.raw.exec(`CREATE TRIGGER reject_fixture_policy BEFORE INSERT ON governance_policy_snapshots BEGIN SELECT RAISE(ABORT,'fixture_publish_failed'); END`);
  expect((await f.change(input)).status).toBe(503);
  expect(f.raw.prepare("SELECT id FROM governance_policy_changes").all()).toHaveLength(0);
  expect(f.raw.prepare("SELECT id FROM governance_policy_snapshots").all()).toHaveLength(0);
});

it("preserves immutable policy audit through repeat migration and replay after a lost write acknowledgement", async () => {
  const f = await fixture(), input = await f.body();
  expect((await f.change(input)).status).toBe(200);
  expect(() => f.raw.exec("UPDATE governance_policy_changes SET changed_by='other'")).toThrow("policy_changes_are_immutable");
  expect(() => f.raw.exec("DELETE FROM governance_policy_changes")).toThrow("policy_changes_are_immutable");
  f.raw.exec(readFileSync(new URL("../migrations/002_console_policy_changes.sql", import.meta.url), "utf8"));
  expect((await f.change(input)).status).toBe(200);
  expect(f.raw.prepare("SELECT id FROM governance_policy_changes").all()).toHaveLength(1);
});
