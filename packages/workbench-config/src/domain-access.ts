import { canonicalDomainIds } from "./domain-resolution";
import { WORK_PROJECTIONS } from "./domain-estate";
import { workProfileFromMetadata } from "./work-profile";

/** Routing catalog is the authority for operational identifiers; aliases are not grants. */
export const MANAGED_DOMAIN_CATALOG = WORK_PROJECTIONS.filter(
  (entry) =>
    entry.projectionId && entry.projectionId !== "personal" && entry.projectionId !== "brandstore"
).map((entry) => ({ id: entry.projectionId!, label: entry.title }));
export type DomainAccessRole = "viewer" | "contributor" | "revoked";
export interface DomainAccessDecision {
  role: DomainAccessRole;
  decisionId: string;
  changedAt: string;
  changedBy: string;
}
export interface DomainAccessPolicy {
  version: 1;
  grants: Record<string, DomainAccessDecision>;
}
export function membershipMetadataObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
/** null = legacy membership. Invalid explicit authority fails closed, never falls back. */
export function domainAccessPolicy(value: unknown): DomainAccessPolicy | null | "invalid" {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return "invalid";
    }
  }
  if (value != null && (typeof value !== "object" || Array.isArray(value))) return "invalid";
  const metadata = membershipMetadataObject(value);
  if (!Object.hasOwn(metadata, "domain_roles")) return null;
  const raw = metadata.domain_roles;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "invalid";
  const policy = raw as Record<string, unknown>;
  if (
    policy.version !== 1 ||
    !policy.grants ||
    typeof policy.grants !== "object" ||
    Array.isArray(policy.grants)
  )
    return "invalid";
  const grants: Record<string, DomainAccessDecision> = {};
  for (const [domain, rawDecision] of Object.entries(policy.grants)) {
    if (
      !MANAGED_DOMAIN_CATALOG.some((entry) => entry.id === domain) ||
      !rawDecision ||
      typeof rawDecision !== "object" ||
      Array.isArray(rawDecision)
    )
      return "invalid";
    const decision = rawDecision as Record<string, unknown>;
    if (
      !["viewer", "contributor", "revoked"].includes(String(decision.role)) ||
      typeof decision.decisionId !== "string" ||
      !decision.decisionId ||
      typeof decision.changedBy !== "string" ||
      !decision.changedBy ||
      typeof decision.changedAt !== "string" ||
      !Number.isFinite(Date.parse(decision.changedAt))
    )
      return "invalid";
    grants[domain] = {
      role: decision.role as DomainAccessRole,
      decisionId: decision.decisionId,
      changedAt: decision.changedAt,
      changedBy: decision.changedBy,
    };
  }
  return { version: 1, grants };
}
export const MEMBERSHIP_DEPARTMENTS: readonly string[] = [
  "account-success",
  "technical-account-success",
  "sales",
  "founder",
  "founderops",
  "operations",
  "businessops",
  "bizops",
  "ops",
  "finance",
  "revops",
  "marketing",
  "content",
  "campaigns",
  "engineering",
  "productengineering",
  "product",
  "support",
  "service",
  "legal",
  "humanresources",
  "personal",
  "business-intelligence",
  "book-of-records",
  "knowledge-management",
];
const elevatedPermissions = [
  "work:read",
  "work:write",
  "spine:store:propose",
  "twin:ask",
  "twin:assign",
  "proposal:approve",
  "platform:governance:read",
];
export interface MembershipDomainGrant {
  departments: string[];
  permissions: string[];
}
export const MEMBERSHIP_ROLE_GRANTS: Readonly<Record<string, MembershipDomainGrant>> = {
  owner: { departments: [...MEMBERSHIP_DEPARTMENTS], permissions: [...elevatedPermissions] },
  admin: { departments: [...MEMBERSHIP_DEPARTMENTS], permissions: [...elevatedPermissions] },
  member: { departments: ["account-success", "personal"], permissions: ["work:read"] },
};
function legacyGrant(role: string | null | undefined, value?: unknown): MembershipDomainGrant {
  const base =
    role && Object.hasOwn(MEMBERSHIP_ROLE_GRANTS, role)
      ? MEMBERSHIP_ROLE_GRANTS[role]
      : MEMBERSHIP_ROLE_GRANTS.member;
  const complete = { departments: [...base.departments], permissions: [...base.permissions] };
  if (value === undefined) return complete;
  const profile = workProfileFromMetadata(value);
  if (profile && (role === "owner" || role === "admin")) return complete;
  const allowed = membershipMetadataObject(value).allowed_domains;
  const selected = profile ? [profile.projectionId, "personal"] : ["personal"];
  const eligible = canonicalDomainIds([
    ...base.departments,
    ...(Array.isArray(allowed) ? allowed.filter((d): d is string => typeof d === "string") : []),
  ]);
  return {
    departments: [...new Set(selected.filter((id) => eligible.includes(id)))],
    permissions: [...base.permissions],
  };
}
export function membershipDomainGrant(
  role: string | null | undefined,
  value?: unknown
): MembershipDomainGrant {
  const legacy = legacyGrant(role, value),
    policy = domainAccessPolicy(value);
  if (policy === null) return legacy;
  if (policy === "invalid") return { departments: ["personal"], permissions: ["work:read"] };
  const departments = new Set(canonicalDomainIds(legacy.departments));
  for (const [domain, decision] of Object.entries(policy.grants)) {
    if (decision.role === "revoked") departments.delete(domain);
    else departments.add(domain);
  }
  // Global projection claims cannot carry a union of domain write permissions.
  // A single viewer/revoked domain requires domain-specific authorization at writes.
  const restricted = Object.values(policy.grants).some(
    (decision) => decision.role !== "contributor"
  );
  return {
    departments: [...departments],
    permissions: [
      ...(restricted
        ? legacy.permissions.filter(
            (permission) => permission === "work:read" || permission === "platform:governance:read"
          )
        : legacy.permissions),
      // Preserve the independently retained Personal Work permission set.
      // These markers are projected only for Personal Work, never globally.
      ...legacy.permissions.map((permission) => `domain-personal-permission:${permission}`),
      ...[...new Set([...departments, ...Object.keys(policy.grants)])]
        .filter((domain) => domain !== "personal")
        .map((domain) => `domain-role:${domain}:${effectiveDomainAccess(role, value, domain)}`),
    ],
  };
}
/** Resolve preparation controls only for one already-authorized projection.
 * Markers arrive from current membership authority; they never grant execution.
 */
export function permissionsForDomain(
  permissions: readonly string[],
  domain: string | null
): string[] {
  const ordinary = permissions.filter(
    (permission) =>
      !permission.startsWith("domain-role:") &&
      !permission.startsWith("domain-personal-permission:")
  );
  if (!domain) return ordinary;
  if (domain === "personal") {
    const inherited = permissions
      .filter((permission) => permission.startsWith("domain-personal-permission:"))
      .map((permission) => permission.slice("domain-personal-permission:".length));
    return inherited.length ? inherited : ordinary;
  }
  const prefix = `domain-role:${canonicalDomainIds([domain])[0]}:`;
  const marker = permissions.find((permission) => permission.startsWith(prefix));
  if (!marker) return ordinary;
  const role = marker.slice(prefix.length);
  if (role === "revoked") return [];
  if (role === "viewer") return ordinary.filter((permission) => permission === "work:read");
  return role === "contributor"
    ? [
        ...new Set([
          ...ordinary,
          "work:read",
          "work:write",
          "spine:store:propose",
          "twin:ask",
          "twin:assign",
        ]),
      ]
    : [];
}
export function effectiveDomainAccess(
  role: string | null | undefined,
  metadata: unknown,
  domain: string
): DomainAccessRole {
  const id = canonicalDomainIds([domain])[0],
    policy = domainAccessPolicy(metadata);
  if (policy === "invalid") return "revoked";
  if (policy?.grants[id]) return policy.grants[id].role;
  if (!canonicalDomainIds(legacyGrant(role, metadata).departments).includes(id)) return "revoked";
  return role === "owner" || role === "admin" ? "contributor" : "viewer";
}

/** Injected into executable-plan checks by trusted application composition. */
export function executableDomainAccess(role: string, metadata: unknown, domainId?: string):
  "unrestricted" | "context_required" | "invalid" | "denied" | "contributor" {
  const policy = domainAccessPolicy(metadata);
  if (policy === "invalid") return "invalid";
  if (!domainId) return policy ? "context_required" : "unrestricted";
  if (!MANAGED_DOMAIN_CATALOG.some(domain => domain.id === domainId)) return "invalid";
  return effectiveDomainAccess(role, metadata, domainId) === "contributor" ? "contributor" : "denied";
}
