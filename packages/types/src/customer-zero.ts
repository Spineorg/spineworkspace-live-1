/**
 * Customer Zero — founder dogfood tenant id.
 * It is an ordinary tenant on the Dynamic Tenant Binding Fabric, not a product
 * default. Keep the id for denylist / fixtures. Do not branch live grants on it.
 */

/** Canonical Customer Zero tenant id (D1, MCP, continuity-tool-server). */
export const CUSTOMER_ZERO_TENANT_ID = "iw-customer-zero";

/** Legacy alias — gateway/frontend previously used this id. */
export const CUSTOMER_ZERO_LEGACY_TENANT_ID = "tenant-iw-101";

export const CUSTOMER_ZERO_DOMAIN = "spineworkspace.com";

export const CUSTOMER_ZERO_FOUNDER_EMAILS = [
  "nirmal@spineworkspace.com",
  "connect@spineworkspace.com",
  "founder@spineworkspace.com",
] as const;

/**
 * Deployment-overridable Customer Zero boundary. The constants above are the
 * canonical SpineWorkspace defaults; other deployments (and tests) supply their
 * own domain/emails via env or options — the helpers below never bake the IW
 * values into a caller that passes its own.
 */
export interface CustomerZeroBoundary {
  domain?: string;
  emails?: readonly string[];
}

export function resolveCustomerZeroDomain(
  env?: { CUSTOMER_ZERO_DOMAIN?: string } | Record<string, string | undefined>,
  override?: string
): string {
  return (override ?? env?.CUSTOMER_ZERO_DOMAIN ?? CUSTOMER_ZERO_DOMAIN).toLowerCase();
}

export function resolveCustomerZeroEmails(
  env?: { CUSTOMER_ZERO_FOUNDER_EMAILS?: string } | Record<string, string | undefined>,
  override?: readonly string[]
): readonly string[] {
  const fromEnv = env?.CUSTOMER_ZERO_FOUNDER_EMAILS?.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return override ?? (fromEnv?.length ? fromEnv : CUSTOMER_ZERO_FOUNDER_EMAILS);
}

export function isCustomerZeroTenant(tenantId: string | null | undefined): boolean {
  if (!tenantId) return false;
  return tenantId === CUSTOMER_ZERO_TENANT_ID || tenantId === CUSTOMER_ZERO_LEGACY_TENANT_ID;
}

/** Normalize legacy tenant id to canonical Customer Zero id. */
export function resolveCustomerZeroTenantId(tenantId: string): string {
  return tenantId === CUSTOMER_ZERO_LEGACY_TENANT_ID ? CUSTOMER_ZERO_TENANT_ID : tenantId;
}

export function isCustomerZeroEmail(
  email: string | null | undefined,
  boundary?: CustomerZeroBoundary
): boolean {
  if (!email) return false;
  const domain = email.split("@")[1]?.toLowerCase();
  return domain === resolveCustomerZeroDomain(undefined, boundary?.domain);
}
