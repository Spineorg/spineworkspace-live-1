import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import {
  evaluateAgentContract,
  mergeStoredAgentConfig,
  parseSpineAgentContract,
} from "@spineworkspace/types/agent-contract";
import { targetPermitsCapability } from "./context-boundary";

const contract = {
  agent_id: "twin",
  tenant_id: "tenant-a",
  owner_id: "owner-1",
  purpose: "Propose governed work from assembled context",
  allowed_scopes: ["work", "context"],
  capability_grants: ["crm.account.read"],
  memory_namespace: "agent:twin",
  risk_policy: "governed-execution",
  lifecycle_status: "active" as const,
  policy_version: "2026-11-13",
};

function registry(row: unknown): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return { first: async () => row };
        },
      };
    },
  } as unknown as D1Database;
}

describe("Spine Agent contract", () => {
  it("rejects a missing contract, a shared memory plane, and a disabled agent", () => {
    expect(evaluateAgentContract({ contract: undefined, tenantId: "tenant-a", agentId: "twin" }).allowed).toBe(
      false
    );
    expect(
      parseSpineAgentContract({ ...contract, memory_namespace: "org_memory" })
    ).toBeNull();
    const disabled = evaluateAgentContract({
      contract: { ...contract, lifecycle_status: "disabled" },
      tenantId: "tenant-a",
      agentId: "twin",
      capabilityId: "crm.account.read",
    });
    expect(disabled).toEqual({ allowed: false, reason: "agent_disabled" });
  });

  it("grants only the named capability inside the agent memory namespace", () => {
    expect(
      evaluateAgentContract({
        contract,
        tenantId: "tenant-a",
        agentId: "twin",
        capabilityId: "crm.account.read",
        memoryNamespaces: ["agent:twin"],
      }).allowed
    ).toBe(true);
    expect(
      evaluateAgentContract({
        contract,
        tenantId: "tenant-a",
        agentId: "twin",
        capabilityId: "crm.account.update",
      })
    ).toEqual({ allowed: false, reason: "capability_not_granted" });
    expect(
      evaluateAgentContract({
        contract,
        tenantId: "tenant-a",
        agentId: "twin",
        memoryNamespaces: ["org_memory"],
      })
    ).toEqual({ allowed: false, reason: "memory_namespace_denied" });
  });

  it("keeps stored runtime settings when only the contract is updated", () => {
    const merged = mergeStoredAgentConfig(
      JSON.stringify({ target_workspace: "/repo", fail_closed: true, model: "twin" }),
      undefined,
      contract
    );
    expect(merged.target_workspace).toBe("/repo");
    expect(merged.fail_closed).toBe(true);
    expect(merged.model).toBe("twin");
    expect(merged.spine_agent_contract).toEqual(contract);
  });

  it("does not let a declared wildcard bypass a missing or narrow contract", async () => {
    const target = { actorId: "twin", actorType: "agent" as const };
    await expect(
      targetPermitsCapability(
        registry({ status: "active", capabilities: '["*"]', metadata: null }),
        "tenant-a",
        target,
        "crm.account.read"
      )
    ).resolves.toBe(false);
    await expect(
      targetPermitsCapability(
        registry({
          status: "active",
          capabilities: '["crm.account.read"]',
          metadata: JSON.stringify({ spine_agent_contract: contract }),
        }),
        "tenant-a",
        target,
        "crm.account.read"
      )
    ).resolves.toBe(true);
    await expect(
      targetPermitsCapability(
        registry({
          status: "active",
          capabilities: '["crm.account.read"]',
          metadata: JSON.stringify({
            spine_agent_contract: { ...contract, lifecycle_status: "retired" },
          }),
        }),
        "tenant-a",
        target,
        "crm.account.read"
      )
    ).resolves.toBe(false);
  });
});
