import { describe, it, expect } from "vitest";
import { reviewFixture } from "./review-fixture";
import { parseApprovalOutcome } from "../../../packages/contracts/src/approval-workflow";

describe("durable pre-dispatch refusal", () => {
  it("survives independent readback, keeps the claim, and rejects a changed receipt", async () => {
    const f = await reviewFixture();
    try {
      expect((await f.decide()).status).toBe(201);
      expect((await f.claim()).status).toBe(200);
      const refusal = { id: "ref_execution-fixture", tenantId: "tenant", workspaceId: "workspace", executionId: "execution-fixture",
        executionPlanId: f.plan.id, governanceDecisionId: f.decision.id, planHash: f.plan.planHash,
        reason: "execution_authority_revoked", refusedAt: new Date().toISOString(), providerDispatched: false, requiresNewPlan: true };
      expect((await f.request("/v1/authority/refusals", refusal)).status).toBe(201);
      expect((await f.request("/v1/authority/refusals", refusal)).status).toBe(201);
      const body = await (await f.outcome()).json();
      expect(body).toMatchObject({ complete: false, execution: { receipt: null, refusal } });
      expect(parseApprovalOutcome(body, { tenantId: "tenant", workspaceId: "workspace", planId: f.plan.id })?.execution?.refusal?.id).toBe(refusal.id);
      expect((await f.claim("second-execution")).status).toBe(409);
      expect((await f.request("/v1/authority/refusals", { ...refusal, reason: "decision_expired" })).status).toBe(409);
      expect((await f.request("/v1/authority/refusals", { ...refusal, workspaceId: "foreign" })).status).toBe(409);
      expect(() => f.raw.exec("DELETE FROM execution_refusals")).toThrow(/immutable/);
      expect(() => f.raw.prepare("INSERT INTO execution_reconciliations VALUES(?,?,?,?,?,?,?,?)")
        .run("r", "tenant", "workspace", "execution-fixture", f.plan.id, "reconciled", "{}", new Date().toISOString())).toThrow(/conflict/);
    } finally { f.raw.close(); }
  });
  it("cannot claim a refusal without a durable execution claim", async () => {
    const f = await reviewFixture();
    try {
      expect((await f.request("/v1/authority/refusals", { id: "ref_missing", tenantId: "tenant", workspaceId: "workspace", executionId: "missing",
        executionPlanId: f.plan.id, governanceDecisionId: f.decision.id, planHash: f.plan.planHash,
        reason: "decision_expired", refusedAt: new Date().toISOString(), providerDispatched: false, requiresNewPlan: true })).status).toBe(409);
    } finally { f.raw.close(); }
  });
});
