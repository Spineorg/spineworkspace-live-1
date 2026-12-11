import { expect, it } from "vitest";
import { APPROVAL_QUEUE_LIMIT, approvalQueueStateForStatus, parseApprovalOutcome, parseApprovalQueue, parseApprovalQueueEntry, parseApprovalWorkResumption, reviewableActionInput } from "./approval-workflow";

const expected = { tenantId: "tenant", workspaceId: "workspace", planId: "xpl_test", planHash: "a".repeat(64) };
const outcome = { scope: expected, execution_plan_id: expected.planId, governance_decision_id: "gvd_test", plan_hash: expected.planHash,
  decision: null, history: [], execution: null, complete: false };
it("rebuilds the outcome without credentials and requires exact authority", () => {
  expect(parseApprovalOutcome({ ...outcome, approval_token: "private" }, expected)).toEqual({ ...outcome, scope: { tenantId: expected.tenantId, workspaceId: expected.workspaceId } });
  for (const changed of [{ complete: true }, { plan_hash: "b".repeat(64) }, { scope: { ...expected, workspaceId: "other" } }, { decision: undefined }])
    expect(parseApprovalOutcome({ ...outcome, ...changed }, expected)).toBeNull();
});
it("does not accept a completion receipt that lacks independently observed effects", () => {
  const receipt = { id: "r1", state: "reconciled", reconciled_at: "2026-11-10T00:01:00Z", expected_effect_count: 1, matched_effect_count: 1, independent_readback_count: 0, verified: true };
  expect(parseApprovalOutcome({ ...outcome, complete: true, execution: { id: "e1", claimed_at: "2026-11-10T00:00:00Z", receipt } }, expected)).toBeNull();
});
it("never substitutes redacted or truncated payloads for full input review", () => {
  expect(reviewableActionInput({ accountId: "test", fields: { name: "Reviewed", employees: 3, active: false, next: null } })).toBeDefined();
  for (const input of [{ token: "secret" }, { nested: { authorization: "value" } }, { body: "Bearer abcdefghijklmno" }, { body: "x".repeat(8_001) }, { value: NaN }, { body: Array.from({ length: 600 }, () => 1) }])
    expect(reviewableActionInput(input)).toBeUndefined();
});
it("does not restore foreign Work or claim continuity is ready before independent execution verification", () => {
  const scope = { ...expected, actorId: "actor", workId: "work" };
  const resumption = { scope, planId: expected.planId, planHash: expected.planHash,
    work: { id: "work", title: "Continue work", state: "active" }, outcome: { ...outcome, work_id: "work" },
    continuity: { state: "pending", runId: null } };
  expect(parseApprovalWorkResumption(resumption, scope)).toMatchObject({ work: { id: "work" }, continuity: { state: "pending" } });
  for (const change of [{ scope: { ...scope, actorId: "other" } }, { work: { ...resumption.work, id: "other" } }, { continuity: { state: "ready", runId: "run" } }])
    expect(parseApprovalWorkResumption({ ...resumption, ...change }, scope)).toBeNull();
});

const queueScope = { tenantId: "tenant", workspaceId: "workspace" };
const workspaceRow = { kind: "workspace", issuedAt: "2026-12-04T10:00:00Z", expiresAt: "2026-12-05T10:00:00Z",
  capabilityId: "hubspot.contacts.update", planId: "xpl_queue", risk: "high" };
const work = { grantId: "0".repeat(8) + "-0000-4000-8000-" + "0".repeat(12), planId: "xpl_work", workId: "work-1" };
it("rebuilds the approval queue for the workspace that asked and drops fields it does not define", () => {
  const personal = { kind: "personal_hubspot", issuedAt: workspaceRow.issuedAt, expiresAt: workspaceRow.expiresAt, work, approval_token: "private" };
  expect(parseApprovalQueue({ scope: queueScope, approvals: [{ ...workspaceRow, approval_token: "private" }, personal], truncated: false }, queueScope))
    .toEqual({ approvals: [workspaceRow, { kind: "personal_hubspot", issuedAt: workspaceRow.issuedAt, expiresAt: workspaceRow.expiresAt, work }], truncated: false });
  expect(parseApprovalQueueEntry({ ...personal, work: { ...work, grantId: "not-a-grant" } })).toEqual({ kind: "personal_hubspot", issuedAt: workspaceRow.issuedAt, expiresAt: workspaceRow.expiresAt });
});
it("rejects a queue for another workspace, an oversized page or any malformed row", () => {
  const reply = { scope: queueScope, approvals: [workspaceRow], truncated: true };
  for (const changed of [{ scope: { ...queueScope, workspaceId: "other" } }, { approvals: Array.from({ length: APPROVAL_QUEUE_LIMIT + 1 }, () => workspaceRow) },
    { approvals: [workspaceRow, { ...workspaceRow, expiresAt: "never" }] }, { approvals: [{ ...workspaceRow, kind: "unknown" }] }, { truncated: "no" }])
    expect(parseApprovalQueue({ ...reply, ...changed }, queueScope)).toBeNull();
});
it("rejects a workspace row the host could not link to or display within bounds", () => {
  for (const changed of [{ planId: "plan-1" }, { planId: `xpl_${"a".repeat(151)}` }, { planId: "xpl_a/../b" },
    { capabilityId: " " }, { capabilityId: "c".repeat(241) }, { risk: "" }, { risk: "r".repeat(41) }])
    expect(parseApprovalQueueEntry({ ...workspaceRow, ...changed })).toBeNull();
  expect(parseApprovalQueueEntry({ ...workspaceRow, capabilityId: "c".repeat(240), risk: "r".repeat(40) })).not.toBeNull();
});
it("maps Gateway refusals to the queue state a host renders", () => {
  expect([200, 401, 403, 404, 503].map(approvalQueueStateForStatus)).toEqual([null, "denied", "denied", "unavailable", "unavailable"]);
});
