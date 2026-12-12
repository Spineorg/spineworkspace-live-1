/**
 * D1 `tenant_users` is a membership association, not a principal record.
 *
 * `id` is the membership row id. `principal_id` is the verified person.
 * One principal may belong to many tenants with independent roles.
 * Unique authority: UNIQUE(tenant_id, principal_id) and UNIQUE(tenant_id, email).
 */

export const TENANT_MEMBERSHIP_ROW_PREFIX = "mem:";

export function tenantMembershipRowId(tenantId: string, principalId: string): string {
  return `${TENANT_MEMBERSHIP_ROW_PREFIX}${tenantId.trim()}:${principalId.trim()}`;
}

export function isTenantMembershipRowId(value: string): boolean {
  return value.startsWith(TENANT_MEMBERSHIP_ROW_PREFIX);
}

/**
 * SQL predicate: this principal across tenants.
 * A membership row id is a legacy principal only when no explicit binding exists.
 * Bind: principalId, principalId
 */
export const SQL_PRINCIPAL_MATCH = "(principal_id = ? OR (id = ? AND COALESCE(principal_id, '') = ''))";

/**
 * SQL predicate: this principal's membership in a tenant.
 * Bind: tenantId, principalId, principalId
 */
export const SQL_TENANT_PRINCIPAL_MATCH = `tenant_id = ? AND ${SQL_PRINCIPAL_MATCH}`;

export function membershipPrincipalId(row: {
  id?: string | null;
  principal_id?: string | null;
}): string | null {
  const principal = row.principal_id?.trim();
  if (principal) return principal;
  const id = row.id?.trim();
  if (!id || isTenantMembershipRowId(id)) return id || null;
  return id;
}
