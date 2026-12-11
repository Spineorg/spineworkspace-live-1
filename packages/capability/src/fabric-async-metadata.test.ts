import { describe, expect, it } from "vitest";

import type { ActorContext, Connection, SemanticCapability, ToolCapability } from "./contracts";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { BINDING_AUTHORIZATION, ManagedCapabilitySourceProvider } from "./source-providers";
import type { CapabilityMetadataLookup } from "./source-providers";

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update an account",
  inputSchema: { type: "object" },
};

const tool: ToolCapability = {
  id: "pipedream.salesforce.account.update@1",
  capabilityId: semantic.id,
  provider: "pipedream",
  version: "1",
  connectionType: "pipedream_connect",
  operation: "salesforce-account-update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "managed",
  route: "connector",
  transport: "host_api",
};

const connection: Connection = {
  id: "conn_managed_001",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  connectorId: "pipedream-connect",
  connectionType: "pipedream_connect",
  provider: "pipedream",
  grantedScopes: ["crm:write"],
  status: "healthy",
};

const actor: ActorContext = {
  actorId: "actor_001",
  actorType: "human",
  tenantId: connection.tenantId,
  workspaceId: connection.workspaceId,
  roles: ["Member"],
  permissions: ["capability.execute"],
};

class AsyncMetadata implements CapabilityMetadataLookup {
  async getSemantic(capabilityId: string): Promise<SemanticCapability | undefined> {
    return capabilityId === semantic.id ? semantic : undefined;
  }

  async listTools(capabilityId?: string): Promise<readonly ToolCapability[]> {
    return !capabilityId || capabilityId === semantic.id ? [tool] : [];
  }
}

describe("CapabilityFabric async metadata surface", () => {
  it("describes available actions without requiring an in-memory CapabilityRegistry", async () => {
    const metadata = new AsyncMetadata();
    const connections = new StaticConnectionLookup([connection]);
    const fabric = new CapabilityFabric(
      metadata,
      connections,
      new StaticPolicySource(policySnapshot(actor.tenantId)),
      {
        providers: [new ManagedCapabilitySourceProvider(metadata, connections, () => "managed")],
        authorizationChecker: BINDING_AUTHORIZATION,
      }
    );

    const surface = await fabric.describeAvailableActions(actor);

    expect(surface).toHaveLength(1);
    expect(surface[0]).toMatchObject({
      capabilityId: semantic.id,
      toolCapabilityId: tool.id,
      providerBacking: "pipedream",
      connectionId: connection.id,
      policyState: "approval_required",
    });
  });
});
