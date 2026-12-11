import { describe, expect, it } from "vitest";

import {
  ADAPTATION_LAYERS,
  ADAPTIVE_AUTHORITIES,
  ADAPTIVE_POLICY_CONSUMERS,
  AGENT_PERFORMANCE_FIELDS,
  FIRST_CAPABILITY_RANKER,
  LEARNING_ARCHITECTURE_PHRASE,
  LEARNING_TARGETS,
  MODEL_PROMOTION_PATH,
  PROHIBITED_LEARNING_WRITES,
  VERIFIED_SIGNAL_PATH,
  agentPerformanceTrains,
  learnedRouteOrder,
  learningWriteDisposition,
  neuralWeightUpdateAllowed,
  orderedAuthorizedSections,
  recommendationMayExecute,
  sessionStatisticAllowed,
  tenantAdaptersStaySeparate,
  trainingExampleAccepted,
  type AgentPerformanceObservation,
} from "./learning-fabric";

const observation = (
  patch: Partial<AgentPerformanceObservation> = {}
): AgentPerformanceObservation => ({
  tenantId: "tenant-a",
  accountId: "account-1",
  agentId: "agent-a",
  taskType: "renewal-analysis",
  capability: "crm.account.update",
  model: "model-x",
  tools: ["crm", "support"],
  route: "host-native",
  cost: 1,
  latencyMs: 40,
  success: true,
  humanCorrectionCount: 0,
  reconciled: true,
  businessOutcome: "accepted",
  ...patch,
});

describe("learning fabric contract", () => {
  it("keeps truth, permission, capability, and usefulness as four authorities", () => {
    expect(LEARNING_ARCHITECTURE_PHRASE).toContain("Governance decides what may change");
    expect(ADAPTIVE_AUTHORITIES).toEqual({
      spine: "what-is-true",
      governance: "what-is-allowed",
      capabilityFabric: "what-can-be-done",
      adaptiveModels: "what-is-likely-useful",
    });
    expect(ADAPTIVE_POLICY_CONSUMERS).toContain("capability-fabric");
    expect(ADAPTIVE_POLICY_CONSUMERS).toContain("omniroute");
  });

  it("accepts a training example only after reconciliation", () => {
    expect(VERIFIED_SIGNAL_PATH).toEqual([
      "execution",
      "readback",
      "reconciliation",
      "verified-outcome",
      "training-signal",
    ]);
    expect(trainingExampleAccepted({ reconciled: true, source: "verified-outcome" })).toBe(true);
    expect(trainingExampleAccepted({ reconciled: false, source: "verified-outcome" })).toBe(false);
    expect(trainingExampleAccepted({ reconciled: true, source: "agent-scratchpad" })).toBe(false);
    expect(trainingExampleAccepted({ reconciled: true, source: "raw-provider-response" })).toBe(
      false
    );
    expect(trainingExampleAccepted({ reconciled: true, source: "unreconciled-action" })).toBe(
      false
    );
    expect(trainingExampleAccepted({ reconciled: true, source: "" })).toBe(false);
    expect(trainingExampleAccepted({ reconciled: true, source: "execution" })).toBe(false);
    expect(trainingExampleAccepted({ reconciled: true, source: "training-signal" })).toBe(false);
    expect(trainingExampleAccepted({ reconciled: true, source: "unknown-feed" })).toBe(false);
  });

  it("ranks eligible authorized routes and leaves the resolver order when evidence is absent", () => {
    expect(FIRST_CAPABILITY_RANKER).toBe("contextual-bandit");
    expect(LEARNING_TARGETS[0]).toBe("context-retrieval");
    const eligible = ["host-native", "managed-hubspot", "mcp-tool"];
    expect(learnedRouteOrder({ eligibleAuthorized: eligible, learnedOrder: null })).toEqual(
      eligible
    );
    expect(
      learnedRouteOrder({
        eligibleAuthorized: eligible,
        learnedOrder: ["mcp-tool", "denied-salesforce", "host-native"],
      })
    ).toEqual(["mcp-tool", "host-native", "managed-hubspot"]);
  });

  it("keeps a high recommendation score from executing", () => {
    expect(recommendationMayExecute({ governanceApproved: false })).toBe(false);
    expect(recommendationMayExecute({ governanceApproved: true })).toBe(true);
  });

  it("reorders authorized projection sections and hides the rest", () => {
    const sections = [
      { id: "renewal-risk", authorized: true },
      { id: "payroll", authorized: false },
      { id: "usage", authorized: true },
    ];
    expect(orderedAuthorizedSections(sections, ["payroll", "usage"])).toEqual([
      { id: "usage", authorized: true },
      { id: "renewal-risk", authorized: true },
    ]);
  });

  it("refuses a direct write to permissions, policies, bindings, and canonical records", () => {
    for (const target of PROHIBITED_LEARNING_WRITES) {
      expect(learningWriteDisposition({ target, governanceApproved: false })).toBe(
        "awaiting-governance"
      );
      expect(learningWriteDisposition({ target, governanceApproved: true })).toBe(
        "ready-for-governed-workflow"
      );
    }
    expect(learningWriteDisposition({ target: "ranking-weight", governanceApproved: true })).toBe(
      "refused"
    );
  });

  it("updates session statistics immediately and neural weights only on the governed path", () => {
    expect(sessionStatisticAllowed("fast")).toBe(true);
    expect(sessionStatisticAllowed("medium")).toBe(false);
    expect(
      neuralWeightUpdateAllowed({ speed: "fast", promotionPath: [...MODEL_PROMOTION_PATH] })
    ).toBe(false);
    expect(
      neuralWeightUpdateAllowed({
        speed: "slow",
        promotionPath: ["offline-training", "deployment"],
      })
    ).toBe(false);
    expect(
      neuralWeightUpdateAllowed({
        speed: "medium",
        promotionPath: ["offline-training", "shadow-test", "governance-approval", "deployment"],
      })
    ).toBe(true);
  });

  it("keeps tenant adapters off the global model and off other tenants", () => {
    expect(ADAPTATION_LAYERS).toEqual([
      "base-model",
      "tenant-adapter",
      "role-adapter",
      "user-preference-state",
      "current-work-context",
    ]);
    expect(
      tenantAdaptersStaySeparate({ writerTenantId: "tenant-a", subjectTenantId: "tenant-a" })
    ).toBe(true);
    expect(
      tenantAdaptersStaySeparate({ writerTenantId: "tenant-a", subjectTenantId: "tenant-b" })
    ).toBe(false);
    expect(tenantAdaptersStaySeparate({ writerTenantId: "", subjectTenantId: "" })).toBe(false);
  });

  it("trains from a reconciled agent performance observation anchored to an account", () => {
    expect(AGENT_PERFORMANCE_FIELDS).toContain("reconciliation-result");
    expect(AGENT_PERFORMANCE_FIELDS).toContain("business-outcome");
    expect(agentPerformanceTrains(observation())).toBe(true);
    expect(agentPerformanceTrains(observation({ reconciled: false }))).toBe(false);
    expect(agentPerformanceTrains(observation({ accountId: "" }))).toBe(false);
  });
});
