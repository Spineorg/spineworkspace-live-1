/**
 * One Access role → domain grants (membership-v1).
 *
 * Single source for the authority resolver (projection claims) and the
 * universal entry response (`allowed_domains`). A subdomain never grants
 * authority: these grants alone decide which domains a principal may project.
 *
 * Unchanged semantics from the inline map in index.ts (pre-topology-C):
 * owner/admin get every listed department; member gets account-success +
 * personal. NOTE: owner/admin = "all listed domains" regardless of tenant
 * config, and the list includes all supported solution domains, excluding brandstore.
 */

import {
  DOMAIN_REQUEST_HEADER,
  DOMAIN_REQUEST_PARAM,
  canonicalDomainIds,
  resolveRequestedDomain,
  type RequestedDomain,
} from "@spineworkspace/workbench-config";

/** Web proxy host hint (apps/web lib/entry-context.ts PROJECTION_HINT_HEADER). */
export const PROJECTION_HINT_HEADER = "x-iw-projection-hint";

// Retained public exports delegate to the shared membership owner policy.
export {
  MEMBERSHIP_DEPARTMENTS as ALL_DEPARTMENTS,
  MEMBERSHIP_ROLE_GRANTS as ROLE_GRANTS,
  membershipDomainGrant as roleGrantFor,
  type MembershipDomainGrant as RoleGrant,
} from "@spineworkspace/workbench-config";
import { membershipDomainGrant as roleGrantFor } from "@spineworkspace/workbench-config";

/**
 * Entity field ids no projection may carry, at any nesting depth (the
 * projection data policy matches a denied id against every path leaf).
 */
export const CREDENTIAL_FIELD_IDS: readonly string[] = [
  "password", "password_hash", "secret", "client_secret", "api_key", "apikey",
  "access_token", "refresh_token", "id_token", "session_token", "token",
  "private_key", "credentials",
];

export interface MembershipFieldPolicy {
  allowedFieldIds: string[];
  deniedFieldIds: string[];
}

/**
 * Field-level projection policy for a membership-v1 grant.
 *
 * Field ids are entity field paths (name, status, metadata.health_score…),
 * never department ids. Row scope is already bounded by tenant and the
 * role's department grant, so every membership role sees the canonical
 * record fields; credential-shaped fields are always redacted. (Passing
 * department ids here redacted every entity down to {id, entity_type},
 * which the web projection contract correctly rejects.)
 */
export function fieldPolicyForRole(_role: string | null | undefined): MembershipFieldPolicy {
  return { allowedFieldIds: ["*"], deniedFieldIds: [...CREDENTIAL_FIELD_IDS] };
}

/** Canonical domain ids a role may project into (aliases collapsed). */
export function allowedDomainsForRole(role: string | null | undefined, membershipMetadata?: unknown): string[] {
  return canonicalDomainIds(roleGrantFor(role, membershipMetadata).departments);
}

function hostnameOf(origin: string | null): string | null {
  if (!origin) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return null;
  }
}

/**
 * The domain a request *asks* for: `?domain=` > `x-spine-domain` (or the web
 * proxy's projection hint) > the browser Origin's `<domain>.spineworkspace.com`.
 * Pass `param` to override the query source (e.g. `?projection=`).
 */
export function requestedDomainFromRequest(
  request: Request,
  options: { param?: string | null; host?: string | null } = {}
): RequestedDomain {
  const url = new URL(request.url);
  return resolveRequestedDomain({
    param: options.param ?? url.searchParams.get(DOMAIN_REQUEST_PARAM),
    header: request.headers.get(DOMAIN_REQUEST_HEADER) ?? request.headers.get(PROJECTION_HINT_HEADER),
    host: options.host ?? hostnameOf(request.headers.get("Origin")),
  });
}

/**
 * Internal-company tenants (IW's own). Configured, never inferred from a host,
 * a request header or a tenant name. Unset ⇒ no tenant is internal.
 */
export function isInternalCompanyTenant(
  env: { INTERNAL_COMPANY_TENANT_IDS?: string } | null | undefined,
  tenantId: string | null | undefined
): boolean {
  if (!tenantId) return false;
  const configured = (env?.INTERNAL_COMPANY_TENANT_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return configured.includes(tenantId);
}
