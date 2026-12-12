import { describe, expect, it } from "vitest";

import type { Connection, SemanticCapability, ToolCapability } from "./contracts";
import type { ConnectionLookup } from "./registry";
import {
  ManagedCapabilitySourceProvider,
  type CapabilityMetadataLookup,
  type ConnectionSourceClassifier,
} from "./source-providers";
import type { ResolveCapabilityInput } from "./resolver";

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update an account",
  inputSchema: { type: "object" },
};

const managedTool: ToolCapability = {
  id: "pipedream.salesforce.account.update@1",
  capabilityId: semantic.id,
  provider: "pipedream",
  version: "1",
  connectionType: "pipedream_connect",
  operation: "salesforce-account-update",
  transport: "host_api",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "managed",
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

const input: ResolveCapabilityInput = {
  tenantId: connection.tenantId,
  workspaceId: connection.workspaceId,
  actor: {
    actorId: "actor_001",
    actorType: "human",
    tenantId: connection.tenantId,
    workspaceId: connection.workspaceId,
    roles: ["sales_manager"],
    permissions: ["crm:write"],
  },
  intent: { capabilityId: semantic.id, input: { accountId: "acc_001", fields: {} } },
  context: { correlationId: "corr_async_metadata", origin: "workbench" },
};

class AsyncMetadataLookup implements CapabilityMetadataLookup {
  async getSemantic(capabilityId: string): Promise<SemanticCapability | undefined> {
    return capabilityId === semantic.id ? semantic : undefined;
  }

  async listTools(capabilityId?: string): Promise<readonly ToolCapability[]> {
    return !capabilityId || capabilityId === semantic.id ? [managedTool] : [];
  }
}

const connections: ConnectionLookup = {
  async listConnections() {
    return [connection];
  },
};

// Deliberately stale/wrong legacy classification. Durable tool sourceKind must
// win, proving managed/native custody no longer depends on connector naming.
const classifier: ConnectionSourceClassifier = () => "iw-native";

describe("async capability metadata lookup", () => {
  it("uses durable tool sourceKind over transitional connection classification", async () => {
    const provider = new ManagedCapabilitySourceProvider(
      new AsyncMetadataLookup(),
      connections,
      classifier
    );

    const { discoveries } = await provider.discover(input);

    expect(discoveries).toHaveLength(1);
    expect(discoveries[0].semanticCapability.id).toBe(semantic.id);
    expect(discoveries[0].toolCapability.id).toBe(managedTool.id);
    expect(discoveries[0].toolCapability.sourceKind).toBe("managed");
    expect(discoveries[0].connectionId).toBe(connection.id);
  });
});
