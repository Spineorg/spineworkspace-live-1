import { describe, expect, it } from "vitest";
import type {
  CapabilityRouteDescriptor,
  Connection,
  ConnectionBinding,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import { CapabilityRegistry, type ConnectionLookup } from "./registry";
import { resolveCapability, type ResolveCapabilityInput } from "./resolver";
import {
  BINDING_AUTHORIZATION,
  HostCapabilitySourceProvider,
  IWNativeCapabilitySourceProvider,
  ManagedCapabilitySourceProvider,
  type CapabilityRouteLookup,
  type ConnectionBindingLookup,
  type ConnectionSourceClassifier,
} from "./source-providers";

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
  transport?: ToolCapability["transport"]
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
    transport,
  };
}

const hostTool = tool(
  "host.salesforce.account.update@1",
  "salesforce",
  "host_binding",
  "account.update",
  "mcp"
);
const managedTool = tool(
  "pipedream.salesforce.account.update@1",
  "pipedream",
  "pipedream_connect",
  "salesforce-account-update",
  "host_api"
);
const nativeTool = tool(
  "salesforce.account.update@3",
  "salesforce",
  "salesforce",
  "sobjects.Account.patch",
  "native_oauth"
);

const registry = new CapabilityRegistry([semantic], [hostTool, managedTool, nativeTool]);

const input: ResolveCapabilityInput = {
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  actor: {
    actorId: "actor_001",
    actorType: "human",
    tenantId: "tenant_001",
    workspaceId: "workspace_001",
    roles: ["sales_manager"],
    permissions: ["crm:write"],
  },
  intent: {
    capabilityId: semantic.id,
    input: { accountId: "acc_001", fields: { status: "active" } },
  },
  context: { correlationId: "corr_001", origin: "workbench" },
};

class StaticBindingLookup implements ConnectionBindingLookup {
  constructor(private readonly values: readonly ConnectionBinding[]) {}
  async listBindings(): Promise<readonly ConnectionBinding[]> {
    return this.values;
  }
}

class StaticRouteLookup implements CapabilityRouteLookup {
  constructor(private readonly values: readonly CapabilityRouteDescriptor[]) {}
  async listRoutes(): Promise<readonly CapabilityRouteDescriptor[]> {
    return this.values;
  }
}

class StaticConnectionLookup implements ConnectionLookup {
  constructor(private readonly values: readonly Connection[]) {}
  async listConnections(query: {
    tenantId: string;
    workspaceId: string;
    connectionType?: string;
    provider?: string;
  }): Promise<readonly Connection[]> {
    return this.values.filter(
      (connection) =>
        connection.tenantId === query.tenantId &&
        connection.workspaceId === query.workspaceId &&
        (!query.connectionType || connection.connectionType === query.connectionType) &&
        (!query.provider || connection.provider === query.provider)
    );
  }
}

const hostBinding: ConnectionBinding = {
  id: "cnb_host_001",
  tenantId: input.tenantId,
  workspaceId: input.workspaceId,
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
  routeId: "route_host_account_update",
  toolOrActionName: hostTool.operation,
  transport: "mcp",
  riskClass: "external_write",
  requiresApproval: true,
  allowedRoles: ["sales_manager"],
  allowedTaskTypes: ["account_update"],
};

const managedConnection: Connection = {
  id: "conn_managed_001",
  tenantId: input.tenantId,
  workspaceId: input.workspaceId,
  connectorId: "pipedream-connect",
  connectionType: "pipedream_connect",
  provider: "pipedream",
  grantedScopes: ["crm:write"],
  status: "healthy",
};

const nativeConnection: Connection = {
  id: "conn_native_001",
  tenantId: input.tenantId,
  workspaceId: input.workspaceId,
  connectorId: "iw-salesforce",
  connectionType: "salesforce",
  provider: "salesforce",
  grantedScopes: ["api", "refresh_token"],
  status: "healthy",
};

const classifier: ConnectionSourceClassifier = (connection) => {
  if (connection.connectorId === "pipedream-connect") return "managed";
  if (connection.connectorId === "iw-salesforce") return "iw-native";
  return null;
};

describe("Capability source providers", () => {
  it("discovers active, healthy host bindings and routes", async () => {
    const provider = new HostCapabilitySourceProvider(
      registry,
      new StaticBindingLookup([hostBinding]),
      new StaticRouteLookup([hostRoute])
    );

    const { discoveries } = await provider.discover(input);

    expect(discoveries).toHaveLength(1);
    expect(discoveries[0]).toMatchObject({
      source: "host",
      provider: "salesforce",
      connectionId: hostBinding.id,
      connectionRef: hostBinding.id,
      transport: "mcp",
    });
    expect(discoveries[0].semanticCapability.id).toBe(semantic.id);
    expect(discoveries[0].toolCapability.id).toBe(hostTool.id);
    expect(discoveries[0].scopes).toEqual(hostBinding.grantedScopes);
    expect(discoveries[0].handlerRef).toBe("route_host_account_update:account.update");
  });

  it("keeps a revoked host capability discoverable so authorization denial is terminal", async () => {
    const revoked: ConnectionBinding = { ...hostBinding, authorizationStatus: "revoked" };
    const hostProvider = new HostCapabilitySourceProvider(
      registry,
      new StaticBindingLookup([revoked]),
      new StaticRouteLookup([hostRoute])
    );
    const managedProvider = new ManagedCapabilitySourceProvider(
      registry,
      new StaticConnectionLookup([managedConnection]),
      classifier
    );

    const { discoveries } = await hostProvider.discover(input);
    expect(discoveries).toHaveLength(1);
    expect(discoveries[0].bindingAuthority.kind).toBe("host_binding");

    const result = await resolveCapability(
      {
        providers: [managedProvider, hostProvider],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );

    expect(result).toMatchObject({
      resolved: false,
      reason: "authorization_denied",
      source: "host",
    });
  });

  it("discovers managed connections without provider API knowledge", async () => {
    const provider = new ManagedCapabilitySourceProvider(
      registry,
      new StaticConnectionLookup([managedConnection, nativeConnection]),
      classifier
    );

    const { discoveries } = await provider.discover(input);

    expect(discoveries).toHaveLength(1);
    expect(discoveries[0]).toMatchObject({
      source: "managed",
      provider: "pipedream",
      connectionId: managedConnection.id,
      transport: "host_api",
      handlerRef: `tool:${managedTool.id}`,
    });
    expect(discoveries[0].toolCapability.id).toBe(managedTool.id);
  });

  it("discovers only IW-native connections for the native source", async () => {
    const provider = new IWNativeCapabilitySourceProvider(
      registry,
      new StaticConnectionLookup([managedConnection, nativeConnection]),
      classifier
    );

    const { discoveries } = await provider.discover(input);

    expect(discoveries).toHaveLength(1);
    expect(discoveries[0]).toMatchObject({
      source: "iw-native",
      provider: "salesforce",
      connectionId: nativeConnection.id,
      transport: "native_oauth",
      handlerRef: `tool:${nativeTool.id}`,
    });
    expect(discoveries[0].toolCapability.id).toBe(nativeTool.id);
  });

  it("keeps unhealthy operational connections discoverable for the Fabric health gate", async () => {
    const degraded: Connection = { ...managedConnection, status: "degraded" };
    const provider = new ManagedCapabilitySourceProvider(
      registry,
      new StaticConnectionLookup([degraded]),
      classifier
    );

    const { discoveries } = await provider.discover(input);
    expect(discoveries).toHaveLength(1);
    expect(discoveries[0].bindingAuthority).toMatchObject({
      kind: "operational_connection",
      status: "degraded",
    });
  });
});
