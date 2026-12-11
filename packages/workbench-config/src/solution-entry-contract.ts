/**
 * Solution Entry Contract — authoritative entry-resolution mapping across
 * apps/marketing, apps/web onboarding, DepartmentProvider, and ia-sidebar.tsx.
 *
 * Implements Detail A from Spine InnovTech constitutional specifications.
 */

export interface SolutionEntryDefinition {
  /** The public canonical solution slug (e.g., 'account-success', 'ops', 'operations', 'product') */
  readonly publicSolutionSlug: string;
  /** Approved hostnames/subdomain labels or aliases that resolve to this entry */
  readonly approvedHostnameAliases: readonly string[];
  /** Internal business domain category (e.g., 'operations', 'customer-success', 'sales', 'engineering', 'legal') */
  readonly internalBusinessDomain: string;
  /** Operational projection identifier used for Spine queries and permissions */
  readonly operationalProjection: string;
  /** Renderer namespace used by apps/web domain-view-runtime-registry */
  readonly rendererNamespace: string;
  /** Default view path/id within the renderer namespace */
  readonly defaultView: string;
  /** Human-readable title */
  readonly title: string;
  /** Primary focus description */
  readonly description: string;
}

export const CANONICAL_SOLUTION_ENTRIES: readonly SolutionEntryDefinition[] = [
  {
    publicSolutionSlug: "account-success",
    approvedHostnameAliases: ["account-success", "cs", "customer-success", "accounts", "success"],
    internalBusinessDomain: "account-success",
    operationalProjection: "account-success",
    rendererNamespace: "account-success",
    defaultView: "dashboard",
    title: "Account Success",
    description: "Account health, renewals, expansion, escalations, and commitments.",
  },
  {
    publicSolutionSlug: "technical-account-success",
    approvedHostnameAliases: ["technical-account-success", "tam", "technical-success", "tas"],
    internalBusinessDomain: "technical-account-success",
    operationalProjection: "technical-account-success",
    rendererNamespace: "technical-account-success",
    defaultView: "dashboard",
    title: "Technical Account Success",
    description: "Architecture, integrations, delivery governance, and technical health.",
  },
  {
    publicSolutionSlug: "sales",
    approvedHostnameAliases: ["sales", "revenue", "salesops", "deals"],
    internalBusinessDomain: "sales",
    operationalProjection: "sales",
    rendererNamespace: "sales",
    defaultView: "dashboard",
    title: "Sales",
    description: "Revenue goals, pipeline health, deal progression, and quota attainment.",
  },
  {
    publicSolutionSlug: "revops",
    approvedHostnameAliases: ["revops", "revenue-ops"],
    internalBusinessDomain: "revops",
    operationalProjection: "revops",
    rendererNamespace: "revops",
    defaultView: "dashboard",
    title: "RevOps",
    description: "Pipeline forecasting, commission structures, and go-to-market alignment.",
  },
  {
    publicSolutionSlug: "marketing",
    approvedHostnameAliases: ["marketing", "demand", "growth"],
    internalBusinessDomain: "marketing",
    operationalProjection: "marketing",
    rendererNamespace: "marketing",
    defaultView: "dashboard",
    title: "Marketing",
    description: "Campaign execution, demand generation, and marketing attribution.",
  },
  {
    publicSolutionSlug: "content",
    approvedHostnameAliases: ["content", "editorial"],
    internalBusinessDomain: "content",
    operationalProjection: "content",
    rendererNamespace: "content",
    defaultView: "dashboard",
    title: "Content",
    description: "Editorial calendars, asset management, and brand narrative governance.",
  },
  {
    publicSolutionSlug: "service",
    approvedHostnameAliases: ["service", "services", "delivery", "ps", "professional-services"],
    internalBusinessDomain: "service",
    operationalProjection: "service",
    rendererNamespace: "service",
    defaultView: "dashboard",
    title: "Services",
    description: "Professional services delivery, milestone tracking, and project SLAs.",
  },
  {
    publicSolutionSlug: "support",
    approvedHostnameAliases: ["support", "customer-support", "helpdesk"],
    internalBusinessDomain: "support",
    operationalProjection: "support",
    rendererNamespace: "support",
    defaultView: "dashboard",
    title: "Support",
    description: "Ticket queues, customer sentiment, issue triage, and resolution speed.",
  },
  {
    publicSolutionSlug: "productengineering",
    approvedHostnameAliases: ["productengineering", "engineering", "eng", "product-engineering"],
    internalBusinessDomain: "engineering",
    operationalProjection: "productengineering",
    rendererNamespace: "product-engineering",
    defaultView: "dashboard",
    title: "Product & Engineering",
    description: "Sprint velocity, deployments, code reviews, and system reliability.",
  },
  {
    publicSolutionSlug: "product",
    approvedHostnameAliases: ["product", "prod", "product-management", "pm"],
    internalBusinessDomain: "product",
    operationalProjection: "product",
    rendererNamespace: "product-engineering",
    defaultView: "dashboard",
    title: "Product",
    description: "Product roadmap, feature requests, and customer feedback loops.",
  },
  {
    publicSolutionSlug: "finance",
    approvedHostnameAliases: ["finance", "finops", "fpna", "accounting"],
    internalBusinessDomain: "finance",
    operationalProjection: "finance",
    rendererNamespace: "finance",
    defaultView: "dashboard",
    title: "Finance",
    description: "Invoice lifecycles, AR/AP, budget forecasting, and financial audit trails.",
  },
  {
    publicSolutionSlug: "humanresources",
    approvedHostnameAliases: ["humanresources", "hr", "people", "talent"],
    internalBusinessDomain: "humanresources",
    operationalProjection: "humanresources",
    rendererNamespace: "humanresources",
    defaultView: "dashboard",
    title: "Human Resources",
    description: "Headcount planning, onboarding pipelines, and team sentiment.",
  },
  {
    publicSolutionSlug: "legal",
    approvedHostnameAliases: ["legal", "contracts", "compliance", "counsel"],
    internalBusinessDomain: "legal",
    operationalProjection: "legal",
    rendererNamespace: "legal",
    defaultView: "dashboard",
    title: "Legal",
    description: "Contract governance, obligations, compliance registers, and risk.",
  },
  {
    publicSolutionSlug: "operations",
    approvedHostnameAliases: ["operations", "businessops", "bizops", "business-operations"],
    internalBusinessDomain: "operations",
    operationalProjection: "operations",
    rendererNamespace: "bizops",
    defaultView: "dashboard",
    title: "Business Operations",
    description: "Cross-functional operations, strategic hub, and vendor management.",
  },
  {
    publicSolutionSlug: "ops",
    approvedHostnameAliases: ["ops", "it-admin", "infrastructure", "systems"],
    internalBusinessDomain: "operations",
    operationalProjection: "ops",
    rendererNamespace: "ops",
    defaultView: "dashboard",
    title: "Ops",
    description: "Infrastructure reliability, systems health, and IT administrative control.",
  },
  {
    publicSolutionSlug: "founderops",
    approvedHostnameAliases: ["founderops", "founder", "founder-ops", "executive"],
    internalBusinessDomain: "founderops",
    operationalProjection: "founderops",
    rendererNamespace: "founderops",
    defaultView: "dashboard",
    title: "Founder Ops",
    description: "Executive brief, cross-department synthesis, and strategic decisions.",
  },
  {
    publicSolutionSlug: "personal",
    approvedHostnameAliases: ["personal", "my-space"],
    internalBusinessDomain: "personal",
    operationalProjection: "personal",
    rendererNamespace: "personal",
    defaultView: "notes",
    title: "Personal",
    description: "Personal scratchpad, private notes, and continuity memory.",
  },
] as const;

const ENTRY_BY_SLUG = new Map<string, SolutionEntryDefinition>();
const ENTRY_BY_ALIAS = new Map<string, SolutionEntryDefinition>();

for (const entry of CANONICAL_SOLUTION_ENTRIES) {
  ENTRY_BY_SLUG.set(entry.publicSolutionSlug.toLowerCase(), entry);
  for (const alias of entry.approvedHostnameAliases) {
    ENTRY_BY_ALIAS.set(alias.toLowerCase().replaceAll("_", "-"), entry);
  }
}

/**
 * Resolves any public solution slug, subdomain alias, or projection name to
 * its canonical SolutionEntryDefinition.
 */
export function resolveSolutionEntry(candidate: string | null | undefined): SolutionEntryDefinition | null {
  if (!candidate) return null;
  const normalized = candidate.trim().toLowerCase().replaceAll("_", "-");
  return ENTRY_BY_ALIAS.get(normalized) ?? ENTRY_BY_SLUG.get(normalized) ?? null;
}

/**
 * Resolves a solution or domain candidate to its operational projection ID.
 */
export function resolveOperationalProjection(candidate: string | null | undefined): string | null {
  const entry = resolveSolutionEntry(candidate);
  return entry ? entry.operationalProjection : null;
}

/**
 * Resolves a solution or domain candidate to its renderer namespace.
 */
export function resolveRendererNamespace(candidate: string | null | undefined): string | null {
  const entry = resolveSolutionEntry(candidate);
  return entry ? entry.rendererNamespace : null;
}

/**
 * Returns the default view identifier for a given projection ID or solution slug.
 */
export function defaultViewForProjection(projectionId: string): string {
  const entry = resolveSolutionEntry(projectionId);
  return entry ? entry.defaultView : "dashboard";
}

/**
 * Checks whether a given slug or alias is recognized in the canonical solution entries.
 */
export function isApprovedSolutionSlug(slug: string): boolean {
  return resolveSolutionEntry(slug) !== null;
}

/**
 * Returns all canonical solution entries.
 */
export function getAllSolutionEntries(): readonly SolutionEntryDefinition[] {
  return CANONICAL_SOLUTION_ENTRIES;
}
