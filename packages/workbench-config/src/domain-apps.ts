/**
 * Thirteen domain applications (ADR-2026-11-17-01).
 *
 * A domain app is the unit customers discover, buy and use:
 *
 *   Domain App = Shared Workbench Shell + Domain Package + Business Context + Role-Aware Twin
 *
 * There is one app per ontology domain. Each app groups existing records: Solution
 * Entry Contract entries (hosts and aliases), projection-registry manifests and
 * `packages/workbenches` domain packages. Nothing here is new routing. Every app is
 * delivered through the unified Workbench runtime (`apps/web`) until a separate
 * decision gives it its own deployment.
 *
 * This is a product declaration only. It never grants record access, activates a
 * product, sells an entitlement or selects a release. One Auth, One Access, Spine
 * Billing and the release authority keep those decisions.
 *
 * The seven solution compositions (`solution-compositions.ts`) are suites: bundles
 * of these apps, derived from their ontology domains rather than declared twice.
 */
import {
  SOLUTION_COMPOSITIONS,
  type OntologyDomainKey,
  type SolutionComposition,
} from "./solution-compositions";

export type DomainAppId =
  | "executive"
  | "sales"
  | "revenue-operations"
  | "customer-success"
  | "customer-support"
  | "marketing"
  | "finance"
  | "operations"
  | "product"
  | "engineering"
  | "people"
  | "legal"
  | "platform-administration";

/** How an app reaches customers. Only the unified runtime exists today. */
export type DomainAppDelivery = "unified-runtime" | "independent";

/** Template family for remixing standalone domain human workbenches. */
export type WorkbenchTemplateId = "account-success-tam" | "business-intelligence";

export interface DomainRemixBlueprint {
  readonly template: WorkbenchTemplateId;
  /** Target standalone workbench repo (only customer-success exists as active consumer today). */
  readonly workbenchRepository: string;
  readonly repositoryStatus: "active" | "planned";
  /** Canonical hostname when surfaced independently or via unified Solution Entry. */
  readonly targetHost: string;
  /** Core Unified MCP Registry capabilities consumed via `@spineworkspace/sdk` (`spine.invoke`). */
  readonly registeredCapabilities: readonly string[];
  /** Shared Platform capabilities surfaced inside the workbench Platform Drawer / links. */
  readonly platformCapabilities: readonly string[];
}

export interface DomainApp {
  readonly id: DomainAppId;
  readonly title: string;
  readonly ontologyDomain: OntologyDomainKey;
  /**
   * Solution Entry Contract entries (public slugs) this app owns. An app with no
   * entry yet has no public solution door.
   */
  readonly entries: readonly string[];
  /** The entry its routing starts from today, or null when it has none. */
  readonly primaryEntry: string | null;
  /** Projection-registry ids (`PROJECTION_REGISTRY` keys) this app presents. */
  readonly projections: readonly string[];
  /** Domain packages under `packages/workbenches/src`. Empty means none exists yet. */
  readonly domainPackages: readonly string[];
  readonly delivery: DomainAppDelivery;
  readonly remixBlueprint: DomainRemixBlueprint;
}

const SHARED_PLATFORM_CAPABILITIES: readonly string[] = [
  "integration.list",
  "connector.catalog.list",
  "capability.activate",
  "mcp.pool.list",
  "host.connections.list",
  "schema.adaptive.get",
];

const SHARED_CORE_WORKBENCH_CAPABILITIES: readonly string[] = [
  "governance.approvals.list",
  "governance.approvals.decide",
  "twin.session.create",
  "twin.propose",
  "knowledge.search",
  "continuity.context.get",
  "work.items.list",
  "work.items.create",
];

export const DOMAIN_APPS: readonly DomainApp[] = [
  {
    id: "executive",
    title: "Executive & Strategy",
    ontologyDomain: "Executive",
    entries: ["founderops"],
    primaryEntry: "founderops",
    projections: ["founderops", "founder"],
    domainPackages: ["founder"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/workbench-executive",
      repositoryStatus: "planned",
      targetHost: "founderops.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "sales",
    title: "Sales & Pipeline",
    ontologyDomain: "Sales",
    entries: ["sales"],
    primaryEntry: "sales",
    projections: ["sales"],
    domainPackages: ["sales"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-sales",
      repositoryStatus: "planned",
      targetHost: "sales.spineworkspace.com",
      registeredCapabilities: [
        "account.context.get",
        "account.portfolio.list",
        "account.risks.list",
        ...SHARED_CORE_WORKBENCH_CAPABILITIES,
      ],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "revenue-operations",
    title: "Revenue Operations",
    ontologyDomain: "RevOps",
    entries: ["revops"],
    primaryEntry: "revops",
    projections: ["revops"],
    domainPackages: ["revops"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-revops",
      repositoryStatus: "planned",
      targetHost: "revops.spineworkspace.com",
      registeredCapabilities: [
        "account.portfolio.list",
        "account.risks.list",
        ...SHARED_CORE_WORKBENCH_CAPABILITIES,
      ],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "customer-success",
    title: "Customer Success",
    ontologyDomain: "CustomerSuccess",
    entries: ["account-success", "technical-account-success"],
    primaryEntry: "account-success",
    projections: ["account-success", "cs", "technical-account-success"],
    domainPackages: ["account-success", "cs", "technical-account-success"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "NirmalPrinceJ/account-success",
      repositoryStatus: "active",
      targetHost: "cs.spineworkspace.com",
      registeredCapabilities: [
        "account.context.get",
        "account.portfolio.list",
        "account.health.get",
        "account.success_plan.get",
        "account.risks.list",
        ...SHARED_CORE_WORKBENCH_CAPABILITIES,
      ],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "customer-support",
    title: "Customer Support",
    ontologyDomain: "Support",
    entries: ["support", "service"],
    primaryEntry: "support",
    projections: ["support", "service"],
    domainPackages: ["support"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-support",
      repositoryStatus: "planned",
      targetHost: "support.spineworkspace.com",
      registeredCapabilities: [
        "account.context.get",
        "account.risks.list",
        ...SHARED_CORE_WORKBENCH_CAPABILITIES,
      ],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "marketing",
    title: "Marketing & Demand",
    ontologyDomain: "Marketing",
    entries: ["marketing", "content"],
    primaryEntry: "marketing",
    projections: ["marketing", "content", "campaigns", "brandstore"],
    domainPackages: ["marketing", "campaigns", "brandstore"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-marketing",
      repositoryStatus: "planned",
      targetHost: "marketing.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "finance",
    title: "Finance & Billing",
    ontologyDomain: "Finance",
    entries: ["finance"],
    primaryEntry: "finance",
    projections: ["finance"],
    domainPackages: ["finance"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/workbench-finance",
      repositoryStatus: "planned",
      targetHost: "finance.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "operations",
    title: "Operations & Process",
    ontologyDomain: "Operations",
    entries: ["operations", "ops"],
    primaryEntry: "operations",
    projections: ["operations", "ops", "businessops"],
    domainPackages: ["operations", "ops"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/workbench-operations",
      repositoryStatus: "planned",
      targetHost: "operations.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "product",
    title: "Product & Adoption",
    ontologyDomain: "Product",
    entries: ["product"],
    primaryEntry: "product",
    projections: ["product"],
    domainPackages: ["product"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/workbench-product",
      repositoryStatus: "planned",
      targetHost: "product.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "engineering",
    title: "Engineering & Delivery",
    ontologyDomain: "Engineering",
    entries: ["productengineering"],
    primaryEntry: "productengineering",
    projections: ["productengineering", "engineering"],
    domainPackages: ["engineering"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/workbench-engineering",
      repositoryStatus: "planned",
      targetHost: "engineering.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "people",
    title: "People & Talent",
    ontologyDomain: "People",
    entries: ["humanresources"],
    primaryEntry: "humanresources",
    projections: ["humanresources"],
    domainPackages: ["people"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-people",
      repositoryStatus: "planned",
      targetHost: "people.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "legal",
    title: "Legal & Compliance",
    ontologyDomain: "Legal",
    entries: ["legal"],
    primaryEntry: "legal",
    projections: ["legal"],
    domainPackages: ["legal"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "account-success-tam",
      workbenchRepository: "SpineInnovTech/workbench-legal",
      repositoryStatus: "planned",
      targetHost: "legal.spineworkspace.com",
      registeredCapabilities: [
        "account.context.get",
        ...SHARED_CORE_WORKBENCH_CAPABILITIES,
      ],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
  {
    id: "platform-administration",
    title: "Platform & Administration Workbench",
    ontologyDomain: "Platform",
    entries: [],
    primaryEntry: null,
    projections: [],
    domainPackages: ["platform-administration"],
    delivery: "unified-runtime",
    remixBlueprint: {
      template: "business-intelligence",
      workbenchRepository: "SpineInnovTech/spineworkspace-live",
      repositoryStatus: "active",
      // Admin's own host. `platform.spineworkspace.com` is the Lovable Platform console
      // (ADR-2026-11-26-02 §4) and must not be claimed by a Workbench domain app.
      targetHost: "admin.spineworkspace.com",
      registeredCapabilities: [...SHARED_CORE_WORKBENCH_CAPABILITIES],
      platformCapabilities: [...SHARED_PLATFORM_CAPABILITIES],
    },
  },
];

/**
 * Shared framework capabilities every app reaches by role: Personal, Business
 * Intelligence, records and knowledge. They belong to no single domain app.
 */
export const SHARED_FRAMEWORK_ENTRIES: readonly string[] = ["personal"];
export const SHARED_FRAMEWORK_PROJECTIONS: readonly string[] = [
  "personal",
  "business-intelligence",
  "book-of-records",
  "orgmemory",
  "knowledge-management",
];
export const SHARED_FRAMEWORK_DOMAIN_PACKAGES: readonly string[] = [
  "business-intelligence",
  "book-of-records",
  "knowledge-management",
];

export function getDomainApp(id: string | null | undefined): DomainApp | null {
  return DOMAIN_APPS.find((app) => app.id === id) ?? null;
}

export function domainAppForOntologyDomain(domain: OntologyDomainKey): DomainApp {
  const app = DOMAIN_APPS.find((item) => item.ontologyDomain === domain);
  if (!app) throw new Error(`No domain app for ontology domain ${domain}`);
  return app;
}

/** The app that owns a Solution Entry Contract entry; null for shared or unknown entries. */
export function domainAppForEntry(entrySlug: string): DomainApp | null {
  return DOMAIN_APPS.find((app) => app.entries.includes(entrySlug)) ?? null;
}

/** The app that presents a projection; null for shared or unknown projections. */
export function domainAppForProjection(projectionId: string): DomainApp | null {
  return DOMAIN_APPS.find((app) => app.projections.includes(projectionId)) ?? null;
}

/** The suite (solution composition) that bundles an app, or null when it is sold only alone or in the full suite. */
export function suiteForDomainApp(app: DomainApp): SolutionComposition | null {
  return (
    SOLUTION_COMPOSITIONS.find((composition) =>
      composition.ontologyDomains.includes(app.ontologyDomain)
    ) ?? null
  );
}

/** The apps a suite bundles, in app order. */
export function domainAppsInSuite(suite: SolutionComposition): DomainApp[] {
  return DOMAIN_APPS.filter((app) => suite.ontologyDomains.includes(app.ontologyDomain));
}

/** Apps still missing a public entry or a domain package. */
export function domainAppGaps(): { id: DomainAppId; missing: ("entry" | "domain-package")[] }[] {
  return DOMAIN_APPS.flatMap((app) => {
    const missing: ("entry" | "domain-package")[] = [];
    if (app.entries.length === 0) missing.push("entry");
    if (app.domainPackages.length === 0) missing.push("domain-package");
    return missing.length ? [{ id: app.id, missing }] : [];
  });
}
