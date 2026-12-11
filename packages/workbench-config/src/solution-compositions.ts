/**
 * Seven customer-facing solution compositions (ADR-2026-11-16-06).
 *
 * A composition is a product entry point over the Solution Entry Contract and
 * the 13-domain ontology. It is not a separate application, identity system,
 * backend or Twin. Every composition groups existing entries from
 * CANONICAL_SOLUTION_ENTRIES, and its host label is already an approved alias of
 * its primary entry, so host routing stays manifest-driven through
 * resolveSolutionEntry(). Legal and Personal are cross-cutting: they remain in the
 * ontology and authorization model and appear by role inside every composition.
 *
 * Host labels are proposed canonical entries under spineworkspace.com. Whether a
 * host serves traffic is an edge-routing fact recorded in docs/evidence, not a
 * property of this manifest.
 */

/** The 13 ontology domains. Mirrors `DomainKey` in packages/spine-schema/src/business-domain-coverage.ts. */
export const ONTOLOGY_DOMAIN_KEYS = [
  "Executive",
  "Sales",
  "RevOps",
  "CustomerSuccess",
  "Support",
  "Marketing",
  "Finance",
  "Operations",
  "Product",
  "Engineering",
  "People",
  "Legal",
  "Platform",
] as const;

export type OntologyDomainKey = (typeof ONTOLOGY_DOMAIN_KEYS)[number];

export type SolutionCompositionId =
  | "executive"
  | "sales"
  | "success"
  | "product"
  | "finance"
  | "operations"
  | "marketing";

export interface SolutionComposition {
  readonly id: SolutionCompositionId;
  readonly title: string;
  readonly summary: string;
  /** Proposed canonical host label under spineworkspace.com. */
  readonly hostLabel: SolutionCompositionId;
  /** The Solution Entry Contract entry the host label resolves to. */
  readonly primaryEntry: string;
  /** Every Solution Entry Contract slug the composition presents. */
  readonly entries: readonly string[];
  /** Ontology domains the composition presents. */
  readonly ontologyDomains: readonly OntologyDomainKey[];
}

export const SOLUTION_COMPOSITIONS: readonly SolutionComposition[] = [
  {
    id: "executive",
    title: "Executive & Strategy",
    summary: "Goals, risks and decisions across the business, with the evidence behind them.",
    hostLabel: "executive",
    primaryEntry: "founderops",
    entries: ["founderops"],
    ontologyDomains: ["Executive"],
  },
  {
    id: "sales",
    title: "Sales & Revenue",
    summary:
      "Pipeline, forecasts and deal context, connected to the customer history behind each opportunity.",
    hostLabel: "sales",
    primaryEntry: "sales",
    entries: ["sales", "revops"],
    ontologyDomains: ["Sales", "RevOps"],
  },
  {
    id: "success",
    title: "Customer Success & Support",
    summary: "Account health, renewals, tickets and commitments in one account-aware view.",
    hostLabel: "success",
    primaryEntry: "account-success",
    entries: ["account-success", "technical-account-success", "support", "service"],
    ontologyDomains: ["CustomerSuccess", "Support"],
  },
  {
    id: "product",
    title: "Product & Engineering",
    summary: "Customer evidence, product decisions and delivery work, connected across teams.",
    hostLabel: "product",
    primaryEntry: "product",
    entries: ["product", "productengineering"],
    ontologyDomains: ["Product", "Engineering"],
  },
  {
    id: "finance",
    title: "Finance & Billing",
    summary: "Billing, revenue and spend alongside the accounts and contracts they belong to.",
    hostLabel: "finance",
    primaryEntry: "finance",
    entries: ["finance"],
    ontologyDomains: ["Finance"],
  },
  {
    id: "operations",
    title: "Operations & People",
    summary: "Processes, approvals, systems and people operations on one shared foundation.",
    hostLabel: "operations",
    primaryEntry: "operations",
    entries: ["operations", "ops", "humanresources"],
    ontologyDomains: ["Operations", "People"],
  },
  {
    id: "marketing",
    title: "Marketing & Growth",
    summary:
      "Campaigns, content, audiences and performance signals around shared business context.",
    hostLabel: "marketing",
    primaryEntry: "marketing",
    entries: ["marketing", "content"],
    ontologyDomains: ["Marketing"],
  },
];

/** Solution entries every composition reaches by role rather than by composition. */
export const CROSS_CUTTING_SOLUTION_ENTRIES: readonly string[] = ["legal", "personal"];

/** Ontology domains that stay cross-cutting in the authorization model. */
export const CROSS_CUTTING_ONTOLOGY_DOMAINS: readonly OntologyDomainKey[] = ["Legal", "Platform"];

/** Resolve a composition by id or host label. */
export function resolveSolutionComposition(
  candidate: string | null | undefined
): SolutionComposition | null {
  if (!candidate) return null;
  const key = candidate.trim().toLowerCase();
  return SOLUTION_COMPOSITIONS.find((item) => item.id === key || item.hostLabel === key) ?? null;
}

/** The composition presenting a Solution Entry Contract slug, or null for a cross-cutting entry. */
export function solutionCompositionForEntry(entrySlug: string): SolutionComposition | null {
  return SOLUTION_COMPOSITIONS.find((item) => item.entries.includes(entrySlug)) ?? null;
}
