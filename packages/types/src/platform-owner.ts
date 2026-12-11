/**
 * Internal Platform Owner — SpineWorkspace operating on itself as builder/operator.
 *
 * Distinct from Customer Zero (`iw-customer-zero`): Customer Zero is
 * SpineWorkspace exercising the product AS a customer. The platform tenant
 * carries builder-side continuity (dev/agent session history, tooling
 * evidence) and platform-operations context. Session-vault memory may only
 * ever resolve under this tenant — never under a customer tenant.
 */

/** Canonical internal Platform-Owner tenant id. */
export const INTERNAL_PLATFORM_TENANT_ID = "iw-platform";

export function isInternalPlatformTenant(tenantId: string | null | undefined): boolean {
  return tenantId === INTERNAL_PLATFORM_TENANT_ID;
}
