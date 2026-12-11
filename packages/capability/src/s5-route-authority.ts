/**
 * S5 binding / delegation preflight, independent of execution transport.
 *
 * Workbench, Twin, MCP, plugins, models and agents submit only a semantic
 * capability. This runtime resolves a tenant-owned route. The selected
 * provider, operation and tool ID exist only in an adapter execution plan.
 *
 * This preflight is additive. It MUST be called at the trusted dispatch
 * boundary with fresh authority from One Auth/One Access, not data supplied
 * by the client or by an LLM. It is NOT an authorization token.
 */
export interface CanonicalResourceCapability {
  readonly id: string;
  readonly capabilityId: string;
  readonly businessObject: string;
  readonly resourceType: string;
  readonly action: string;
  readonly providerRef: string;
  readonly traits: readonly ("tenantScoped" | "approvalRequired" | "sourceReadback" | "reconciliationRequired")[];
}
export interface S5Principal {
  readonly actorId: string;
  readonly actorType: "human" | "agent" | "twin" | "service";
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly scopes: readonly string[];
}
export interface DelegationCeiling {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly delegateId: string;
  readonly parentActorId: string;
  /** Verified maximum assigned by authority service, never self-declared. */
  readonly parentScopes: readonly string[];
  readonly delegatedScopes: readonly string[];
  readonly capabilityIds: readonly string[];
  readonly expiresAt: string;
}
export interface RouteBinding {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly accountId: string;
  readonly capabilityId: string;
  readonly resourceType: string;
  readonly provider: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;
  readonly state: "active" | "revoked" | "disconnected" | "expired" | "degraded";
  readonly authorizedScopes: readonly string[];
  /** Transport is independently discovered; none grant automatic trust. */
  readonly transport: "connector" | "mcp" | "plugin" | "agent" | "host_api";
}
export interface AdapterResourceOperation {
  readonly provider: string;
  readonly resourceType: string;
  readonly action: string;
  readonly operation: string;
  readonly version: string;
  readonly traits: readonly string[];
}
export interface S5DispatchRequest {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly accountId: string;
  readonly capabilityId: string;
  readonly requiredScopes: readonly string[];
  readonly principal: S5Principal;
  readonly delegation?: DelegationCeiling;
  readonly approved: boolean;
}
export interface ProviderExecutionRoute {
  readonly capabilityId: string;
  readonly resourceType: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly accountId: string;
  readonly connectionId: string;
  readonly toolCapabilityId: string;
  readonly adapter: AdapterResourceOperation;
  readonly traits: CanonicalResourceCapability["traits"];
}
export type S5DenialCode =
  | "unbound_scope" | "binding_revoked" | "capability_denied"
  | "delegation_denied" | "approval_required" | "adapter_not_found";
export class S5Denied extends Error {
  constructor(readonly code: S5DenialCode) {
    super(code);
    this.name = "S5Denied";
  }
}

const providerRef = /^\$\{provider:([a-z0-9_-]+):([a-z0-9_-]+)\}$/;
const containsAll = (granted: readonly string[], needed: readonly string[]) =>
  needed.every((scope) => granted.includes(scope));

/**
 * Explicit route lookup, not fallback or preference-based selection. Selection
 * from a fresh tenant/workspace/account binding must happen before this call.
 * This function is intentionally synchronous and side-effect-free, so tests
 * can exercise denial without contacting external providers.
 */
export function authorizeConfiguredRoute(input: {
  readonly request: S5DispatchRequest;
  readonly capability: CanonicalResourceCapability;
  readonly binding: RouteBinding | null;
  readonly adapters: readonly AdapterResourceOperation[];
  readonly now?: Date;
}): ProviderExecutionRoute {
  const { request, capability, binding } = input;
  const now = input.now ?? new Date();
  if (!request.tenantId || !request.workspaceId || !request.accountId ||
      !request.principal.actorId || !binding ||
      request.principal.tenantId !== request.tenantId ||
      request.principal.workspaceId !== request.workspaceId ||
      binding.tenantId !== request.tenantId ||
      binding.workspaceId !== request.workspaceId ||
      binding.accountId !== request.accountId)
    throw new S5Denied("unbound_scope");

  if (binding.state !== "active") throw new S5Denied("binding_revoked");
  if (capability.capabilityId !== request.capabilityId ||
      binding.capabilityId !== request.capabilityId ||
      binding.resourceType !== capability.resourceType ||
      !containsAll(request.principal.scopes, request.requiredScopes) ||
      !containsAll(binding.authorizedScopes, request.requiredScopes))
    throw new S5Denied("capability_denied");

  const ref = providerRef.exec(capability.providerRef);
  if (!ref || `${ref[1]}.${ref[2]}` !== capability.resourceType)
    throw new S5Denied("capability_denied");

  // Delegation must never add power. AI host, MCP transport and model identity
  // do not alter this ceiling.
  if (request.principal.actorType !== "human") {
    const d = request.delegation;
    if (!d || d.tenantId !== request.tenantId ||
        d.workspaceId !== request.workspaceId ||
        d.delegateId !== request.principal.actorId ||
        !d.parentActorId || d.parentActorId === d.delegateId ||
        !Number.isFinite(Date.parse(d.expiresAt)) ||
        Date.parse(d.expiresAt) <= now.getTime() ||
        !d.capabilityIds.includes(request.capabilityId) ||
        !containsAll(d.parentScopes, d.delegatedScopes) ||
        !containsAll(d.delegatedScopes, request.requiredScopes) ||
        !containsAll(d.delegatedScopes, request.principal.scopes))
      throw new S5Denied("delegation_denied");
  }

  if (capability.traits.includes("approvalRequired") && !request.approved)
    throw new S5Denied("approval_required");

  const adapter = input.adapters.find(
    (x) => x.provider === binding.provider &&
      x.resourceType === capability.resourceType &&
      x.action === capability.action
  );
  if (!adapter || !adapter.operation || !binding.connectionId ||
      !binding.toolCapabilityId) throw new S5Denied("adapter_not_found");

  return Object.freeze({
    capabilityId: request.capabilityId,
    resourceType: capability.resourceType,
    tenantId: request.tenantId,
    workspaceId: request.workspaceId,
    accountId: request.accountId,
    connectionId: binding.connectionId,
    toolCapabilityId: binding.toolCapabilityId,
    adapter,
    traits: capability.traits,
  });
}
