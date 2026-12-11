import { describe, expect, it } from "vitest";
import type { ActorContext, SemanticCapability, ToolCapability } from "./contracts";
import type { ResolveCapabilityInput, SourceDiscovery } from "./resolver";
import { BINDING_AUTHORIZATION } from "./source-providers";

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update account",
  inputSchema: { type: "object" },
};

const tool: ToolCapability = {
  id: "host.crm.account.update@1",
  capabilityId: semantic.id,
  provider: "crm-host",
  version: "1",
  connectionType: "host_binding",
  operation: "account.update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  transport: "mcp",
};

const actor: ActorContext = {
  actorId: "actor_001",
  actorType: "human",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  roles: ["Manager"],
  permissions: ["capability.execute"],
};

const input: ResolveCapabilityInput = {
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  actor,
  intent: { capabilityId: semantic.id, input: {} },
  context: { correlationId: "corr_001", origin: "workbench" },
};

function hostDiscovery(overrides: Partial<SourceDiscovery> = {}): SourceDiscovery {
  return {
    source: "host",
    provider: "crm-host",
    semanticCapability: semantic,
    toolCapability: tool,
    connectionId: "cnb_001",
    connectionRef: "cnb_001",
    scopes: ["crm:write"],
    bindingAuthority: {
      kind: "host_binding",
      id: "cnb_001",
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      grantedScopes: ["crm:write"],
      authorizationStatus: "active",
      health: "healthy",
    },
    authorization: { allowedRoles: ["Manager"] },
    transport: "mcp",
    handlerRef: "route_001:account.update",
    ...overrides,
  };
}

describe("BINDING_AUTHORIZATION", () => {
  it("authorizes an active host binding with required scopes and role", async () => {
    const result = await BINDING_AUTHORIZATION.check(actor, hostDiscovery(), input);
    expect(result).toEqual({ authorized: true, grantedScopes: ["crm:write"] });
  });

  it("denies a revoked host binding so the resolver cannot fall through", async () => {
    const result = await BINDING_AUTHORIZATION.check(
      actor,
      hostDiscovery({
        bindingAuthority: {
          kind: "host_binding",
          id: "cnb_001",
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          grantedScopes: ["crm:write"],
          authorizationStatus: "revoked",
          health: "healthy",
        },
      }),
      input
    );
    expect(result.authorized).toBe(false);
    expect(result.reason).toBe("host_authorization_revoked");
  });

  it("denies a host route when the actor lacks an allowed role", async () => {
    const result = await BINDING_AUTHORIZATION.check(
      { ...actor, roles: ["Member"] },
      hostDiscovery(),
      input
    );
    expect(result.authorized).toBe(false);
    expect(result.reason).toBe("host_role_not_allowed");
  });

  it("denies any source whose binding lacks required provider scopes", async () => {
    const result = await BINDING_AUTHORIZATION.check(
      actor,
      hostDiscovery({
        scopes: [],
        bindingAuthority: {
          kind: "host_binding",
          id: "cnb_001",
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          grantedScopes: [],
          authorizationStatus: "active",
          health: "healthy",
        },
      }),
      input
    );
    expect(result.authorized).toBe(false);
    expect(result.reason).toBe("insufficient_connection_scopes");
  });
});
