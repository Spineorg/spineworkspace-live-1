/**
 * Operator role and scope vocabulary for the Platform Console.
 *
 * Operator roles are a namespace distinct from customer roles. A customer
 * administrator holds `admin` inside their own organization; that is not an
 * operator grant and never resolves to one. Only the roles listed here confer
 * console authority, and they are read from the verified identity record on the
 * server — never from a request header, query parameter or cookie payload.
 */

export const OPERATOR_ROLES = [
  "operator_viewer",
  "operator_support",
  "operator_admin",
  "operator_owner",
] as const;

export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export const OPERATOR_SCOPES = [
  "estate:read",
  "tenant:read",
  "tenant:write",
  "config:read",
  "config:write",
  "runtime:read",
  "runtime:recover",
  "registry:read",
  "connection:read",
  "data:read",
  "data:content",
  "agent:read",
  "execution:read",
  "execution:approve",
  "security:read",
  "security:write",
  "release:read",
  "release:publish",
  "commercial:read",
  "support:grant",
  "support:content",
] as const;

export type OperatorScope = (typeof OPERATOR_SCOPES)[number];

/**
 * Read-only baseline. Every operator role inherits it. Note that `data:content`
 * and `support:content` are deliberately absent: metadata is the default, and
 * customer business content needs a separate, explicit grant.
 */
const READ_SCOPES: readonly OperatorScope[] = [
  "estate:read",
  "tenant:read",
  "config:read",
  "runtime:read",
  "registry:read",
  "connection:read",
  "data:read",
  "agent:read",
  "execution:read",
  "security:read",
  "release:read",
  "commercial:read",
];

const ROLE_SCOPES: Record<OperatorRole, readonly OperatorScope[]> = {
  operator_viewer: READ_SCOPES,
  operator_support: [...READ_SCOPES, "support:grant"],
  operator_admin: [
    ...READ_SCOPES,
    "support:grant",
    "tenant:write",
    "config:write",
    "runtime:recover",
    "execution:approve",
  ],
  operator_owner: [
    ...READ_SCOPES,
    "support:grant",
    "support:content",
    "tenant:write",
    "config:write",
    "runtime:recover",
    "execution:approve",
    "data:content",
    "security:write",
    "release:publish",
  ],
};

export function isOperatorRole(value: unknown): value is OperatorRole {
  return typeof value === "string" && (OPERATOR_ROLES as readonly string[]).includes(value);
}

export function scopesForRole(role: OperatorRole): readonly OperatorScope[] {
  return ROLE_SCOPES[role];
}

export function roleHasScope(role: OperatorRole, scope: OperatorScope): boolean {
  return ROLE_SCOPES[role].includes(scope);
}

/** Human-readable label for the console chrome. */
export const OPERATOR_ROLE_LABELS: Record<OperatorRole, string> = {
  operator_viewer: "Operator · Viewer",
  operator_support: "Operator · Support",
  operator_admin: "Operator · Admin",
  operator_owner: "Operator · Owner",
};
