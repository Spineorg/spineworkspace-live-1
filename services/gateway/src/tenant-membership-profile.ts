import { resolveActiveTenantFromMembership } from "@spineworkspace/types";

export type MembershipRow = {
  id?: string;
  tenant_id: string | null;
  role?: string | null;
};

export type MembershipProfile = {
  tenant_id: string | null;
  id?: string;
  org_id: string | null;
  team_id: string | null;
  role: string;
  needsTenantSelection: boolean;
};

/**
 * D1 `tenant_users` is many-to-many: UNIQUE(tenant_id, principal_id).
 * A LIMIT 1 query is a silent first-tenant fallback. Resolve the active tenant
 * from the full membership set: none → empty, one → that tenant, many →
 * selected only if it is in the set.
 */
export function profileFromMembershipRows(
  rows: readonly MembershipRow[],
  selectedTenantId?: string | null
): MembershipProfile {
  const membershipTenantIds = rows
    .map((row) => row.tenant_id)
    .filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  const active = resolveActiveTenantFromMembership({
    membershipTenantIds,
    selectedTenantId,
  });
  if (!active.tenantId) {
    return {
      tenant_id: null,
      org_id: null,
      team_id: null,
      role: rows[0]?.role || "member",
      needsTenantSelection: active.needsTenantSelection,
    };
  }
  const row = rows.find((entry) => entry.tenant_id === active.tenantId);
  return {
    tenant_id: active.tenantId,
    id: row?.id,
    org_id: null,
    team_id: null,
    role: row?.role || "member",
    needsTenantSelection: false,
  };
}
