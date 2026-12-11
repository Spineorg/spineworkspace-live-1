import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { isPresentableAsComplete, reconcile } from "./reconciliation";
import type { ObservedEffect } from "./reconciliation";
import { buildPromotionEnvelope, projectionInvalidationKeys } from "./promotion";
import { isHealthy } from "./runtime-result";
import { structuredError } from "./runtime-result";
import {
  TENANT,
  emailSendEffects,
  emailSendInput,
  executionContext,
  gmailConnection,
  humanActor,
} from "./fixtures";

const fabric = new CapabilityFabric(
  createCanonicalRegistry(),
  new StaticConnectionLookup([gmailConnection]),
  new StaticPolicySource(policySnapshot(TENANT))
);

async function plan() {
  const result = await fabric.prepareAction({
    intent: { capabilityId: "email.send", input: emailSendInput },
    actor: humanActor,
    context: executionContext,
    expectedEffects: emailSendEffects,
  });
  if (!isHealthy(result)) throw new Error("prepare failed");
  return result.data;
}

const sentEffect: ObservedEffect = {
  kind: "email_message",
  operation: "send",
  targetType: "gmail_message",
  targetId: "msg_1",
  observedAt: "2026-08-19T12:00:05.000Z",
  source: "provider_read_back",
  attributes: { status: "SENT" },
};

describe("provider reconciliation", () => {
  it("reconciles when observed provider reality matches the expected effects", async () => {
    const prepared = await plan();
    const result = reconcile({
      executionId: "exe_1",
      plan: prepared.plan,
      observedEffects: [sentEffect],
    });

    expect(result.state).toBe("reconciled");
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.matched).toBe(true);
    expect(isPresentableAsComplete(result.state)).toBe(true);
  });

  it("does not reconcile when the provider acknowledged but nothing was observed", async () => {
    const prepared = await plan();
    const result = reconcile({
      executionId: "exe_2",
      plan: prepared.plan,
      observedEffects: [],
    });

    expect(result.state).toBe("reconciliation_failed");
    expect(isPresentableAsComplete(result.state)).toBe(false);
  });

  it("flags an assertion mismatch rather than reporting success", async () => {
    const prepared = await plan();
    const result = reconcile({
      executionId: "exe_3",
      plan: prepared.plan,
      observedEffects: [{ ...sentEffect, attributes: { status: "DRAFT" } }],
    });

    expect(result.state).toBe("reconciliation_failed");
    expect(result.matches[0]?.mismatchReasons).toContain("assertion_mismatch:status");
  });

  it("records unexpected provider effects", async () => {
    const prepared = await plan();
    const result = reconcile({
      executionId: "exe_4",
      plan: prepared.plan,
      observedEffects: [
        sentEffect,
        { ...sentEffect, kind: "calendar_event", targetType: "gcal_event" },
      ],
    });

    expect(result.state).toBe("partially_reconciled");
    expect(result.unexpectedEffects).toHaveLength(1);
  });

  it("reports a provider error as a failed reconciliation", async () => {
    const prepared = await plan();
    const result = reconcile({
      executionId: "exe_5",
      plan: prepared.plan,
      observedEffects: [sentEffect],
      providerError: structuredError("provider_rejected", "Gmail rejected the message"),
    });

    expect(result.state).toBe("reconciliation_failed");
    expect(result.error?.code).toBe("provider_rejected");
  });
});

describe("promotion and projection invalidation", () => {
  it("marks a reconciled outcome promotable and carries the full continuity chain", async () => {
    const prepared = await plan();
    const reconciliation = reconcile({
      executionId: "exe_6",
      plan: prepared.plan,
      observedEffects: [sentEffect],
    });

    const envelope = buildPromotionEnvelope({
      plan: prepared.plan,
      decision: prepared.decision,
      reconciliation,
      executionId: "exe_6",
      approvedBy: "act_manager",
      workId: executionContext.workId,
      entityId: executionContext.entityId,
    });

    expect(envelope.promotable).toBe(true);
    expect(envelope.chain.governanceDecisionId).toBe(prepared.decision.id);
    expect(envelope.chain.executionPlanId).toBe(prepared.plan.id);
    expect(envelope.chain.reconciliationId).toBe(reconciliation.id);
    expect(envelope.chain.connectionId).toBe(prepared.plan.connectionId);
    expect(envelope.planHash).toBe(prepared.plan.planHash);
    expect(envelope.approvedBy).toBe("act_manager");
  });

  it("refuses to promote an unreconciled outcome", async () => {
    const prepared = await plan();
    const reconciliation = reconcile({
      executionId: "exe_7",
      plan: prepared.plan,
      observedEffects: [],
    });

    const envelope = buildPromotionEnvelope({
      plan: prepared.plan,
      decision: prepared.decision,
      reconciliation,
      executionId: "exe_7",
    });

    expect(envelope.promotable).toBe(false);
  });

  it("derives the projection keys invalidated by a promoted outcome", async () => {
    const prepared = await plan();
    const reconciliation = reconcile({
      executionId: "exe_8",
      plan: prepared.plan,
      observedEffects: [sentEffect],
    });
    const envelope = buildPromotionEnvelope({
      plan: prepared.plan,
      decision: prepared.decision,
      reconciliation,
      executionId: "exe_8",
      workId: executionContext.workId,
      entityId: executionContext.entityId,
    });

    const keys = projectionInvalidationKeys(envelope);
    expect(keys).toContain(`projection:${TENANT}:work:${executionContext.workId}`);
    expect(keys).toContain(`projection:${TENANT}:entity:${executionContext.entityId}`);
    expect(keys).toContain(`projection:${TENANT}:capability:email.send`);
  });
});
