/**
 * S5 — governed connector/agent authority at the real Governance → Hermes gate.
 *
 * These tests use the canonical policy evaluator, immutable execution plan,
 * binding authority, and verifyAuthorizedCommand. The tiny AuthorityStore below
 * only supplies the persisted plan/decision; it does not mock authorization.
 * They do not claim provider-side execution or deployment verification.
 */
import { describe, expect, it } from "vitest";

import { InMemoryReplayStore } from "./approval";
import {
  buildAuthorizedCommand,
  InMemoryIdempotencyStore,
  verifyAuthorizedCommand,
} from "./authorization";
import type { ExecutionBindingAuthority } from "./binding-authority";
import { createCanonicalRegistry } from "./catalog";
import type { ActorContext, ResolvedCapability } from "./contracts";
import { createExecutionPlan } from "./execution-plan";
import {
  TENANT,
  WORKSPACE,
  emailSendEffects,
  emailSendInput,
  executionContext,
} from "./fixtures";
import {
  evaluate,
  policySnapshot,
  type GovernanceDecision,
  type PolicySnapshot,
} from "./governance";
import type { ExecutionPlan } from "./execution-plan";

const NOW = new Date("2026-10-13T08:00:00.000Z");
const registry = createCanonicalRegistry();
const semantic = registry.getSemantic("email.send");
const tool = registry.getTool("gmail.email.send@2");
if (!semantic || !tool) throw new Error("S5 needs canonical email.send fixtures");

const binding: ExecutionBindingAuthority = {
  kind: "host_binding",
  id: "cnb_s5_gmail",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  grantedScopes: tool.scopes,
  authorizationStatus: "active",
  health: "healthy",
};

const resolved: ResolvedCapability = {
  semanticCapability: semantic,
  toolCapability: tool,
  connectionId: binding.id,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
};

const agent: ActorContext = {
  actorId: "agent_s5_sales",
  actorType: "agent",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  roles: ["Agent"],
  permissions: ["capability.execute"],
};

async function decide(
  actor: ActorContext,
  selectedBinding: ExecutionBindingAuthority,
  policy: PolicySnapshot
): Promise<{ plan: ExecutionPlan; decision: GovernanceDecision }> {
  const plan = await createExecutionPlan({
    resolved,
    actor,
    context: executionContext,
    normalizedInput: emailSendInput,
    expectedEffects: emailSendEffects,
    idempotencyKey: "s5:governed-email-send",
    createdAt: NOW.toISOString(),
  });
  const decision = await evaluate({
    actor,
    resolved,
    binding: selectedBinding,
    plan,
    policy,
    context: executionContext,
    now: NOW,
  });
  return { plan, decision };
}

function hermesPreDispatch(plan: ExecutionPlan, decision: GovernanceDecision) {
  return verifyAuthorizedCommand({
    command: buildAuthorizedCommand(plan, decision),
    store: {
      async getExecutionPlan(tenantId, planId) {
        return tenantId === TENANT && planId === plan.id ? plan : null;
      },
      async getGovernanceDecision(tenantId, decisionId) {
        return tenantId === TENANT && decisionId === decision.id ? decision : null;
      },
    },
    replayStore: new InMemoryReplayStore(),
    idempotencyStore: new InMemoryIdempotencyStore(),
    approvalSecret: "s5-test-only-not-a-production-secret",
    executionId: "exe_s5_001",
    now: NOW,
  });
}

describe("S5: real Governance → Hermes authorization boundary", () => {
  it("revoked connector binding stays blocked even if a command reaches Hermes", async () => {
    const { plan, decision } = await decide(
      agent,
      { ...binding, authorizationStatus: "revoked" } as ExecutionBindingAuthority,
      policySnapshot(TENANT, { delegatedCapabilityIds: ["email.send"] })
    );

    expect(decision.decision).toBe("blocked");
    expect(decision.reasonCodes).toContain("host_authorization_revoked");
    await expect(hermesPreDispatch(plan, decision)).rejects.toMatchObject({
      code: "decision_blocked",
    });
  });

  it("delegation policy cannot override missing agent permissions", async () => {
    const { plan, decision } = await decide(
      agent,
      binding,
      policySnapshot(TENANT, {
        delegatedCapabilityIds: ["email.send"],
        requiredPermissions: ["email.send.execute"],
      })
    );

    expect(decision.decision).toBe("blocked");
    expect(decision.reasonCodes).toContain("actor_missing_permission");
    await expect(hermesPreDispatch(plan, decision)).rejects.toMatchObject({
      code: "decision_blocked",
    });
  });

  it("valid in-scope agent passes Governance and Hermes pre-dispatch without human bypass", async () => {
    const { plan, decision } = await decide(
      agent,
      binding,
      policySnapshot(TENANT, {
        delegatedCapabilityIds: ["email.send"],
        requiredPermissions: ["capability.execute"],
      })
    );

    expect(decision.decision).toBe("bounded_delegation");
    expect(decision.reasonCodes).toContain("bounded_delegation_by_policy");
    const authority = await hermesPreDispatch(plan, decision);
    expect(authority.plan.planHash).toBe(plan.planHash);
    expect(authority.decision.actorId).toBe(agent.actorId);
    expect(authority.executionId).toBe("exe_s5_001");
    // This proves authorization to dispatch, NOT provider execution/readback.
  });
});
