import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { isHealthy } from "./runtime-result";
import type { Connection } from "./contracts";
import type { PreparedAction } from "./fabric";
import {
  TENANT,
  WORKSPACE,
  approverActor,
  emailSendEffects,
  emailSendInput,
  executionContext,
  gmailConnection,
  humanActor,
  salesforceConnection,
  twinActor,
} from "./fixtures";

const registry = createCanonicalRegistry();

function fabricWith(
  connections: Connection[],
  policyOverrides: Parameters<typeof policySnapshot>[1] = {}
) {
  return new CapabilityFabric(
    registry,
    new StaticConnectionLookup(connections),
    new StaticPolicySource(policySnapshot(TENANT, policyOverrides))
  );
}

async function prepareEmail(fabric: CapabilityFabric, actor = humanActor): Promise<PreparedAction> {
  const result = await fabric.prepareAction({
    intent: { capabilityId: "email.send", input: emailSendInput },
    actor,
    context: executionContext,
    expectedEffects: emailSendEffects,
  });
  if (!isHealthy(result)) {
    throw new Error(`prepareAction failed: ${JSON.stringify(result)}`);
  }
  return result.data;
}

describe("governance decision engine", () => {
  it("requires approval for a mutating capability", async () => {
    const { decision } = await prepareEmail(fabricWith([gmailConnection]));

    expect(decision.decision).toBe("approval_required");
    expect(decision.reasonCodes).toContain("risk_class_requires_approval");
    expect(decision.expiresAt).toBeDefined();
  });

  it("allows a read-only capability without approval", async () => {
    const fabric = fabricWith([salesforceConnection]);
    const result = await fabric.prepareAction({
      intent: { capabilityId: "crm.account.read", input: { accountId: "acc_1" } },
      actor: humanActor,
      context: executionContext,
      expectedEffects: [
        {
          targetId: "acc_1",
          description: "Read the account record.",
        },
      ],
    });

    expect(isHealthy(result)).toBe(true);
    if (!isHealthy(result)) return;
    expect(result.data.decision.decision).toBe("allowed");
    expect(result.data.decision.reasonCodes).toEqual(["read_only_capability"]);
  });

  it("denies a capability the tenant policy forbids", async () => {
    const fabric = fabricWith([gmailConnection], { blockedCapabilityIds: ["email.send"] });
    const { decision } = await prepareEmail(fabric);

    expect(decision.decision).toBe("denied");
    expect(decision.reasonCodes).toContain("capability_blocked_by_policy");
    expect(decision.expiresAt).toBeUndefined();
  });

  it("blocks when the actor lacks the required permission", async () => {
    const fabric = fabricWith([gmailConnection], {
      requiredPermissions: ["capability.execute.email"],
    });
    const { decision } = await prepareEmail(fabric);

    expect(decision.decision).toBe("blocked");
    expect(decision.reasonCodes).toContain("actor_missing_permission");
  });

  it("never lets a Twin carry its own authority to mutate", async () => {
    const { decision } = await prepareEmail(fabricWith([gmailConnection]), twinActor);

    expect(decision.decision).toBe("approval_required");
    expect(decision.reasonCodes).toContain("non_human_actor_requires_human_approval");
  });

  it("resolves to exactly one outcome and is deterministic", async () => {
    const fabric = fabricWith([gmailConnection]);
    const now = new Date("2026-08-19T12:00:00.000Z");

    const runs = await Promise.all(
      [0, 1, 2].map(async () => {
        const result = await fabric.prepareAction({
          intent: { capabilityId: "email.send", input: emailSendInput },
          actor: humanActor,
          context: executionContext,
          expectedEffects: emailSendEffects,
          idempotencyKey: "idem_fixed",
          now,
        });
        if (!isHealthy(result)) throw new Error("prepare failed");
        return result.data.decision;
      })
    );

    const [first, ...rest] = runs;
    for (const decision of rest) {
      expect(decision.decision).toBe(first.decision);
      expect(decision.reasonCodes).toEqual(first.reasonCodes);
      expect(decision.planHash).toBe(first.planHash);
      expect(decision.id).toBe(first.id);
    }
    expect(["allowed", "denied", "approval_required", "bounded_delegation", "blocked"]).toContain(
      first.decision
    );
  });

  it("carries the policy snapshot and evidence requirements on the decision", async () => {
    const { decision } = await prepareEmail(fabricWith([gmailConnection]));

    expect(decision.policySnapshotId).toBe(`pol_${TENANT}_v1`);
    expect(decision.evidenceRequirements).toContain("expected_effects");
    expect(decision.tenantId).toBe(TENANT);
    expect(decision.workspaceId).toBe(WORKSPACE);
  });

  it("denies a critical risk class when policy forbids it outright", async () => {
    const stripe: Connection = {
      ...salesforceConnection,
      id: "con_stripe_acme",
      connectorId: "cnr_stripe",
      connectionType: "stripe",
      provider: "stripe",
      grantedScopes: ["refunds:write"],
    };
    const fabric = fabricWith([stripe], { blockedRiskThreshold: "high" });
    const result = await fabric.prepareAction({
      intent: {
        capabilityId: "finance.refund.issue",
        input: { transactionId: "txn_1", amountMinor: 2500, currency: "USD" },
      },
      actor: approverActor,
      context: executionContext,
      expectedEffects: [
        {
          description: "Issue the refund.",
        },
      ],
    });

    expect(isHealthy(result)).toBe(true);
    if (!isHealthy(result)) return;
    expect(result.data.decision.decision).toBe("denied");
    expect(result.data.decision.reasonCodes).toContain("risk_class_blocked_by_policy");
  });

  it("grants bounded delegation only when policy explicitly delegates to a non-human actor", async () => {
    const delegated = fabricWith([gmailConnection], { delegatedCapabilityIds: ["email.send"] });
    const { decision } = await prepareEmail(delegated, twinActor);

    expect(decision.decision).toBe("bounded_delegation");
    expect(decision.reasonCodes).toContain("bounded_delegation_by_policy");
    expect(decision.reasonCodes).not.toContain("non_human_actor_requires_human_approval");
    expect(decision.expiresAt).toBeDefined();
  });

  it("still denies an explicitly forbidden capability even when delegated", async () => {
    const fabric = fabricWith([gmailConnection], {
      blockedCapabilityIds: ["email.send"],
      delegatedCapabilityIds: ["email.send"],
    });
    const { decision } = await prepareEmail(fabric, twinActor);

    expect(decision.decision).toBe("denied");
    expect(decision.reasonCodes).toContain("capability_blocked_by_policy");
  });
});

describe("contextual capability surface", () => {
  it("reports policy state, provider backing and connection health per capability", async () => {
    const fabric = fabricWith([gmailConnection, salesforceConnection]);
    const surface = await fabric.describeAvailableActions(humanActor);

    const send = surface.find((item) => item.capabilityId === "email.send");
    expect(send?.policyState).toBe("approval_required");
    expect(send?.providerBacking).toBe("gmail");
    expect(send?.connectionHealth).toBe("healthy");
    expect(send?.reversibility).toBe("irreversible");

    const read = surface.find((item) => item.capabilityId === "crm.account.read");
    expect(read?.policyState).toBe("available");

    const refund = surface.find((item) => item.capabilityId === "finance.refund.issue");
    expect(refund?.policyState).toBe("unavailable");
    expect(refund?.reason).toBe("no_connection");
  });
});
