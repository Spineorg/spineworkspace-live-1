/**
 * Domain Estate — binding classification of SpineWorkspace entry surfaces.
 *
 * Founder direction (2026-10-03): multi-subdomain estate with one common shell,
 * fixed sidebar grammar (UI-DOCTRINE), and Work as Role×Department×Industry
 * projections. This module is the machine-checkable inventory.
 *
 * Routing law: hostname may request a projection; it never grants authority.
 * Shared parser: `entry-hosts.ts`. Web host map: apps/web/.../hosts.ts.
 */

export type EstateClass =
  | "work-projection"
  | "work-alias"
  | "common-control"
  | "internal"
  | "corporate";

export interface EstateSurface {
  /** First DNS label under spineworkspace.com */
  label: string;
  class: EstateClass;
  /** Canonical projectionId when class is work-projection or work-alias */
  projectionId?: string;
  /** Human label */
  title: string;
  note?: string;
}

/**
 * Canonical Work projections — subdomain label === projectionId unless aliased.
 * Includes department/role workbenches the common shell projects into.
 */
export const WORK_PROJECTIONS: readonly EstateSurface[] = [
  { label: "account-success", class: "work-projection", projectionId: "account-success", title: "Account Success" },
  { label: "technical-account-success", class: "work-projection", projectionId: "technical-account-success", title: "Technical Account Success" },
  { label: "sales", class: "work-projection", projectionId: "sales", title: "Sales" },
  { label: "marketing", class: "work-projection", projectionId: "marketing", title: "Marketing" },
  { label: "content", class: "work-projection", projectionId: "content", title: "Content" },
  { label: "service", class: "work-projection", projectionId: "service", title: "Services" },
  { label: "finance", class: "work-projection", projectionId: "finance", title: "Finance" },
  { label: "revops", class: "work-projection", projectionId: "revops", title: "RevOps" },
  { label: "support", class: "work-projection", projectionId: "support", title: "Support" },
  { label: "productengineering", class: "work-projection", projectionId: "productengineering", title: "Product Engineering" },
  { label: "operations", class: "work-projection", projectionId: "operations", title: "Business Operations" },
  { label: "ops", class: "work-projection", projectionId: "ops", title: "Ops" },
  { label: "humanresources", class: "work-projection", projectionId: "humanresources", title: "Human Resources" },
  { label: "legal", class: "work-projection", projectionId: "legal", title: "Legal" },
  { label: "personal", class: "work-projection", projectionId: "personal", title: "Personal" },
  { label: "founder", class: "work-projection", projectionId: "founder", title: "Founder" },
  { label: "founderops", class: "work-projection", projectionId: "founderops", title: "Founder Ops" },
  { label: "product", class: "work-projection", projectionId: "product", title: "Product" },
  { label: "business-intelligence", class: "work-projection", projectionId: "business-intelligence", title: "Business Intelligence" },
  { label: "campaigns", class: "work-projection", projectionId: "campaigns", title: "Campaigns" },
  { label: "knowledge-management", class: "work-projection", projectionId: "knowledge-management", title: "Knowledge Management" },
  { label: "book-of-records", class: "work-projection", projectionId: "book-of-records", title: "Book of Records" },
  // IW-owned brand workbench — Work projection (not a customer department).
  // Founder "internal" list names the ownership; routing stays projection.
  {
    label: "brandstore",
    class: "work-projection",
    projectionId: "brandstore",
    title: "Brand Store",
    note: "IW-internal brand surface; still a Work projection over the common shell",
  },
] as const;

/** Legacy / shorthand labels → canonical projectionId */
export const WORK_ALIASES: readonly EstateSurface[] = [
  { label: "cs", class: "work-alias", projectionId: "account-success", title: "CS → Account Success" },
  { label: "tam", class: "work-alias", projectionId: "technical-account-success", title: "TAM → Technical Account Success" },
  { label: "technical-success", class: "work-alias", projectionId: "technical-account-success", title: "Technical Success → Technical Account Success" },
  { label: "businessops", class: "work-alias", projectionId: "operations", title: "BusinessOps → Operations" },
  { label: "engineering", class: "work-alias", projectionId: "productengineering", title: "Engineering → Product Engineering" },
  // Domain map 2026-10-06: short department names accepted as requests.
  { label: "product-engineering", class: "work-alias", projectionId: "productengineering", title: "Product-Engineering → Product Engineering" },
  { label: "hr", class: "work-alias", projectionId: "humanresources", title: "HR → Human Resources" },
  // Canonical 13-domain hosts (ADR-2026-12-02-03): the domain app's approved host resolves to the
  // projection that app presents today, so the final build is domain-based rather than generic.
  { label: "executive", class: "work-alias", projectionId: "founderops", title: "Executive → Founder Ops" },
  { label: "people", class: "work-alias", projectionId: "humanresources", title: "People → Human Resources" },
  { label: "marketing-workbench", class: "work-alias", projectionId: "marketing", title: "Marketing Workbench → Marketing" },
  { label: "contracts", class: "work-alias", projectionId: "legal", title: "Contracts → Legal" },
  { label: "compliance", class: "work-alias", projectionId: "legal", title: "Compliance → Legal" },
  { label: "counsel", class: "work-alias", projectionId: "legal", title: "Counsel → Legal" },
  { label: "bizops", class: "work-alias", projectionId: "operations", title: "BizOps → Operations" },
  { label: "eng", class: "work-alias", projectionId: "productengineering", title: "Eng → Product Engineering" },
  // Misspelled founder-list host kept as a legacy entry point; canonical is support.
  { label: "suppport", class: "work-alias", projectionId: "support", title: "Suppport (legacy) → Support" },
] as const;

/** Common control-plane / One Access / marketplace entrypoints (never Work projections) */
export const COMMON_CONTROL_SURFACES: readonly EstateSurface[] = [
  { label: "auth", class: "common-control", title: "One Access" },
  { label: "onboarding", class: "common-control", title: "Onboarding" },
  { label: "activation", class: "common-control", title: "Activation (alias of onboarding)" },
  { label: "connector", class: "common-control", title: "Connector" },
  { label: "platform", class: "common-control", title: "Platform" },
  { label: "mcp", class: "common-control", title: "MCP Gateway" },
  { label: "marketplace", class: "common-control", title: "Marketplace" },
  { label: "app", class: "common-control", title: "App (canonical shell entry)" },
  { label: "api", class: "common-control", title: "API" },
  { label: "console", class: "common-control", title: "Console" },
  { label: "gateway", class: "common-control", title: "Gateway" },
] as const;

/** Internal IW surfaces (docs/memory/changelog — not Role Work projections) */
export const INTERNAL_SURFACES: readonly EstateSurface[] = [
  { label: "docs", class: "internal", title: "Docs" },
  { label: "orgmemory", class: "internal", title: "Org Memory" },
  { label: "portfolio", class: "internal", title: "Portfolio" },
  { label: "changelog", class: "internal", title: "Changelog" },
  { label: "blog", class: "internal", title: "Blog" },
  // Domain map 2026-10-06: admin.<root> is an internal-company surface on the
  // common shell. The shell's Administration group stays for every tenant.
  { label: "admin", class: "internal", title: "Admin (internal company)" },
] as const;

/** Corporate / trust labels on the apex (company presence, not product Work) */
export const CORPORATE_SURFACES: readonly EstateSurface[] = [
  { label: "www", class: "corporate", title: "Marketing www" },
  { label: "security", class: "corporate", title: "Security" },
  { label: "developers", class: "corporate", title: "Developers" },
  { label: "status", class: "corporate", title: "Status" },
] as const;

export const ALL_ESTATE_SURFACES: readonly EstateSurface[] = [
  ...WORK_PROJECTIONS,
  ...WORK_ALIASES,
  ...COMMON_CONTROL_SURFACES,
  ...INTERNAL_SURFACES,
  ...CORPORATE_SURFACES,
];

/** Labels that must never become projection hints */
export function estateReservedLabels(): readonly string[] {
  return ALL_ESTATE_SURFACES.filter(
    (s) => s.class === "common-control" || s.class === "internal" || s.class === "corporate"
  ).map((s) => s.label);
}

/** Labels that are valid Work projection / alias entry hosts */
export function estateProjectionLabels(): readonly string[] {
  return [...WORK_PROJECTIONS, ...WORK_ALIASES].map((s) => s.label);
}

export function estateProjectionIdForLabel(label: string): string | null {
  const hit = [...WORK_PROJECTIONS, ...WORK_ALIASES].find((s) => s.label === label);
  return hit?.projectionId ?? null;
}

/**
 * Fixed sidebar grammar — the stable shell for every domain (product
 * topology, 2026-10-06). Primary structure never changes by domain; only the
 * Work group adapts (Base Work + domain package + role/department + industry
 * + connectors + tenant config + active Work). Canonical typed shell:
 * `workbench-shell.ts`.
 *
 * Supersedes the 2026-10-03 grammar in which My Work was nested under Work.
 */
export const FIXED_SIDEBAR_GRAMMAR = [
  "Home",
  "My Work",
  "Communications",
  "Personal",
  "Work",
  "Platform",
  "Administration",
] as const;

export const MY_WORK_CHILDREN = [
  "Inbox",
  "Tasks",
  "My Queue",
  "Approvals",
  "Notifications",
  "Recent Work",
  "Favorites",
] as const;

export const COMMUNICATIONS_CHILDREN = [
  "Activity Feed",
  "Email",
  "Calendar",
  "Meetings",
  "Chat",
  "Calls",
  "Shared Documents",
] as const;

export const PERSONAL_CHILDREN = [
  "Notes",
  "Knowledge Base",
  "Brainstorming Sessions",
  "Activity",
] as const;

/** Platform subsections. These manage the substrate; they are not Work views. */
export const PLATFORM_SECTIONS = [
  {
    id: "ecosystem",
    label: "Ecosystem",
    itemIds: [
      "integration-manager",
      "connector-marketplace",
      "capability-manager",
      "mcp-pool",
      "ai-models",
    ],
  },
  {
    id: "spine",
    label: "Spine",
    itemIds: ["knowledge", "memory-continuity"],
  },
  {
    id: "runtime",
    label: "Runtime",
    itemIds: ["automation", "pipelines", "governance", "observability"],
  },
] as const;

export const ADMINISTRATION_SECTIONS = [
  {
    id: "organization",
    label: "Organization",
    itemIds: ["organizations", "users", "roles", "permissions"],
  },
  {
    id: "controls",
    label: "Controls",
    itemIds: [
      "audit",
      "billing",
      "deployments",
      "api-keys",
      "security",
      "admin-console",
      "paywall",
    ],
  },
] as const;

/**
 * Activation Hub is not a sidebar child — it is embedded in Connected Ecosystem
 * once the user has an active Work context (bench lock-in), like IDE setup that
 * stays inside settings rather than a top-level nav item on login.
 */
export const ACTIVATION_HUB_SURFACE_ID = "activation-hub" as const;

export const PLATFORM_CHILDREN = [
  "Integration Manager",
  "Connector Marketplace",
  "Capability Manager",
  "MCP Pool",
  "AI Models",
  "Knowledge",
  "Memory & Continuity",
  "Automation",
  "Pipelines",
  "Governance",
  "Observability",
] as const;

export const ADMINISTRATION_CHILDREN = [
  "Organizations",
  "Users",
  "Roles",
  "Permissions",
  "Audit",
  "Billing",
  "Deployments",
  "API Keys",
  "Security",
  "Admin",
  "Paywall",
] as const;

/**
 * Founder hostname map (2026-10-03, reconfirmed 2026-10-06). Typos in the
 * brief are normalized: `suppport` → support, `Ops` → ops, `blog..` → blog.
 * `businessops` stays an alias of operations; `service` is its own Work projection.
 * `brandstore` is internal-only and still routes as a Work projection so the
 * donor brand surface keeps its host (gated to internal-company tenants).
 * `admin` is listed under both common and internal: it is an internal-company
 * surface on the common shell (DOMAIN_MAP class "internal").
 */
export const FOUNDER_EXTERNAL_HOSTS = [
  "account-success",
  "technical-account-success",
  "businessops",
  "finance",
  "sales",
  "marketing",
  "content",
  "service",
  "productengineering",
  "personal",
  "humanresources",
  "legal",
  "support",
  "founderops",
  "ops",
] as const;

export const FOUNDER_COMMON_HOSTS = [
  "auth",
  "onboarding",
  "activation",
  "connector",
  "platform",
  "mcp",
  "marketplace",
  "admin",
] as const;

export const FOUNDER_INTERNAL_HOSTS = [
  "docs",
  "brandstore",
  "orgmemory",
  "portfolio",
  "changelog",
  "blog",
  "admin",
] as const;

export function founderPlaneForLabel(
  label: string
): "external" | "common" | "internal" | "other" {
  if ((FOUNDER_EXTERNAL_HOSTS as readonly string[]).includes(label)) return "external";
  // Internal wins over common (admin is listed in both).
  if ((FOUNDER_INTERNAL_HOSTS as readonly string[]).includes(label)) return "internal";
  if ((FOUNDER_COMMON_HOSTS as readonly string[]).includes(label)) return "common";
  return "other";
}

// ── Canonical domain map (product topology, 2026-10-06) ─────────────────────

export type DomainMapClass = "work" | "common" | "internal";

/** Who may ever be served a projection for the host. One Access still decides within it. */
export type DomainAudience = "customer" | "internal-company";

export interface DomainMapEntry {
  /** First DNS label: `<host>.spineworkspace.com`. */
  host: string;
  class: DomainMapClass;
  /** Canonical projection id the host requests, or null for non-projection surfaces. */
  projectionId: string | null;
  /** One Access department family a grant must contain (alias-aware at the Gateway). */
  departmentId: string | null;
  /** Host is an alias of another surface (activation → onboarding). */
  aliasOf?: string;
  audience: DomainAudience;
  /** Also a surface of the common shell (admin). */
  onCommonShell?: boolean;
}

function workEntry(host: string, projectionId: string, departmentId = projectionId): DomainMapEntry {
  return { host, class: "work", projectionId, departmentId, audience: "customer" };
}

/**
 * THE canonical SpineWorkspace domain map. Every `<host>.spineworkspace.com`
 * the product serves. A host only REQUESTS a projection; One Access decides.
 * Internal hosts never resolve for customer tenants.
 */
export const DOMAIN_MAP: readonly DomainMapEntry[] = [
  // Work (external + internal tenants): projections of one product.
  workEntry("account-success", "account-success"),
  workEntry("technical-account-success", "technical-account-success"),
  workEntry("businessops", "operations"), // dept family businessops/bizops/operations/ops
  workEntry("finance", "finance"),
  workEntry("sales", "sales"),
  workEntry("marketing", "marketing"),
  workEntry("content", "content"),
  workEntry("service", "service"),
  workEntry("productengineering", "productengineering"), // product-engineering/engineering/product
  workEntry("personal", "personal"),
  workEntry("humanresources", "humanresources"), // hr
  workEntry("legal", "legal"),
  workEntry("support", "support"),
  workEntry("founderops", "founderops", "founder"), // dept family founder/founderops
  workEntry("ops", "ops"),
  // Common product surfaces (every tenant; no Work projection).
  { host: "auth", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  { host: "onboarding", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  { host: "activation", class: "common", projectionId: null, departmentId: null, audience: "customer", aliasOf: "onboarding" },
  { host: "connector", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  { host: "platform", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  { host: "mcp", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  { host: "marketplace", class: "common", projectionId: null, departmentId: null, audience: "customer" },
  // Internal company only.
  { host: "docs", class: "internal", projectionId: null, departmentId: null, audience: "internal-company" },
  { host: "brandstore", class: "internal", projectionId: "brandstore", departmentId: "brandstore", audience: "internal-company" },
  { host: "orgmemory", class: "internal", projectionId: "orgmemory", departmentId: "orgmemory", audience: "internal-company" },
  { host: "portfolio", class: "internal", projectionId: null, departmentId: null, audience: "internal-company" },
  { host: "changelog", class: "internal", projectionId: null, departmentId: null, audience: "internal-company" },
  { host: "blog", class: "internal", projectionId: null, departmentId: null, audience: "internal-company" },
  { host: "admin", class: "internal", projectionId: null, departmentId: null, audience: "internal-company", onCommonShell: true },
] as const;

export function domainMapEntry(host: string): DomainMapEntry | null {
  const label = host.trim().toLowerCase();
  return DOMAIN_MAP.find((entry) => entry.host === label) ?? null;
}

/** Projection ids served only to internal-company tenants (brandstore, orgmemory). */
export function internalOnlyProjectionIds(): readonly string[] {
  return DOMAIN_MAP.filter((e) => e.audience === "internal-company" && e.projectionId).map(
    (e) => e.projectionId as string
  );
}
