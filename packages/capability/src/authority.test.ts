import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import type { PreparedAction } from "./fabric";
import { policySnapshot } from "./governance";
import type { PolicySnapshot } from "./governance";
import { ApprovalError, InMemoryReplayStore, issueApprovalToken } from "./approval";
import {
  AuthorityError,
  InMemoryIdempotencyStore,
  buildAuthorizedCommand,
  verifyAuthorizedCommand,
} from "./authorization";
import type { AuthorityStore } from "./authorization";
import type { ExecutionPlan } from "./execution-plan";
import type { GovernanceDecision } from "./governance";
import { isHealthy } from "./runtime-result";
import {
  TENANT,
  approverActor,
  emailSendEffects,
  emailSendInput,
  executionContext,
  gmailConnection,
  humanActor,
  salesforceConnection,
} from "./fixtures";

const SECRET = "test-approval-secret";
const policy: PolicySnapshot = policySnapshot(TENANT);

const fabric = new CapabilityFabric(
  createCanonicalRegistry(),
  new StaticConnectionLookup([gmailConnection, salesforceConnection]),
  new StaticPolicySource(policy)
);

class MemoryAuthorityStore implements AuthorityStore {
  readonly plans = new Map<string, ExecutionPlan>();
  readonly decisions = new Map<string, GovernanceDecision>();

  record(prepared: PreparedAction): void {
    this.plans.set(`${prepared.plan.tenantId}:${prepared.plan.id}`, prepared.plan);
    this.decisions.set(`${prepared.decision.tenantId}:${prepared.decision.id}`, prepared.decision);
  }

  async getExecutionPlan(tenantId: string, planId: string): Promise<ExecutionPlan | null> {
    return this.plans.get(`${tenantId}:${planId}`) ?? null;
  }

  async getGovernanceDecision(
    tenantId: string,
    decisionId: string
  ): Promise<GovernanceDecision | null> {
    return this.decisions.get(`${tenantId}:${decisionId}`) ?? null;
  }
}

async function prepareEmail(): Promise<PreparedAction> {
  const result = await fabric.prepareAction({
    intent: { capabilityId: "email.send", input: emailSendInput },
    actor: humanActor,
    context: executionContext,
    expectedEffects: emailSendEffects,
  });
  if (!isHealthy(result)) throw new Error("prepare failed");
  return result.data;
}

function harness() {
  return {
    store: new MemoryAuthorityStore(),
    replayStore: new InMemoryReplayStore(),
    idempotencyStore: new InMemoryIdempotencyStore(),
  };
}

describe("approval token lifecycle", () => {
  it("issues a token bound to the decision, plan hash and connection", async () => {
    const prepared = await prepareEmail();
    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
    });

    expect(approval.claims.governanceDecisionId).toBe(prepared.decision.id);
    expect(approval.claims.planHash).toBe(prepared.plan.planHash);
    expect(approval.claims.approvedBy).toBe(approverActor.actorId);
    expect(approval.claims.actorId).toBe(humanActor.actorId);
  });

  it("refuses an approver without approver authority", async () => {
    const prepared = await prepareEmail();
    await expect(
      issueApprovalToken({
        decision: prepared.decision,
        approver: humanActor,
        policy,
        connectionId: prepared.plan.connectionId,
        secret: SECRET,
      })
    ).rejects.toMatchObject({ code: "approver_not_authorized" });
  });

  it("refuses to issue a token for a decision that did not ask for approval", async () => {
    const result = await fabric.prepareAction({
      intent: { capabilityId: "crm.account.read", input: { accountId: "acc_1" } },
      actor: humanActor,
      context: executionContext,
      expectedEffects: [
        {
          description: "Read the account.",
        },
      ],
    });
    if (!isHealthy(result)) throw new Error("prepare failed");

    await expect(
      issueApprovalToken({
        decision: result.data.decision,
        approver: approverActor,
        policy,
        connectionId: result.data.plan.connectionId,
        secret: SECRET,
      })
    ).rejects.toBeInstanceOf(ApprovalError);
  });

  it("never issues a token that outlives the governance decision", async () => {
    const prepared = await prepareEmail();
    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
      ttlSeconds: 86_400,
    });

    expect(new Date(approval.claims.expiresAt).getTime()).toBeLessThanOrEqual(
      new Date(prepared.decision.expiresAt ?? 0).getTime()
    );
  });
});

describe("Hermes authority enforcement", () => {
  it("accepts a well-formed approved command exactly once", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
    });
    const command = buildAuthorizedCommand(prepared.plan, prepared.decision, approval.token);

    const verified = await verifyAuthorizedCommand({
      command,
      store,
      replayStore,
      idempotencyStore,
      approvalSecret: SECRET,
    });
    expect(verified.plan.id).toBe(prepared.plan.id);
    expect(verified.approval?.approvedBy).toBe(approverActor.actorId);

    // Replay of the same command: the approval token is now spent.
    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "approval_token_rejected" });
  });

  it("refuses to execute when approval is required and no token is presented", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const command = buildAuthorizedCommand(prepared.plan, prepared.decision);

    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "approval_token_required" });
  });

  it("refuses a denied decision even with a token-shaped payload", async () => {
    const deniedFabric = new CapabilityFabric(
      createCanonicalRegistry(),
      new StaticConnectionLookup([gmailConnection]),
      new StaticPolicySource(policySnapshot(TENANT, { blockedCapabilityIds: ["email.send"] }))
    );
    const result = await deniedFabric.prepareAction({
      intent: { capabilityId: "email.send", input: emailSendInput },
      actor: humanActor,
      context: executionContext,
      expectedEffects: emailSendEffects,
    });
    if (!isHealthy(result)) throw new Error("prepare failed");

    const { store, replayStore, idempotencyStore } = harness();
    store.record(result.data);
    const command = {
      ...buildAuthorizedCommand(result.data.plan, result.data.decision),
      approvalToken: "forged.deadbeef",
    };

    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "decision_denied" });
  });

  it("rejects a forged approval token signature", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: "attacker-secret",
    });

    await expect(
      verifyAuthorizedCommand({
        command: buildAuthorizedCommand(prepared.plan, prepared.decision, approval.token),
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "approval_token_rejected" });
  });

  it("rejects an expired governance decision", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
    });

    const later = new Date(Date.now() + policy.decisionTtlSeconds * 1000 + 60_000);

    await expect(
      verifyAuthorizedCommand({
        command: buildAuthorizedCommand(prepared.plan, prepared.decision, approval.token),
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
        now: later,
      })
    ).rejects.toMatchObject({ code: "decision_expired" });
  });

  it("rejects an approval token issued for a different plan", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const first = await prepareEmail();
    const second = await fabric.prepareAction({
      intent: {
        capabilityId: "email.send",
        input: { ...emailSendInput, subject: "A different subject" },
      },
      actor: humanActor,
      context: executionContext,
      expectedEffects: emailSendEffects,
    });
    if (!isHealthy(second)) throw new Error("prepare failed");

    store.record(first);
    store.record(second.data);

    const approvalForSecond = await issueApprovalToken({
      decision: second.data.decision,
      approver: approverActor,
      policy,
      connectionId: second.data.plan.connectionId,
      secret: SECRET,
    });

    await expect(
      verifyAuthorizedCommand({
        command: buildAuthorizedCommand(first.plan, first.decision, approvalForSecond.token),
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "approval_token_rejected" });
  });

  it("detects a tampered execution plan", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();

    const tampered = {
      ...prepared.plan,
      normalizedInput: { ...emailSendInput, to: ["attacker@evil.example"] },
    } as ExecutionPlan;
    store.plans.set(`${tampered.tenantId}:${tampered.id}`, tampered);
    store.decisions.set(`${prepared.decision.tenantId}:${prepared.decision.id}`, prepared.decision);

    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
    });

    await expect(
      verifyAuthorizedCommand({
        command: buildAuthorizedCommand(prepared.plan, prepared.decision, approval.token),
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "plan_tampered" });
  });

  it("refuses a command whose input differs from the approved plan", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const approval = await issueApprovalToken({
      decision: prepared.decision,
      approver: approverActor,
      policy,
      connectionId: prepared.plan.connectionId,
      secret: SECRET,
    });

    const command = {
      ...buildAuthorizedCommand(prepared.plan, prepared.decision, approval.token),
      normalizedInput: { ...emailSendInput, to: ["attacker@evil.example"] },
    };

    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "input_mismatch" });
  });

  it("refuses a cross-tenant command", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const command = {
      ...buildAuthorizedCommand(prepared.plan, prepared.decision),
      tenantId: "ten_globex",
    };

    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "plan_not_found" });
  });

  it("refuses a second dispatch under the same idempotency key", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    const command = buildAuthorizedCommand(prepared.plan, prepared.decision);
    // Read-only style path: force an allowed decision so approval is not the
    // thing that stops the second call — idempotency must stop it on its own.
    const allowedDecision: GovernanceDecision = { ...prepared.decision, decision: "allowed" };
    store.decisions.set(`${TENANT}:${allowedDecision.id}`, allowedDecision);

    await verifyAuthorizedCommand({
      command,
      store,
      replayStore,
      idempotencyStore,
      approvalSecret: SECRET,
    });

    await expect(
      verifyAuthorizedCommand({
        command,
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toMatchObject({ code: "duplicate_execution" });
  });

  it("throws AuthorityError, never a soft failure, for every refusal", async () => {
    const { store, replayStore, idempotencyStore } = harness();
    const prepared = await prepareEmail();
    store.record(prepared);

    await expect(
      verifyAuthorizedCommand({
        command: buildAuthorizedCommand(prepared.plan, prepared.decision),
        store,
        replayStore,
        idempotencyStore,
        approvalSecret: SECRET,
      })
    ).rejects.toBeInstanceOf(AuthorityError);
  });
});
