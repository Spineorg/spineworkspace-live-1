import { describe, expect, it } from "vitest";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { createCanonicalRegistry } from "./catalog";
import { policySnapshot, hashPolicySnapshot } from "./governance";
import { issueApprovalToken } from "./approval";
import { isHealthy } from "./runtime-result";
import {
  humanActor,
  approverActor,
  gmailConnection,
  emailSendInput,
  emailSendEffects,
  executionContext,
  TENANT,
} from "./fixtures";
async function fixture() {
  const policy = policySnapshot(TENANT);
  const fabric = new CapabilityFabric(
    createCanonicalRegistry(),
    new StaticConnectionLookup([gmailConnection]),
    new StaticPolicySource(policy)
  );
  const prepared = await fabric.prepareAction({
    actor: humanActor,
    intent: { capabilityId: "email.send", input: emailSendInput },
    context: executionContext,
    expectedEffects: emailSendEffects,
  });
  if (!isHealthy(prepared)) throw new Error("Fixture preparation failed");
  return {
    policy,
    decision: prepared.data.decision,
    connectionId: prepared.data.plan.connectionId,
    approver: approverActor,
    secret: "local-test-secret",
  };
}
describe("policy content bound to approved decisions", () => {
  it("stamps canonical policy content onto decisions", async () => {
    const f = await fixture();
    expect(f.decision.policySnapshotHash).toBe(await hashPolicySnapshot(f.policy));
    expect(f.decision.policySnapshotHash).toMatch(/^[0-9a-f]{64}$/);
    await expect(issueApprovalToken(f)).resolves.toHaveProperty("token");
  });
  it.each([
    { decisionTtlSeconds: 1 },
    { evidenceRequirements: ["new-proof"] },
    { requiredPermissions: ["new-permission"] },
  ])("refuses same-ID changed policy at approval: %j", async (change) => {
    const f = await fixture();
    const changed = { ...f.policy, ...change };
    expect(changed.id).toBe(f.decision.policySnapshotId);
    await expect(issueApprovalToken({ ...f, policy: changed })).rejects.toMatchObject({
      code: "policy_changed",
    });
  });
  it("requires legacy decisions to be prepared again", async () => {
    const f = await fixture();
    const { policySnapshotHash: _, ...legacy } = f.decision;
    await expect(issueApprovalToken({ ...f, decision: legacy })).rejects.toMatchObject({
      code: "policy_changed",
    });
  });
  it("canonical hashing ignores object property order", async () => {
    const f = await fixture();
    const reversed = Object.fromEntries(Object.entries(f.policy).reverse());
    expect(await hashPolicySnapshot(reversed as typeof f.policy)).toBe(
      f.decision.policySnapshotHash
    );
  });
});
