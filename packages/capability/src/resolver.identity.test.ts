import { describe, expect, it } from "vitest";
import type {
  ActorContext,
  CapabilityIntent,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import {
  PERMISSIVE_AUTH,
  resolveCapability,
  type CapabilitySourceProvider,
  type ResolveCapabilityInput,
  type SourceDiscovery,
} from "./resolver";

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update account",
  inputSchema: { type: "object" },
};

const tool: ToolCapability = {
  id: "salesforce.account.update@3",
  capabilityId: semantic.id,
  provider: "salesforce",
  version: "3",
  connectionType: "salesforce",
  operation: "sobjects.Account.patch",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: {
    kind: "crm_account",
    operation: "update",
    targetType: "salesforce_account",
  },
  scopes: ["api"],
  enabled: true,
};

const actor: ActorContext = {
  actorId: "actor_001",
  actorType: "human",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  roles: ["sales_manager"],
  permissions: ["crm:write"],
};

const input: ResolveCapabilityInput = {
  tenantId: actor.tenantId,
  workspaceId: actor.workspaceId,
  actor,
  intent: {
    capabilityId: semantic.id,
    input: { accountId: "acc_001", fields: { status: "active" } },
  } satisfies CapabilityIntent,
  context: { correlationId: "corr_001", origin: "workbench" },
};

const discovery: SourceDiscovery = {
  source: "host",
  provider: "salesforce",
  semanticCapability: semantic,
  toolCapability: tool,
  connectionId: "cnb_host_001",
  connectionRef: "cnb_host_001",
  scopes: ["api"],
  bindingAuthority: {
    kind: "host_binding",
    id: "cnb_host_001",
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    grantedScopes: ["api"],
    authorizationStatus: "active",
    health: "healthy",
  },
  transport: "host_api",
  handlerRef: "host-route:account-update",
};

const hostProvider: CapabilitySourceProvider = {
  source: "host",
  priority: 1,
  async discover() {
    return { discoveries: [discovery], capabilityFound: true };
  },
};

describe("resolver authority context", () => {
  it("preserves trusted tenant, workspace, actor, and binding authority", async () => {
    const result = await resolveCapability(
      { providers: [hostProvider], authorizationChecker: PERMISSIVE_AUTH },
      input
    );

    expect("resolved" in result && result.resolved).toBeTruthy();
    if (!("resolved" in result) || !result.resolved) throw new Error("expected resolution");

    expect(result.resolved.tenantId).toBe(input.tenantId);
    expect(result.resolved.workspaceId).toBe(input.workspaceId);
    expect(result.authority.actorId).toBe(input.actor.actorId);
    expect(result.authority.binding.id).toBe(discovery.connectionId);
    expect(result.authority.binding.kind).toBe("host_binding");
  });
});
