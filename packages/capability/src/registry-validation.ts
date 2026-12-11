import type {
  SemanticCapability,
  ToolCapability,
  CapabilityRouteDescriptor,
  ConnectionBinding,
} from "./contracts";
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 500;
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 500 && value.every(text);
const member = (value: unknown, values: readonly string[]) =>
  typeof value === "string" && values.includes(value);
const schema = (value: unknown) => record(value) && Object.keys(value).length > 0;
export function isRegistrySemantic(value: unknown): value is SemanticCapability {
  return (
    record(value) &&
    text(value.id) &&
    text(value.domain) &&
    text(value.name) &&
    typeof value.description === "string" &&
    schema(value.inputSchema) &&
    (value.outputSchema === undefined || schema(value.outputSchema)) &&
    (value.evidenceRequirements === undefined || strings(value.evidenceRequirements)) &&
    (value.policyRefs === undefined || strings(value.policyRefs))
  );
}
export function isRegistryTool(value: unknown): value is ToolCapability {
  if (!record(value) || !record(value.effectSignature)) return false;
  return (
    ["id", "capabilityId", "provider", "version", "connectionType", "operation"].every((key) =>
      text(value[key])
    ) &&
    schema(value.inputSchema) &&
    (value.outputSchema === undefined || schema(value.outputSchema)) &&
    strings(value.scopes) &&
    typeof value.enabled === "boolean" &&
    member(value.riskClass, ["read", "low", "medium", "high", "critical"]) &&
    member(value.reversibility, ["reversible", "compensatable", "irreversible"]) &&
    text(value.effectSignature.kind) &&
    text(value.effectSignature.targetType) &&
    member(value.effectSignature.operation, [
      "read",
      "create",
      "update",
      "delete",
      "send",
      "transition",
    ]) &&
    (value.sourceKind === undefined ||
      member(value.sourceKind, [
        "host",
        "managed",
        "iw-native",
        "spine-canonical",
        "spine-cache",
      ])) &&
    (value.route === undefined || member(value.route, ["connector", "mcp_pool", "spine_plane"])) &&
    (value.transport === undefined ||
      member(value.transport, ["mcp", "host_api", "native_oauth", "local", "a2a"]))
  );
}
export function isRegistryRoute(value: unknown): value is CapabilityRouteDescriptor {
  return (
    record(value) &&
    ["routeId", "capabilityId", "connectionBindingId", "toolOrActionName"].every((key) =>
      text(value[key])
    ) &&
    member(value.transport, ["mcp", "host_api", "native_oauth", "local", "a2a"]) &&
    member(value.riskClass, ["read", "draft", "internal_write", "external_write"]) &&
    typeof value.requiresApproval === "boolean" &&
    strings(value.allowedRoles) &&
    strings(value.allowedTaskTypes) &&
    (value.estimatedCost === undefined || text(value.estimatedCost)) &&
    (value.latencyClass === undefined || member(value.latencyClass, ["fast", "standard", "slow"]))
  );
}
export function isRegistryBinding(value: unknown): value is ConnectionBinding {
  return (
    record(value) &&
    ["id", "tenantId", "workspaceId", "host", "capabilityVersion"].every((key) =>
      text(value[key])
    ) &&
    member(value.transport, ["mcp", "host_api", "native_oauth", "local", "a2a"]) &&
    member(value.authorizationStatus, ["active", "expired", "revoked", "degraded"]) &&
    member(value.health, ["healthy", "degraded", "unavailable"]) &&
    strings(value.grantedScopes) &&
    strings(value.policyRefs) &&
    text(value.discoveredAt) &&
    Number.isFinite(Date.parse(value.discoveredAt)) &&
    (value.expiresAt === undefined ||
      (text(value.expiresAt) && Number.isFinite(Date.parse(value.expiresAt))))
  );
}
