import { describe, expect, it } from "vitest";

import { createExecutionPlan, verifyPlanIntegrity } from "./execution-plan";
import type {
  CapabilityRouteDescriptor,
  ConnectionBinding,
  ResolvedCapability,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import { TENANT, WORKSPACE, executionContext, humanActor } from "./fixtures";

const semantic: SemanticCapability = Object.freeze({
  id: "crm.account.update",
  domain: "crm",
  name: "account.update",
  description: "Update a CRM account record.",
  inputSchema: { type: "object", properties: {} } as const,
});

const tool: ToolCapability = Object.freeze({
  id: "salesforce.account.update@3",
  capabilityId: "crm.account.update",
  provider: "salesforce",
  version: "3",
  connectionType: "salesforce",
  operation: "account.update",
  inputSchema: { type: "object", properties: {} } as const,
  riskClass: "medium",
  reversibility: "reversible",
  effectSignature: { kind: "mutation", operation: "update", targetType: "crm.account" } as const,
  scopes: ["crm:write"] as const,
  enabled: true,
});

const resolved: ResolvedCapability = Object.freeze({
  semanticCapability: semantic,
  toolCapability: tool,
  connectionId: "con_sf_acme",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
});

function fixedPlanInput() {
  return {
    resolved,
    actor: humanActor,
    context: executionContext,
    normalizedInput: { account_id: "acc_1", stage: "closed" },
    expectedEffects: [{ targetId: "acc_1", description: "stage updated" }],
    idempotencyKey: "idem_fixed_plan_001",
    planId: "xpl_fixed_0001",
    createdAt: "2026-09-11T00:00:00.000Z",
  } as const;
}

describe("planHash regression (additive federation fields must not touch the immutable plan)", () => {
  it("produces a stable, pinned planHash for a fixed input", async () => {
    const plan = await createExecutionPlan(fixedPlanInput());
    // Actor identity class is deliberately bound by S5 (2026-10-27).
    // Pinned expected hash: if this changes, the additive fields altered the
    // immutable plan body and broke the approval binding. The continuity
    // anchors (workId/entityId) are part of the hashed body — they bind the
    // approved plan to the work item and entity that motivated it.
    expect(plan.planHash).toBe("3f68b4dbd6d2d28ce55814ad7db0d402fa75363fe29d49193ebd221cf3c2c735");
    expect(await verifyPlanIntegrity(plan)).toBe(true);
  });

  it("binds identity class so a delegated actor cannot become a human after approval", async () => {
    const plan = await createExecutionPlan(fixedPlanInput());
    expect(plan.actorType).toBe("human");
    expect(await verifyPlanIntegrity({ ...plan, actorType: "agent" })).toBe(false);
    const delegated = await createExecutionPlan({ ...fixedPlanInput(), actor: { ...humanActor, actorType: "agent" } });
    expect(delegated.planHash).not.toBe(plan.planHash);
  });

  it("is deterministic across two builds of the same fixed input", async () => {
    const a = await createExecutionPlan(fixedPlanInput());
    const b = await createExecutionPlan(fixedPlanInput());
    expect(a.planHash).toBe(b.planHash);
  });

  it("does not stamp transport onto the plan even when the tool carries one", async () => {
    const federatedTool: ToolCapability = Object.freeze({ ...tool, transport: "mcp" });
    const federatedResolved: ResolvedCapability = Object.freeze({
      ...resolved,
      toolCapability: federatedTool,
    });
    const plan = await createExecutionPlan({ ...fixedPlanInput(), resolved: federatedResolved });
    expect((plan as unknown as Record<string, unknown>).transport).toBeUndefined();
    // Same input except the descriptive transport → identical planHash.
    expect(plan.planHash).toBe("3f68b4dbd6d2d28ce55814ad7db0d402fa75363fe29d49193ebd221cf3c2c735");
  });
});

describe("federation runtime types compile and round-trip", () => {
  it("constructs a runtime ConnectionBinding with the 09 §4/§5 lifecycle fields", () => {
    const binding: ConnectionBinding = {
      id: "cnb_runtime_1",
      tenantId: TENANT,
      workspaceId: WORKSPACE,
      host: "salesforce.example",
      provider: "salesforce",
      transport: "host_api",
      authorizationStatus: "active",
      grantedScopes: ["crm:write"],
      discoveredAt: "2026-09-11T00:00:00.000Z",
      expiresAt: "2026-12-11T00:00:00.000Z",
      capabilityVersion: "3",
      health: "healthy",
      policyRefs: ["pol_crm_write"],
    };
    const round = JSON.parse(JSON.stringify(binding)) as ConnectionBinding;
    expect(round).toEqual(binding);
    expect(round.transport).toBe("host_api");
    expect(round.authorizationStatus).toBe("active");
  });

  it("constructs a CapabilityRouteDescriptor distinct from the frozen route union", () => {
    const descriptor: CapabilityRouteDescriptor = {
      capabilityId: "crm.account.update",
      connectionBindingId: "cnb_runtime_1",
      routeId: "rte_1",
      toolOrActionName: "account.update",
      transport: "host_api",
      riskClass: "external_write",
      requiresApproval: true,
      allowedRoles: ["Manager"],
      allowedTaskTypes: ["renewal"],
      estimatedCost: "0.01",
      latencyClass: "standard",
    };
    const round = JSON.parse(JSON.stringify(descriptor)) as CapabilityRouteDescriptor;
    expect(round).toEqual(descriptor);
    expect(round.riskClass).toBe("external_write");
  });
});
