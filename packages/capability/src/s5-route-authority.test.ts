import { describe, expect, it } from "vitest";
import {
  authorizeConfiguredRoute, S5Denied,
  type AdapterResourceOperation, type CanonicalResourceCapability,
  type DelegationCeiling, type RouteBinding, type S5DispatchRequest,
} from "./s5-route-authority";

const capability: CanonicalResourceCapability = {
  id: "crm.account.update@3",
  capabilityId: "crm.account.update",
  resourceType: "crm.account",
  businessObject: "account",
  action: "update",
  providerRef: "${provider:crm:account}",
  traits: ["tenantScoped", "approvalRequired", "sourceReadback", "reconciliationRequired"],
};
const adapters: AdapterResourceOperation[] = [
  { provider: "salesforce", resourceType: "crm.account", action: "update", operation: "sobjects.Account.patch", version: "3", traits: ["oauthConnection"] },
  { provider: "hubspot", resourceType: "crm.account", action: "update", operation: "crm.companies.basicApi.update", version: "2", traits: ["oauthConnection"] },
  { provider: "attio", resourceType: "crm.account", action: "update", operation: "records.update", version: "1", traits: ["oauthConnection"] },
];
const request: S5DispatchRequest = {
  tenantId: "tenant-A", workspaceId: "workspace-A", accountId: "account-1",
  capabilityId: "crm.account.update", requiredScopes: ["crm:write"], approved: true,
  principal: {
    actorId: "user-1", actorType: "human",
    tenantId: "tenant-A", workspaceId: "workspace-A", scopes: ["crm:read", "crm:write"],
  },
};
const binding: RouteBinding = {
  tenantId: "tenant-A", workspaceId: "workspace-A", accountId: "account-1",
  capabilityId: "crm.account.update", resourceType: "crm.account",
  provider: "salesforce", toolCapabilityId: "adapter.salesforce.crm.account.update@3",
  connectionId: "connection-1", state: "active",
  authorizedScopes: ["crm:write"], transport: "mcp",
};
const delegation: DelegationCeiling = {
  tenantId: "tenant-A", workspaceId: "workspace-A", delegateId: "twin-1",
  parentActorId: "user-1", parentScopes: ["crm:read", "crm:write"],
  delegatedScopes: ["crm:write"], capabilityIds: ["crm.account.update"],
  expiresAt: "2099-01-01T00:00:00Z",
};
const authorize = (
  options: {
    req?: S5DispatchRequest; route?: RouteBinding | null;
    candidateAdapters?: AdapterResourceOperation[];
    def?: CanonicalResourceCapability;
  } = {}
) => authorizeConfiguredRoute({
  request: options.req ?? request, binding: options.route === undefined ? binding : options.route,
  adapters: options.candidateAdapters ?? adapters,
  capability: options.def ?? capability,
  now: new Date("2026-10-13T00:00:00Z"),
});

describe("S5 — end-user and agent route authorization proof", () => {
  it("authorizes only an explicit approved scope and binds adapter to the approved route", () => {
    const route = authorize();
    expect(route.capabilityId).toBe("crm.account.update");
    expect(route.adapter.operation).toBe("sobjects.Account.patch");
    expect(route.toolCapabilityId).toBe(binding.toolCapabilityId);
    expect(route.tenantId).toBe(request.tenantId);
    expect(route.accountId).toBe(request.accountId);
  });

  it.each(["revoked", "expired", "disconnected", "degraded"] as const)(
    "rejects a %s binding before provider operation dispatch", (state) => {
      expect(() => authorize({ route: { ...binding, state } })).toThrowError(S5Denied);
      expect(() => authorize({ route: { ...binding, state } })).toThrowError("binding_revoked");
    }
  );

  it("denies other-tenant and other-workspace MCP/plugin/host routes", () => {
    for (const route of [
      { ...binding, tenantId: "tenant-B" },
      { ...binding, workspaceId: "workspace-B" },
      { ...binding, accountId: "account-2" },
    ]) expect(() => authorize({route})).toThrow("unbound_scope");
    expect(() => authorize({route:{...binding,transport:"plugin",tenantId:"tenant-B"}})).toThrow("unbound_scope");
    expect(() => authorize({route:{...binding,transport:"host_api",workspaceId:"workspace-B"}})).toThrow("unbound_scope");
  });

  it("does not let AI agents or Twin act beyond the delegated ceiling", () => {
    const agent: S5DispatchRequest = {
      ...request,
      principal: { ...request.principal, actorId: "twin-1", actorType: "twin", scopes: ["crm:write"] },
    };
    expect(() => authorize({req:agent})).toThrow("delegation_denied");
    expect(authorize({req:{...agent, delegation}}).capabilityId).toBe("crm.account.update");
    expect(() => authorize({req:{...agent, delegation:{...delegation, delegatedScopes:["crm:read"]}}})).toThrow("delegation_denied");
    expect(() => authorize({req:{...agent, delegation:{...delegation, tenantId:"tenant-B"}}})).toThrow("delegation_denied");
    expect(() => authorize({req:{...agent, delegation:{...delegation, expiresAt:"2025-01-01T00:00:00Z"}}})).toThrow("delegation_denied");
    expect(() => authorize({req:{...agent, delegation:{...delegation, capabilityIds:["crm.account.read"]}}})).toThrow("delegation_denied");
  });

  it("enforces approval, capability, account scopes and adapter presence independently of model/tool selection", () => {
    expect(() => authorize({req:{...request,approved:false}})).toThrow("approval_required");
    expect(() => authorize({req:{...request,capabilityId:"crm.account.delete"}})).toThrow("capability_denied");
    expect(() => authorize({req:{...request,requiredScopes:["crm:admin"]}})).toThrow("capability_denied");
    expect(() => authorize({candidateAdapters:[]})).toThrow("adapter_not_found");
    expect(() => authorize({route:null})).toThrow("unbound_scope");
  });

  it("changes only adapter when tenant route uses HubSpot or Attio", () => {
    for (const name of ["hubspot", "attio"] as const) {
      const route = authorize({route:{...binding,provider:name,
        toolCapabilityId:`adapter.${name}.crm.account.update@1`}});
      expect(route.capabilityId).toBe("crm.account.update");
      expect(route.resourceType).toBe("crm.account");
      expect(route.adapter.provider).toBe(name);
      expect(route.adapter.operation).toBe(adapters.find(x=>x.provider===name)?.operation);
    }
  });

  it("rejects provider literals in a canonical providerRef", () => {
    expect(() => authorize({def:{...capability,providerRef:"salesforce"}})).toThrow("capability_denied");
  });
});
