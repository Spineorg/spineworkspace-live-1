import { describe, it, expect } from "vitest";
import { Orchestrator, createOrchestrator } from "./index";

describe("Orchestrator", () => {
  const routingContext = {
    tenant_id: "test",
    user_id: "user-1",
    role: "user",
    tier: "pro",
    connected_sources: [],
    allowed_entity_types: [],
  };

  const capabilityRequest = {
    capability: "test.capability",
    arguments: {},
    context: routingContext,
  };

  it("creates orchestrator with config", () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [],
    });
    expect(orch).toBeInstanceOf(Orchestrator);
  });

  it("resolves execution plan", async () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [],
    });
    const plan = await orch.resolve(capabilityRequest, routingContext);
    expect(plan).toHaveProperty("id");
    expect(plan.tenant_id).toBe("test");
    expect(plan.capability).toBe("test.capability");
  });

  it("executes a plan", async () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [],
    });
    const plan = await orch.resolve(capabilityRequest, routingContext);
    const result = await orch.execute(plan.id);
    expect(result.status).toBe("completed");
    expect(result.completed_at).toBeDefined();
  });

  it("lists executions by tenant", async () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [],
    });
    await orch.resolve(capabilityRequest, routingContext);
    const list = orch.listExecutions("test");
    expect(list.length).toBe(1);
  });

  it("does not execute later steps before a required approval", async () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [
        {
          capability: "test.capability",
          risk: "medium",
          approval_required: true,
          audit_required: true,
        },
      ],
    });

    const plan = await orch.resolve(capabilityRequest, routingContext);
    const result = await orch.execute(plan.id);
    const approvalStep = result.steps.find((step) => step.type === "approval_gate");
    const executionStep = result.steps.find((step) => step.type === "connector_call");

    expect(result.status).toBe("awaiting_approval");
    expect(approvalStep?.status).toBe("pending");
    expect(executionStep?.status).toBe("pending");
    expect(executionStep?.started_at).toBeUndefined();
    expect(executionStep?.output).toBeUndefined();
  });

  it("executes a gated plan after approval completes", async () => {
    const orch = createOrchestrator({
      tenant_id: "test",
      max_concurrent_executions: 10,
      default_timeout_ms: 30000,
      governance_policies: [
        {
          capability: "test.capability",
          risk: "medium",
          approval_required: true,
          audit_required: true,
        },
      ],
    });

    const plan = await orch.resolve(capabilityRequest, routingContext);
    const approvalStep = plan.steps.find((step) => step.type === "approval_gate");
    expect(approvalStep).toBeDefined();

    await orch.execute(plan.id);
    await orch.approve(plan.id, approvalStep!.id, "approver-1");
    const result = await orch.execute(plan.id);
    const executionStep = result.steps.find((step) => step.type === "connector_call");

    expect(result.status).toBe("completed");
    expect(executionStep?.status).toBe("completed");
    expect(executionStep?.output).toEqual({ success: true });
  });
});
