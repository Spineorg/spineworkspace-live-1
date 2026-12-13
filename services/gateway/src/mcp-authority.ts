/** Expressions are source constants, never caller data. Repeat this predicate in mutation/dispatch claims. */
export function currentMcpAuthority(
  tenant: string,
  workspace: string,
  actor: string,
  manage = true
): string {
  const roles = manage ? "'owner','admin'" : "'owner','admin','member','integrator','viewer'";
  return `EXISTS(SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id JOIN workspaces w ON w.tenant_id=t.id
    WHERE t.id=${tenant} AND w.id=${workspace} AND lower(trim(t.status))='active'
    AND lower(trim(m.status))='active' AND lower(trim(m.role)) IN (${roles})
    AND (m.principal_id=${actor} OR (m.id=${actor} AND COALESCE(m.principal_id,'')='')))`;
}
