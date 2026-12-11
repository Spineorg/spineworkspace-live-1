import { describe, expect, it } from "vitest";
import type {
  ActorContext,
  CapabilityRouteDescriptor,
  Connection,
  ConnectionBinding,
  ExecutionContext,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { CapabilityRegistry } from "./registry";
import { PERMISSIVE_AUTH, denyForSource } from "./resolver";
import {
  HostCapabilitySourceProvider,
  IWNativeCapabilitySourceProvider,
  ManagedCapabilitySourceProvider,
  type CapabilityRouteLookup,
  type ConnectionBindingLookup,
  type ConnectionSourceClassifier,
} from "./source-providers";
import { isHealthy } from "./runtime-result";

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update an account",
  inputSchema: { type: "object" },
};

function tool(
  id: string,
  provider: string,
  connectionType: string,
  operation: string,
  route: ToolCapability["route"],
  transport: ToolCapability["transport"]
): ToolCapability {
  return {
    id,
    capabilityId: semantic.id,
    provider,
    version: "1",
    connectionType,
    operation,
    inputSchema: { type: "object" },
    riskClass: "medium",
    reversibility: "compensatable",
    effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
    scopes: ["crm:write"],
    enabled: true,
    route,
    transport,
  };
}

const hostTool = tool(
  "host.salesforce.account.update@1",
  "salesforce",
  "host_binding",
  "account.update",
  "mcp_pool",
  "mcp"
);
const managedTool = tool(
  "pipedream.salesforce.account.update@1",
  "pipedream",
  "pipedream_connect",
  "salesforce-account-update",
  "connector",
  "host_api"
);
const nativeTool = tool(
  "salesforce.account.update@3",
  "salesforce",
  "salesforce",
  "sobjects.Account.patch",
  "connector",
  "native_oauth"
);

const registry = new CapabilityRegistry([semantic], [hostTool, managedTool, nativeTool]);

const actor: ActorContext = {
  actorId: "actor_001",
  actorType: "human",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  roles: ["Manager"],
  permissions: ["capability.execute"],
};
const context: ExecutionContext = {
  correlationId: "corr_001",
  origin: "workbench",
  entityId: "acc_001",
  entityType: "account",
};

const hostBinding: ConnectionBinding = {
  id: "cnb_host_001",
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  host: "customer-host",
  provider: "salesforce",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: ["crm:write"],
  discoveredAt: "2026-09-14T00:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: ["policy.crm.write"],
};
const hostRoute: CapabilityRouteDescriptor = {
  capabilityId: semantic.id,
  connectionBindingId: hostBinding.id,
  routeId: "route_host_update",
  toolOrActionName: hostTool.operation,
  transport: "mcp",
  riskClass: "external_write",
  requiresApproval: true,
  allowedRoles: ["Manager"],
  allowedTaskTypes: ["account_update"],
};

const managedConnection: Connection = {
  id: "conn_managed_001",
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  connectorId: "pipedream-connect",
  connectionType: "pipedream_connect",
  provider: "pipedream",
  grantedScopes: ["crm:write"],
  status: "healthy",
};
const nativeConnection: Connection = {
  id: "conn_native_001",
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  connectorId: "iw-salesforce",
  connectionType: "salesforce",
  provider: "salesforce",
  grantedScopes: ["crm:write"],
  status: "healthy",
};

class Bindings implements ConnectionBindingLookup {
  async listBindings(): Promise<readonly ConnectionBinding[]> {
    return [hostBinding];
  }
}
class Routes implements CapabilityRouteLookup {
  async listRoutes(): Promise<readonly CapabilityRouteDescriptor[]> {
    return [hostRoute];
  }
}

const classifier: ConnectionSourceClassifier = (connection) => {
  if (connection.id === managedConnection.id) return "managed";
  if (connection.id === nativeConnection.id) return "iw-native";
  return null;
};

function providers(connections: StaticConnectionLookup) {
  return [
    new HostCapabilitySourceProvider(registry, new Bindings(), new Routes()),
    new ManagedCapabilitySourceProvider(registry, connections, classifier),
    new IWNativeCapabilitySourceProvider(registry, connections, classifier),
  ] as const;
}

function fabric(authorizationChecker = PERMISSIVE_AUTH) {
  const connections = new StaticConnectionLookup([managedConnection, nativeConnection]);
  return new CapabilityFabric(
    registry,
    connections,
    new StaticPolicySource(policySnapshot(actor.tenantId)),
    { providers: providers(connections), authorizationChecker }
  );
}

describe("CapabilityFabric canonical resolver convergence", () => {
  it("uses host precedence and preserves host binding authority into governance", async () => {
    const result = await fabric().prepareAction({
      intent: { capabilityId: semantic.id, input: { accountId: "acc_001", status: "active" } },
      actor,
      context,
      expectedEffects: [{ targetId: "acc_001", description: "Update account status" }],
      idempotencyKey: "idem_host_001",
      now: new Date("2026-09-14T10:00:00.000Z"),
    });

    expect(isHealthy(result)).toBe(true);
    if (!isHealthy(result)) return;
    expect(result.data.resolution.source).toBe("host");
    expect(result.data.binding.kind).toBe("host_binding");
    expect(result.data.plan.connectionId).toBe(hostBinding.id);
    expect(result.data.plan.toolCapabilityId).toBe(hostTool.id);
    expect(result.data.plan.route).toBe("mcp_pool");
    expect(result.data.decision.decision).toBe("approval_required");
  });

  it("treats host authorization denial as terminal instead of falling back", async () => {
    const result = await fabric(denyForSource("host")).prepareAction({
      intent: { capabilityId: semantic.id, input: { accountId: "acc_001", status: "active" } },
      actor,
      context,
      expectedEffects: [{ targetId: "acc_001", description: "Update account status" }],
    });

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("authorization_denied");
  });
});
