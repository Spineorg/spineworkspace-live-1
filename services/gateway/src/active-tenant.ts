/** Correlated to an outer tenant_users row; identity alone cannot reopen a disabled tenant. */
export const SQL_ACTIVE_MEMBERSHIP_TENANT = "EXISTS (SELECT 1 FROM tenants active_tenant WHERE active_tenant.id = tenant_users.tenant_id AND active_tenant.status = 'active')";
