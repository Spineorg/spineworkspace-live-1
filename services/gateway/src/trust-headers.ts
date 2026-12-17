/**
 * Gateway trust headers.
 *
 * Downstream handlers and sibling Workers treat these headers as assertions
 * made by the Gateway after it verified the session. A browser- or
 * caller-supplied copy must never pass through: the Gateway deletes every one
 * of them from the inbound request before it stamps its own values.
 */
export const GATEWAY_TRUST_HEADERS = [
  // identity / membership (re-stamped by the Gateway when known)
  "x-tenant-id",
  "x-user-id",
  "x-user-role",
  "x-user-email",
  "x-org-id",
  "x-team-id",
  "x-oauth-scope",
  "x-host-adapter",
  // actor authority consumed by discovery, govern, pipeline, tenants
  "x-actor-access",
  "x-actor-id",
  "x-actor-type",
  "x-actor-roles",
  "x-actor-permissions",
  "x-workspace-id",
  // internal service assertions (set only by the Gateway on internal hops)
  "x-iw-gateway-auth",
  "x-iw-gateway-assertion",
  "x-iw-gateway-context",
  "x-iw-context-assertion",
  "x-service-secret",
  "cf-worker",
] as const;

/** Remove every caller-supplied trust header (mutates and returns `headers`). */
export function stripClientTrustHeaders(headers: Headers): Headers {
  for (const name of GATEWAY_TRUST_HEADERS) headers.delete(name);
  return headers;
}

export type ActorAccessLevel = "read" | "operate" | "admin";

const ADMIN_ROLES = new Set([
  "owner",
  "admin",
  "administrator",
  "platform-admin",
  "platform_admin",
  "tenant-admin",
  "tenant_admin",
  "super-admin",
  "superadmin",
]);
const OPERATE_ROLES = new Set([
  "member",
  "editor",
  "operator",
  "manager",
  "contributor",
  "analyst",
  "approver",
]);

/**
 * Access level from the verified membership role. Unknown, empty, viewer,
 * guest and host roles stay `read` (fail closed).
 */
export function accessLevelForRole(role: string | null | undefined): ActorAccessLevel {
  const normalized = String(role ?? "").trim().toLowerCase();
  if (ADMIN_ROLES.has(normalized)) return "admin";
  if (OPERATE_ROLES.has(normalized)) return "operate";
  return "read";
}
