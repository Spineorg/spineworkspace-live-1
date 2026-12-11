import { describe, expect, it, vi } from "vitest";
import type {
  CapabilityRouteDescriptor,
  Connection,
  ConnectionBinding,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import { CapabilityRegistry, type ConnectionLookup } from "./registry";
import {
  resolveCapability,
  type ResolutionBoundary,
  type ResolveCapabilityInput,
} from "./resolver";
import {
  BINDING_AUTHORIZATION,
  HostCapabilitySourceProvider,
  IWNativeCapabilitySourceProvider,
  ManagedCapabilitySourceProvider,
  SpineCacheSourceProvider,
  SpineCanonicalSourceProvider,
  type CapabilityRouteLookup,
  type ConnectionBindingLookup,
  type ConnectionSourceClassifier,
  type SpineCacheLookup,
  type SpineCanonicalLookup,
} from "./source-providers";

const semantic: SemanticCapability = {
  id: "crm.account.read",
  domain: "crm",
  name: "Read account",
  description: "Read a customer account record",
  inputSchema: { type: "object" },
};

function tool(
  id: string,
  provider: string,
  connectionType: string,
  operation: string,
  transport: ToolCapability["transport"],
  extra: Partial<ToolCapability> = {}
): ToolCapability {
  return {
    id,
    capabilityId: semantic.id,
    provider,
    version: "1",
    connectionType,
    operation,
    inputSchema: { type: "object" },
    riskClass: "read",
    reversibility: "reversible",
    effectSignature: { kind: "crm_account", operation: "read", targetType: "account" },
    scopes: ["crm:read"],
    enabled: true,
    transport,
    ...extra,
  };
}

const hostTool = tool("host.salesforce.account.read@1", "salesforce", "host_binding", "account.read", "mcp");
const canonicalTool = tool("spine.account.read@1", "spine", "spine_native", "spine.account.read", "local", {
  sourceKind: "spine-canonical",
  scopes: ["spine:read"],
});
const cacheTool = tool("spine.cache.account.read@1", "spine", "spine_native", "cache.account.read", "local", {
  sourceKind: "spine-cache",
  scopes: ["spine:read"],
});
const managedTool = tool("pipedream.salesforce.account.read@1", "pipedream", "pipedream_connect", "sf-read", "host_api", {
  sourceKind: "managed",
});
const nativeTool = tool("salesforce.account.read@3", "salesforce", "salesforce", "sobjects.Account.get", "native_oauth", {
  sourceKind: "iw-native",
});

const registry = new CapabilityRegistry(
  [semantic],
  [hostTool, canonicalTool, cacheTool, managedTool, nativeTool]
);

const input: ResolveCapabilityInput = {
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  actor: {
    actorId: "actor_001",
    actorType: "human",
    tenantId: "tenant_001",
    workspaceId: "workspace_001",
    roles: ["sales_manager"],
    permissions: ["crm:read"],
  },
  intent: { capabilityId: semantic.id, input: { accountId: "acc_001" } },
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
  }): Promise<readonly Connection[]> {
    return this.values.filter(
      (c) => c.tenantId === query.tenantId && c.workspaceId === query.workspaceId
    );
  }
}
class StaticCanonicalLookup implements SpineCanonicalLookup {
  constructor(private readonly serves: boolean) {}
  async resolveRead() {
    return this.serves
      ? { handlerRef: "spine:canonical:reader", grantedScopes: ["spine:read"] }
      : null;
  }
}
class StaticCacheLookup implements SpineCacheLookup {
  constructor(
    private readonly asOf: string,
    private readonly complete: boolean
  ) {}
  async resolveRead() {
    return {
      handlerRef: "spine:cache:reader",
      grantedScopes: ["spine:read"],
      asOf: this.asOf,
      complete: this.complete,
    };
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
  grantedScopes: ["crm:read"],
  discoveredAt: "2026-09-14T00:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: [],
};
const hostRoute: CapabilityRouteDescriptor = {
  capabilityId: semantic.id,
  connectionBindingId: hostBinding.id,
  routeId: "route_host_read",
  toolOrActionName: hostTool.operation,
  transport: "mcp",
  riskClass: "read",
  requiresApproval: false,
  allowedRoles: [],
  allowedTaskTypes: [],
};
const managedConnection: Connection = {
  id: "conn_managed_001",
  tenantId: input.tenantId,
  workspaceId: input.workspaceId,
  connectorId: "pipedream-connect",
  connectionType: "pipedream_connect",
  provider: "pipedream",
  grantedScopes: ["crm:read"],
  status: "healthy",
};
const nativeConnection: Connection = {
  id: "conn_native_001",
  tenantId: input.tenantId,
  workspaceId: input.workspaceId,
  connectorId: "iw-salesforce",
  connectionType: "salesforce",
  provider: "salesforce",
  grantedScopes: ["crm:read"],
  status: "healthy",
};

const classifier: ConnectionSourceClassifier = (connection) => {
  if (connection.connectorId === "pipedream-connect") return "managed";
  if (connection.connectorId === "iw-salesforce") return "iw-native";
  return null;
};

const hostProvider = (bindings = [hostBinding], routes = [hostRoute]) =>
  new HostCapabilitySourceProvider(registry, new StaticBindingLookup(bindings), new StaticRouteLookup(routes));
const managedProvider = (connections = [managedConnection]) =>
  new ManagedCapabilitySourceProvider(registry, new StaticConnectionLookup(connections), classifier);
const nativeProvider = (connections = [nativeConnection]) =>
  new IWNativeCapabilitySourceProvider(registry, new StaticConnectionLookup(connections), classifier);
const canonicalProvider = (serves = true) =>
  new SpineCanonicalSourceProvider(registry, new StaticCanonicalLookup(serves));
const cacheProvider = (asOf: string, complete = true, maxStalenessMs = 60_000) =>
  new SpineCacheSourceProvider(registry, new StaticCacheLookup(asOf, complete), {
    maxStalenessMs,
  });

const fresh = () => new Date(Date.now() - 5_000).toISOString();
const stale = () => new Date(Date.now() - 3_600_000).toISOString();

function boundary(rows: Partial<ResolutionBoundary["connectorProjections"][number]>[]): ResolutionBoundary {
  const projections = rows.map((row) => ({
    providerConfigKey: "salesforce",
    connectionReference: "",
    status: "active",
    host: null,
    scopes: [],
    capabilityIds: [],
    ...row,
  }));
  return {
    confirmedConnections: projections.filter((p) => ["active", "connected"].includes(p.status)),
    connectorProjections: projections,
    hostCapabilities: [],
    managedCapabilities: [],
    spineCapabilities: [],
  };
}

describe("host-first routing — precedence", () => {
  it("A. confirmed host-native beats spine-canonical, managed, and iw-native", async () => {
    const result = await resolveCapability(
      {
        providers: [
          managedProvider(),
          canonicalProvider(true),
          hostProvider(),
          nativeProvider(),
          cacheProvider(fresh()),
        ],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      { ...input, boundary: boundary([{ providerConfigKey: "salesforce", status: "active" }]) }
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({ source: "host", terminalState: "resolved_host" });
  });

  it("C. spine-canonical is selected when host-native is unavailable", async () => {
    const result = await resolveCapability(
      {
        providers: [hostProvider([], []), canonicalProvider(true), managedProvider(), nativeProvider()],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({
      source: "spine-canonical",
      terminalState: "resolved_spine_canonical",
      provider: "spine",
    });
    if (result.resolved !== false) {
      expect(result.authority.binding.kind).toBe("spine_native");
    }
  });

  it("D. managed live connector is selected when the canonical plane cannot satisfy", async () => {
    const result = await resolveCapability(
      {
        providers: [hostProvider([], []), canonicalProvider(false), managedProvider(), nativeProvider()],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({
      source: "managed",
      terminalState: "resolved_managed",
      provider: "pipedream",
    });
  });

  it("E. cache resolves only when fresh and complete; stale or partial entries do not", async () => {
    const ok = await resolveCapability(
      { providers: [cacheProvider(fresh(), true)], authorizationChecker: BINDING_AUTHORIZATION },
      input
    );
    expect(ok.resolved).not.toBe(false);
    expect(ok).toMatchObject({ terminalState: "resolved_cache" });

    const staleResult = await resolveCapability(
      { providers: [cacheProvider(stale(), true)], authorizationChecker: BINDING_AUTHORIZATION },
      input
    );
    expect(staleResult).toMatchObject({ resolved: false });

    const partial = await resolveCapability(
      { providers: [cacheProvider(fresh(), false)], authorizationChecker: BINDING_AUTHORIZATION },
      input
    );
    expect(partial).toMatchObject({ resolved: false });
  });

  it("G. capability exists but no confirmed connection resolves → activation_required", async () => {
    const result = await resolveCapability(
      {
        providers: [hostProvider([], []), canonicalProvider(false), managedProvider([])],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result).toMatchObject({
      resolved: false,
      reason: "no_connection",
      terminalState: "activation_required",
    });
  });

  it("H. unknown capability resolves to unavailable", async () => {
    const result = await resolveCapability(
      { providers: [hostProvider(), canonicalProvider(true), managedProvider()], authorizationChecker: BINDING_AUTHORIZATION },
      {
        ...input,
        intent: { capabilityId: "unknown.capability", input: {} },
      }
    );
    expect(result).toMatchObject({
      resolved: false,
      reason: "no_capability_found",
      terminalState: "unavailable",
    });
  });
});

describe("host-first routing — One Access boundary", () => {
  it("an unconfirmed managed projection still permits an authorized native route", async () => {
    const managed = managedProvider();
    const native = nativeProvider();
    const discoverManaged = vi.spyOn(managed, "discover");
    const discoverNative = vi.spyOn(native, "discover");
    const check = vi.fn(BINDING_AUTHORIZATION.check);
    const result = await resolveCapability({
      providers: [managed, native],
      authorizationChecker: { check },
    }, {
      ...input,
      boundary: boundary([
        { providerConfigKey: "pipedream", status: "pending" },
        { providerConfigKey: "salesforce", status: "active" },
      ]),
    });

    expect(result).toMatchObject({ source: "iw-native", provider: "salesforce" });
    expect(discoverManaged).toHaveBeenCalledOnce();
    expect(discoverNative).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledOnce();
    expect(check.mock.calls[0][1].source).toBe("iw-native");
  });

  it("B. declared-but-unconfirmed host capability does NOT execute", async () => {
    // Boundary sees a pending projection row for the provider — declaration in
    // the manifest is not runtime-access evidence.
    const result = await resolveCapability(
      {
        providers: [hostProvider()],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      {
        ...input,
        boundary: {
          ...boundary([{ providerConfigKey: "salesforce", status: "pending" }]),
          hostCapabilities: [semantic.id],
        },
      }
    );
    expect(result).toMatchObject({
      resolved: false,
      terminalState: "activation_required",
    });
    expect(result.resolved === false || result.source !== "host").toBe(true);
  });

  it("F. revoked/unhealthy projection cannot resolve — terminal unavailable", async () => {
    const result = await resolveCapability(
      {
        providers: [hostProvider(), managedProvider()],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      {
        ...input,
        boundary: boundary([
          { providerConfigKey: "salesforce", status: "revoked" },
          { providerConfigKey: "pipedream", status: "revoked" },
        ]),
      }
    );
    expect(result).toMatchObject({
      resolved: false,
      reason: "connection_unavailable",
      terminalState: "unavailable",
    });
  });

  it("confirmed projection carrying capabilityIds gates host routes to listed capabilities", async () => {
    // Confirmed connection projects a DIFFERENT capability — this one is not
    // runtime-accessible through the host lane.
    const result = await resolveCapability(
      { providers: [hostProvider(), managedProvider()], authorizationChecker: BINDING_AUTHORIZATION },
      {
        ...input,
        boundary: boundary([
          {
            providerConfigKey: "salesforce",
            status: "active",
            capabilityIds: ["crm.opportunity.read"],
          },
          { providerConfigKey: "pipedream", status: "active" },
        ]),
      }
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({ source: "managed", terminalState: "resolved_managed" });
  });

  it("expired host authorization never resolves", async () => {
    const expired: ConnectionBinding = {
      ...hostBinding,
      expiresAt: "2020-01-01T00:00:00.000Z",
    };
    const result = await resolveCapability(
      { providers: [hostProvider([expired]), managedProvider()], authorizationChecker: BINDING_AUTHORIZATION },
      input
    );
    expect(result).toMatchObject({
      resolved: false,
      reason: "authorization_denied",
      source: "host",
      terminalState: "unavailable",
    });
  });
});

describe("host-first routing — authority invariants", () => {
  it("insufficient managed connection scopes deny without discovering the authorized native route", async () => {
    const managed = managedProvider([{ ...managedConnection, grantedScopes: [] }]);
    const native = nativeProvider();
    const discoverNative = vi.spyOn(native, "discover");
    const check = vi.fn(BINDING_AUTHORIZATION.check);
    const result = await resolveCapability({
      providers: [managed, native],
      authorizationChecker: { check },
    }, input);

    expect(result).toMatchObject({
      resolved: false,
      reason: "authorization_denied",
      detail: "insufficient_connection_scopes",
      source: "managed",
      terminalState: "unavailable",
    });
    expect(discoverNative).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledOnce();
    expect(check.mock.calls[0][1].source).toBe("managed");
  });

  it("I. host denial fails closed: no silent jump to managed/native", async () => {
    const revoked: ConnectionBinding = { ...hostBinding, authorizationStatus: "revoked" };
    const result = await resolveCapability(
      {
        providers: [hostProvider([revoked]), managedProvider(), nativeProvider(), canonicalProvider(true)],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result).toMatchObject({
      resolved: false,
      reason: "authorization_denied",
      source: "host",
      terminalState: "unavailable",
    });
  });

  it("J. writes cannot resolve through spine data planes", async () => {
    const writeSemantic: SemanticCapability = {
      id: "crm.account.update",
      domain: "crm",
      name: "Update account",
      description: "Update fields on a customer account record",
      inputSchema: { type: "object" },
    };
    // Even a tool incorrectly tagged spine-canonical for a write is rejected —
    // data planes carry read-class tools only.
    const writeToolTaggedSpine: ToolCapability = {
      id: "spine.account.update@1",
      capabilityId: writeSemantic.id,
      provider: "spine",
      version: "1",
      connectionType: "spine_native",
      operation: "spine.account.update",
      inputSchema: { type: "object" },
      riskClass: "medium",
      reversibility: "compensatable",
      effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
      scopes: ["spine:write"],
      enabled: true,
      sourceKind: "spine-canonical",
    };
    const writeRegistry = new CapabilityRegistry(
      [writeSemantic],
      [writeToolTaggedSpine, { ...managedTool, capabilityId: writeSemantic.id, riskClass: "medium", scopes: ["crm:write"] }]
    );
    const managedWrite: Connection = { ...managedConnection, grantedScopes: ["crm:write"] };

    const result = await resolveCapability(
      {
        providers: [
          new SpineCanonicalSourceProvider(writeRegistry, new StaticCanonicalLookup(true)),
          new ManagedCapabilitySourceProvider(writeRegistry, new StaticConnectionLookup([managedWrite]), classifier),
        ],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      { ...input, intent: { capabilityId: writeSemantic.id, input: { accountId: "a", fields: {} } } }
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({ source: "managed", terminalState: "resolved_managed" });
    // Resolution returned WHERE the write can run — the envelope carries no
    // plan/decision; Governance still owns WHETHER it may run.
    expect(result.resolved === false || !("plan" in result)).toBe(true);
  });
});
