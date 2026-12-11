import { describe, expect, it } from "vitest";
import { agentExecutionDecision } from "../src/agent-execution-gate";

const contract = {
  agent_id: "twin",
  tenant_id: "tenant-a",
  owner_id: "owner-1",
  purpose: "Propose governed work",
  allowed_scopes: ["work"],
  capability_grants: ["crm.account.read"],
  memory_namespace: "agent:twin",
  risk_policy: "governed-execution",
  lifecycle_status: "active",
  policy_version: "2026-11-13",
};

describe("Hermes agent execution gate", () => {
  it("leaves a human command that names no agent on the existing authority path", () => {
    expect(
      agentExecutionDecision({
        actorId: "user-1",
        tenantId: "tenant-a",
        capabilityId: "crm.account.read",
      })
    ).toEqual({ ok: true });
  });

  it("refuses a disabled agent before any provider call", () => {
    expect(
      agentExecutionDecision({
        actorType: "agent",
        actorId: "twin",
        tenantId: "tenant-a",
        capabilityId: "crm.account.read",
        agentContract: { ...contract, lifecycle_status: "disabled" },
      })
    ).toEqual({ ok: false, reason: "agent_disabled" });
  });

  it("accepts an active contract only for its granted capability", () => {
    expect(
      agentExecutionDecision({
        actorType: "agent",
        actorId: "twin",
        tenantId: "tenant-a",
        capabilityId: "crm.account.read",
        agentContract: contract,
      })
    ).toEqual({ ok: true });
    expect(
      agentExecutionDecision({
        actorType: "agent",
        actorId: "twin",
        tenantId: "tenant-a",
        capabilityId: "crm.account.update",
        agentContract: contract,
      })
    ).toEqual({ ok: false, reason: "capability_not_granted" });
  });
});
