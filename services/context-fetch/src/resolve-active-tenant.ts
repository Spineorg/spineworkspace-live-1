/** D1 tenants table uses `tenant_id` (PK) and `tenant_slug` (unique alias). */
export async function resolveActiveTenant(
  db: D1Database,
  tenantId: string
): Promise<{ status: string; registryTenantId: string } | null> {
  const row = await db
    .prepare(
      `SELECT status, tenant_id, tenant_slug
         FROM tenants
        WHERE tenant_id = ?1 OR tenant_slug = ?1
        LIMIT 1`
    )
    .bind(tenantId)
    .first<{ status: string; tenant_id: string; tenant_slug: string }>();
  if (!row) return null;
  const registryTenantId = row.tenant_id.trim();
  return { status: row.status, registryTenantId };
}
