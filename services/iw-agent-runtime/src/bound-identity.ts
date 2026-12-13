/**
 * Agent runtime identity is membership, not a deploy pin.
 * One tenant, many users: tenant_id and user_id are independent bindings.
 * Missing either value is a closed failure — never Customer Zero or "system".
 */

export function requireAgentTenantId(value: unknown, label = "agent"): string {
  const tenantId = typeof value === "string" ? value.trim() : "";
  if (!tenantId) {
    throw new Error(`TENANT_REQUIRED: ${label} has no verified tenant binding`);
  }
  return tenantId;
}

export function requireAgentPrincipalId(value: unknown, label = "agent"): string {
  const principalId = typeof value === "string" ? value.trim() : "";
  if (!principalId) {
    throw new Error(`PRINCIPAL_REQUIRED: ${label} has no verified principal binding`);
  }
  return principalId;
}
