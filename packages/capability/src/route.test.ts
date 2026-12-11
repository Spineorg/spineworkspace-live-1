import { describe, expect, it } from "vitest";

import { CapabilityRegistry } from "./registry";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { verifyPlanIntegrity } from "./execution-plan";
import { isHealthy } from "./runtime-result";
import type { Connection, SemanticCapability, ToolCapability } from "./contracts";
import { TENANT, WORKSPACE, executionContext, humanActor } from "./fixtures";

const semantic: SemanticCapability = Object.freeze({
  id: "crm.account.update",
  domain: "crm",
  name: "account.update",
  displayName: "Update account",
  description: "Update a CRM account record.",
  inputSchema: { type: "object", properties: {} } as const,
});

const connectorTool: ToolCapability = Object.freeze({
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
  // route omitted → default "connector"
});

const mcpPoolTool: ToolCapability = Object.freeze({
  ...connectorTool,
  id: "salesforce.account.update.mcp@1",
  version: "1",
  route: "mcp_pool",
});

const connection: Connection = Object.freeze({
  id: "con_sf_acme",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  connectorId: "cnr_salesforce",
  connectionType: "salesforce",
  provider: "salesforce",
  grantedScopes: Object.freeze(["crm:write"]),
  status: "healthy",
  ownerActorId: "act_admin",
});

async function planOf(fabric: CapabilityFabric) {
  return fabric.prepareAction({
    intent: { capabilityId: semantic.id, input: { account_id: "acc_1" } },
    actor: humanActor,
    context: executionContext,
    expectedEffects: [
      {
        targetId: "acc_1",
        description: "stage updated",
        assertions: { stage: "closed" },
      },
    ],
  });
}

function fabricWith(tools: readonly ToolCapability[]) {
  const registry = new CapabilityRegistry([semantic], tools);
  return new CapabilityFabric(
    registry,
    new StaticConnectionLookup([connection]),
    new StaticPolicySource(policySnapshot(TENANT))
  );
}

describe("capability route stamping (governed route selection)", () => {
  it("defaults an omitted route to connector", async () => {
    const fabric = fabricWith([connectorTool]);
    const prepared = await planOf(fabric);
    if (!isHealthy(prepared)) throw new Error("prepare failed");
    expect(prepared.data.plan.route).toBe("connector");
    expect(await verifyPlanIntegrity(prepared.data.plan)).toBe(true);
  });

  it("stamps mcp_pool route into the immutable plan", async () => {
    const fabric = fabricWith([mcpPoolTool]);
    const prepared = await planOf(fabric);
    if (!isHealthy(prepared)) throw new Error("prepare failed");
    expect(prepared.data.resolved.toolCapability.route).toBe("mcp_pool");
    expect(prepared.data.plan.route).toBe("mcp_pool");
    expect(await verifyPlanIntegrity(prepared.data.plan)).toBe(true);
  });

  it("route is covered by planHash — mutating it breaks integrity", async () => {
    const fabric = fabricWith([mcpPoolTool]);
    const prepared = await planOf(fabric);
    if (!isHealthy(prepared)) throw new Error("prepare failed");
    const mutated = { ...prepared.data.plan, route: "connector" as const };
    expect(await verifyPlanIntegrity(mutated)).toBe(false);
  });
});
