/**
 * Canonical projection registry.
 *
 * This file is the SOURCE OF TRUTH for what a Projection is in the frozen
 * architecture. XLSX design workbooks may augment views, docs, and UX hints
 * for these projections, but they must NEVER introduce a new projection ID
 * that is not registered here. The importer only enriches projections that
 * already exist in this registry.
 *
 * Precedence (highest wins):
 *   1. Canonical architecture manifests  (this file, entity/capability
 *      registries, context policies)
 *   2. Projection registry               (this file)
 *   3. Capability registry
 *   4. Entity/schema contracts
 *   5. Context policies
 *   6. Role/access definitions           (./roles.ts)
 *   7. XLSX workbench design inventory   (importer output)
 */

/**
 * A projection is a domain-scoped view of the tenant Spine that a Workbench
 * exposes. Roles do NOT own projections; they are only authorised to see them.
 *
 * `personal` is deliberately absent — it is part of the common Workbench
 * shell / user context, not a department projection.
 */
export const PROJECTION_IDS = [
  "founder",
  "sales",
  "customer-success",
  "account-success",
  "technical-account-success",
  "marketing",
  "campaigns",
  "finance",
  "operations",
  "product",
  "engineering",
  "support",
  "revops",
  "business-intelligence",
  "knowledge-management",
  "people",
  "projects",
  "legal",
  "executive",
  "brandstore",
  "book-of-records",
  "ops",
] as const;

export type ProjectionId = (typeof PROJECTION_IDS)[number];

/**
 * Whether a projection is exposed to the tenant Workbench or is a
 * platform-internal projection consumed only by internal services.
 */
export type ProjectionExposure = "tenant_workbench" | "internal_only";

export interface ProjectionRegistryEntry {
  id: ProjectionId;
  /** Business department the projection projects. */
  department: string;
  exposure: ProjectionExposure;
  /** Subdomain hint — NEVER authority. Gateway is authority. */
  hostname?: string;
  /** Short public description of the projection scope. */
  description: string;
}

/**
 * Canonical projection registry. Every projection consumed by any Workbench
 * MUST be listed here. Ordering is stable and drives generator determinism.
 */
export const PROJECTION_REGISTRY = {
  founder: {
    id: "founder",
    department: "Executive / Company",
    exposure: "tenant_workbench",
    hostname: "founder",
    description: "Executive command view — portfolio, strategy, org health.",
  },
  sales: {
    id: "sales",
    department: "Sales",
    exposure: "tenant_workbench",
    hostname: "sales",
    description: "Pipeline, opportunities, and revenue execution.",
  },
  "customer-success": {
    id: "customer-success",
    department: "Customer Success",
    exposure: "tenant_workbench",
    hostname: "cs",
    description: "Health, renewals, expansion, and QBRs.",
  },
  "account-success": {
    id: "account-success",
    department: "Account Success",
    exposure: "tenant_workbench",
    hostname: "account-success",
    description: "Named accounts, stakeholder maps, executive engagement.",
  },
  "technical-account-success": {
    id: "technical-account-success",
    department: "Technical Account Success",
    exposure: "tenant_workbench",
    hostname: "technical-account-success",
    description: "Technical adoption, integrations, and platform health per account.",
  },
  marketing: {
    id: "marketing",
    department: "Marketing",
    exposure: "tenant_workbench",
    hostname: "marketing",
    description: "Programmes, funnel, and attribution.",
  },
  campaigns: {
    id: "campaigns",
    department: "Campaigns",
    exposure: "tenant_workbench",
    hostname: "campaigns",
    description: "Campaign planning, activation, and ROI.",
  },
  finance: {
    id: "finance",
    department: "Finance",
    exposure: "tenant_workbench",
    hostname: "finance",
    description: "Revenue, expense, cash, and close.",
  },
  operations: {
    id: "operations",
    department: "Operations",
    exposure: "tenant_workbench",
    hostname: "operations",
    description: "Business operations, process, and delivery.",
  },
  product: {
    id: "product",
    department: "Product",
    exposure: "tenant_workbench",
    hostname: "product",
    description: "Product discovery, roadmap, and adoption.",
  },
  engineering: {
    id: "engineering",
    department: "Engineering",
    exposure: "tenant_workbench",
    hostname: "engineering",
    description: "Delivery, quality, incidents, and platform health.",
  },
  support: {
    id: "support",
    department: "Support",
    exposure: "tenant_workbench",
    hostname: "support",
    description: "Tickets, SLAs, incidents, and knowledge answers.",
  },
  revops: {
    id: "revops",
    department: "Revenue Operations",
    exposure: "tenant_workbench",
    hostname: "revops",
    description: "Cross-functional revenue systems and forecasting.",
  },
  "business-intelligence": {
    id: "business-intelligence",
    department: "Business Intelligence",
    exposure: "tenant_workbench",
    hostname: "business-intelligence",
    description: "KPIs, exploration, and analytical views.",
  },
  "knowledge-management": {
    id: "knowledge-management",
    department: "Knowledge Management",
    exposure: "tenant_workbench",
    hostname: "knowledge-management",
    description: "Docs, decisions, and institutional memory.",
  },
  people: {
    id: "people",
    department: "People / HR",
    exposure: "tenant_workbench",
    hostname: "people",
    description: "Employees, hiring, and engagement.",
  },
  projects: {
    id: "projects",
    department: "Project Management",
    exposure: "tenant_workbench",
    hostname: "projects",
    description: "Projects, delivery plans, and dependencies.",
  },
  legal: {
    id: "legal",
    department: "Legal",
    exposure: "tenant_workbench",
    hostname: "legal",
    description: "Contracts, obligations, and reviews.",
  },
  executive: {
    id: "executive",
    department: "Executive",
    exposure: "internal_only",
    hostname: "executive",
    description: "Executive briefing composed from other projections.",
  },
  brandstore: {
    id: "brandstore",
    department: "Brand",
    exposure: "tenant_workbench",
    hostname: "brandstore",
    description: "Brand assets, story, and content operations.",
  },
  "book-of-records": {
    id: "book-of-records",
    department: "Book of Records",
    exposure: "internal_only",
    hostname: "book-of-records",
    description: "Reconciled records-of-truth across the Spine.",
  },
  ops: {
    id: "ops",
    department: "Ops",
    exposure: "internal_only",
    hostname: "ops",
    description: "Platform operations and reliability.",
  },
} as const satisfies Record<ProjectionId, ProjectionRegistryEntry>;

export function isProjectionId(value: string): value is ProjectionId {
  return (PROJECTION_IDS as readonly string[]).includes(value);
}

/**
 * Reserved subdomains that must never resolve to a projection. Gateway
 * still owns authority; this list only prevents accidental hints.
 */
export const RESERVED_SUBDOMAINS = new Set([
  "www",
  "app",
  "api",
  "auth",
  "platform",
  "docs",
  "localhost",
  "staging",
  "dev",
]);
