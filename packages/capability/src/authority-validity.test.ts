import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { createCanonicalRegistry } from "./catalog";
import { policySnapshot, type GovernanceDecision } from "./governance";
import { issueApprovalToken, verifyApprovalToken } from "./approval";
import { buildAuthorizedCommand } from "./authorization";
import { executeGoverned, ProviderAdapterRegistry } from "./execution";
import { isHealthy } from "./runtime-result";
import {
  humanActor,
  approverActor,
  gmailConnection,
  salesforceConnection,
  emailSendInput,
  emailSendEffects,
  executionContext,
  TENANT,
} from "./fixtures";
const SECRET = "local-only-authority-validity";
afterEach(() => vi.useRealTimers());
async function fixture(read = false) {
  const policy = policySnapshot(TENANT);
  const fabric = new CapabilityFabric(
    createCanonicalRegistry(),
    new StaticConnectionLookup([gmailConnection, salesforceConnection]),
    new StaticPolicySource(policy)
  );
  const prepared = await fabric.prepareAction({
    actor: humanActor,
    intent: read
      ? { capabilityId: "crm.account.read", input: { accountId: "acc_1" } }
      : { capabilityId: "email.send", input: emailSendInput },
    context: executionContext,
    expectedEffects: read ? [{ targetId: "acc_1", description: "Read account" }] : emailSendEffects,
  });
  if (!isHealthy(prepared)) throw new Error("Fixture preparation failed");
  const { plan, decision } = prepared.data;
  const dispatch = vi.fn(async () => ({ acknowledged: true })),
    observe = vi.fn(async () => []);
  const adapters = new ProviderAdapterRegistry();
  adapters.register({ toolCapabilityId: plan.toolCapabilityId, dispatch, observe });
  const consume = vi.fn(async () => true),
    claim = vi.fn(async () => true);
  const approval = read
    ? undefined
    : await issueApprovalToken({
        decision,
        approver: approverActor,
        policy,
        connectionId: plan.connectionId,
        secret: SECRET,
        ttlSeconds: 60,
      });
  const input = {
    command: buildAuthorizedCommand(plan, decision, approval?.token),
    store: { getExecutionPlan: async () => plan, getGovernanceDecision: async () => decision },
    replayStore: { consume },
    idempotencyStore: { claim, lookup: async () => null },
    approvalSecret: SECRET,
    adapters,
  };
  return { plan, decision, approval, input, dispatch, consume, claim };
}
describe("authority records fail closed at execution", () => {
  it.each(["ALLOW", "", null, 17])(
    "rejects unsupported persisted decision outcome %j before dispatch",
    async (value) => {
      const f = await fixture();
      const malformed = { ...f.decision, decision: value } as unknown as GovernanceDecision;
      await expect(
        executeGoverned({
          ...f.input,
          store: { ...f.input.store, getGovernanceDecision: async () => malformed },
        })
      ).rejects.toMatchObject({ code: "decision_blocked" });
      expect(f.dispatch).not.toHaveBeenCalled();
      expect(f.consume).not.toHaveBeenCalled();
      expect(f.claim).not.toHaveBeenCalled();
    }
  );
  it.each(["not-a-date", "2026-99-99", ""])(
    "rejects malformed persisted decision expiry %j",
    async (expiresAt) => {
      const f = await fixture();
      await expect(
        executeGoverned({
          ...f.input,
          store: {
            ...f.input.store,
            getGovernanceDecision: async () => ({ ...f.decision, expiresAt }),
          },
        })
      ).rejects.toMatchObject({ code: "decision_expired" });
      expect(f.dispatch).not.toHaveBeenCalled();
      expect(f.consume).not.toHaveBeenCalled();
    }
  );
  it("rejects a correctly signed token with an invalid expiry without consuming it", async () => {
    const f = await fixture();
    const claims = { ...f.approval!.claims, expiresAt: "not-a-date" };
    const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const token = `${encoded}.${createHmac("sha256", SECRET).update(encoded).digest("hex")}`;
    await expect(
      verifyApprovalToken({
        token,
        secret: SECRET,
        decision: f.decision,
        planHash: f.plan.planHash,
        connectionId: f.plan.connectionId,
        replayStore: { consume: f.consume },
      })
    ).rejects.toMatchObject({ code: "token_expired" });
    expect(f.consume).not.toHaveBeenCalled();
  });
  it("does not consume or dispatch approval that expires during S5", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const f = await fixture();
    await expect(
      executeGoverned({
        ...f.input,
        s5Preflight: async () => {
          vi.setSystemTime(start + 61_000);
        },
      })
    ).rejects.toMatchObject({
      code: "approval_token_rejected",
      detail: { approvalFailure: "token_expired" },
    });
    expect(f.consume).not.toHaveBeenCalled();
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("does not dispatch a read decision that expires during S5", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const f = await fixture(true);
    await expect(
      executeGoverned({
        ...f.input,
        s5Preflight: async () => {
          vi.setSystemTime(start + 901_000);
        },
      })
    ).rejects.toMatchObject({ code: "decision_expired" });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.dispatch).not.toHaveBeenCalled();
  });
});

it.each([false, true])("does not dispatch when %s read decision/token expires during the durable claim", async read => {
  vi.useFakeTimers();
  const start = Date.now();
  const f = await fixture(read);
  f.claim.mockImplementation(async () => { vi.setSystemTime(start + (read ? 901_000 : 61_000)); return true; });
  await expect(executeGoverned(f.input)).rejects.toMatchObject({code: read ? "decision_expired" : "approval_token_rejected"});
  expect(f.dispatch).not.toHaveBeenCalled();
});
