/**
 * Domain Workbenches — canonical mapping of external surfaces to subdomains.
 *
 * Each workbench represents a role-specific projection into the Self-Organizing Workspace.
 * The user only sees their role's views; infrastructure belongs to the System Path.
 *
 * Source: docs/architecture/CANONICAL_ARCHITECTURE_SPEC.md §3, §17
 */

export interface DomainWorkbench {
  slug: string;
  label: string;
  hostname: string;
  primaryFocus: string;
  roleKey: string;
}

export interface InternalSurface {
  slug: string;
  label: string;
  hostname: string;
  purpose: string;
}

export interface CommonPlatformHost {
  hostname: string;
  label: string;
  owner: string;
}

/**
 * 15 external surfaces — each is a role-specific workbench projection.
 * INVARIANT: Each user sees ONLY role-specific views in Work section.
 */
export const DOMAIN_WORKBENCHES: readonly DomainWorkbench[] = [
  {
    slug: "account-success",
    label: "Account Success",
    hostname: "account-success.spineworkspace.com",
    primaryFocus: "Account retention & ARR",
    roleKey: "customer-success",
  },
  {
    slug: "technical-account-success",
    label: "Technical Account Success",
    hostname: "technical-account-success.spineworkspace.com",
    primaryFocus: "Architecture & Integrations",
    roleKey: "technology",
  },
  {
    slug: "sales",
    label: "Sales",
    hostname: "sales.spineworkspace.com",
    primaryFocus: "Deal closing & pipeline",
    roleKey: "sales",
  },
  {
    slug: "marketing",
    label: "Marketing",
    hostname: "marketing.spineworkspace.com",
    primaryFocus: "Demand generation",
    roleKey: "marketing",
  },
  {
    slug: "content",
    label: "Content",
    hostname: "content.spineworkspace.com",
    primaryFocus: "Editorial & Brand",
    roleKey: "marketing",
  },
  {
    slug: "service",
    label: "Service",
    hostname: "service.spineworkspace.com",
    primaryFocus: "Professional services delivery",
    roleKey: "project-management",
  },
  {
    slug: "support",
    label: "Support",
    hostname: "support.spineworkspace.com",
    primaryFocus: "Issue resolution",
    roleKey: "support",
  },
  {
    slug: "productengineering",
    label: "Product Engineering",
    hostname: "productengineering.spineworkspace.com",
    primaryFocus: "Software delivery",
    roleKey: "technology",
  },
  {
    slug: "businessops",
    label: "Business Operations",
    hostname: "businessops.spineworkspace.com",
    primaryFocus: "Vendor & tooling ops",
    roleKey: "business-operations",
  },
  {
    slug: "finance-revops",
    label: "Finance",
    hostname: "finance.spineworkspace.com",
    primaryFocus: "Revenue integrity",
    roleKey: "finance",
  },
  {
    slug: "founderops",
    label: "Founder Ops",
    hostname: "founderops.spineworkspace.com",
    primaryFocus: "Executive execution",
    roleKey: "founder",
  },
  {
    slug: "ops",
    label: "Operations",
    hostname: "ops.spineworkspace.com",
    primaryFocus: "Infrastructure reliability",
    roleKey: "business-operations",
  },
  {
    slug: "humanresources",
    label: "Human Resources",
    hostname: "humanresources.spineworkspace.com",
    primaryFocus: "People operations",
    roleKey: "human-resources",
  },
  {
    slug: "legal",
    label: "Legal",
    hostname: "legal.spineworkspace.com",
    primaryFocus: "Contract governance",
    roleKey: "legal",
  },
  {
    slug: "personal",
    label: "Personal",
    hostname: "personal.spineworkspace.com",
    primaryFocus: "Individual productivity",
    roleKey: "personal",
  },
];

/**
 * 3 internal surfaces — System Path administration.
 */
export const INTERNAL_SURFACES: readonly InternalSurface[] = [
  {
    slug: "docs",
    label: "Docs",
    hostname: "docs.spineworkspace.com",
    purpose: "Product and operator documentation",
  },
  {
    slug: "brandstore",
    label: "Brand store",
    hostname: "brandstore.spineworkspace.com",
    purpose: "Brand system, assets, and templates",
  },
  {
    slug: "orgmemory",
    label: "Organizational memory",
    hostname: "orgmemory.spineworkspace.com",
    purpose: "Governed organizational memory",
  },
  {
    slug: "portfolio",
    label: "Portfolio",
    hostname: "portfolio.spineworkspace.com",
    purpose: "Portfolio of work and outcomes",
  },
  {
    slug: "changelog",
    label: "Changelog",
    hostname: "changelog.spineworkspace.com",
    purpose: "What changed in the product",
  },
  {
    slug: "blog",
    label: "Blog",
    hostname: "blog.spineworkspace.com",
    purpose: "Public writing",
  },
  {
    slug: "admin",
    label: "Administration",
    hostname: "admin.spineworkspace.com",
    purpose: "Organization, access, and billing control",
  },
  {
    slug: "platform",
    label: "Platform Control Plane",
    hostname: "platform.spineworkspace.com",
    purpose: "System Path infrastructure management",
  },
  {
    slug: "governance",
    label: "Governance Workbench",
    hostname: "governance.spineworkspace.com",
    purpose: "Policy, approval, authorization, evidence",
  },
  {
    slug: "observability",
    label: "Observability Workbench",
    hostname: "observability.spineworkspace.com",
    purpose: "End-to-end tracing, logs, metrics",
  },
];

/**
 * Common platform hosts shared across all surfaces.
 */
export const COMMON_PLATFORM_HOSTS: readonly CommonPlatformHost[] = [
  { hostname: "auth.spineworkspace.com", label: "One Auth Gateway", owner: "system" },
  { hostname: "onboarding.spineworkspace.com", label: "Onboarding", owner: "system" },
  { hostname: "activation.spineworkspace.com", label: "Activation", owner: "system" },
  { hostname: "connector.spineworkspace.com", label: "Connector", owner: "apps/platform" },
  { hostname: "mcp.spineworkspace.com", label: "Spine Network MCP", owner: "services/mcp-connector" },
  { hostname: "marketplace.spineworkspace.com", label: "Marketplace", owner: "apps/platform" },
  { hostname: "mcp-gateway.spineworkspace.com", label: "MCP Gateway", owner: "services/mcp-gateway" },
  { hostname: "admin.spineworkspace.com", label: "Administration", owner: "apps/platform" },
  { hostname: "console.spineworkspace.com", label: "Platform Console", owner: "apps/admin" },
  { hostname: "gateway.spineworkspace.com", label: "API Gateway", owner: "system" },
  {
    hostname: "platform.spineworkspace.com",
    label: "Platform Control Plane",
    owner: "apps/platform",
  },
];

/** Get a domain workbench by its slug. */
export function getDomainWorkbench(slug: string): DomainWorkbench | undefined {
  return DOMAIN_WORKBENCHES.find((d) => d.slug === slug);
}

/** Get a domain workbench by its hostname. */
export function getDomainWorkbenchByHostname(hostname: string): DomainWorkbench | undefined {
  return DOMAIN_WORKBENCHES.find((d) => d.hostname === hostname);
}

/** Get the work navigation items for a specific domain. */
export function getWorkNavigationForDomain(
  slug: string
): readonly import("./types").CommonNavigationItem[] {
  const domain = getDomainWorkbench(slug);
  if (!domain) return [];
  const { resolveWorkNavigationForRole } = require("./generated/navigation");
  return resolveWorkNavigationForRole(domain.roleKey, ["work:read"]);
}
