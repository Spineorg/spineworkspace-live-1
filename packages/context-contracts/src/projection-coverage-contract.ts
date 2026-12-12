/**
 * Projection coverage contracts — evidence-driven projection legitimacy.
 *
 * Projection names (360, health, intelligence, …) are evidence claims.
 * Eligibility is evaluated from semantic context domains satisfied for the
 * tenant — never from vendor brands or a fixed SQL fetch checklist.
 *
 * Flow: connected sources → discovered capabilities → normalized context
 * → coverage evaluation → projection eligibility.
 */

/** Semantic business-context domains (vendor-neutral). */
export type ContextDomainId =
  | "customer"
  | "commercial"
  | "support"
  | "communications"
  | "product_usage"
  | "work"
  | "outcomes";

export type ProjectionEligibilityState = "UNAVAILABLE" | "PARTIAL" | "READY";

export interface ContextDomainEvidence {
  domain: ContextDomainId;
  /** Capability or spine read ids that substantiate this domain for the tenant. */
  capabilityIds: string[];
  /** Optional normalized context keys observed in Spine (not vendor tables). */
  normalizedContextKeys?: string[];
}

export interface ProjectionCoverageContract {
  projectionId: string;
  /** Human-facing claim when READY (e.g. Account 360). */
  readyLabel: string;
  /** Label when PARTIAL but some customer context exists. */
  partialContextLabel: string;
  /** Label when only minimal customer identity exists. */
  overviewLabel: string;
  requiredContextDomains: ContextDomainId[];
  supportingContextDomains: ContextDomainId[];
}

export interface ProjectionCoverageEvaluation {
  contract: ProjectionCoverageContract;
  eligibility: ProjectionEligibilityState;
  /** UI-safe display label — never "Account 360" unless READY. */
  displayLabel: string;
  satisfiedDomains: ContextDomainId[];
  missingRequiredDomains: ContextDomainId[];
  missingSupportingDomains: ContextDomainId[];
  /** 0..1 required-domain coverage. */
  coverage: number;
  /** 0..1 confidence from evidence breadth (required + supporting). */
  confidence: number;
  sourceEvidence: ContextDomainEvidence[];
  reason: string;
}

/** Account lens — cross-domain 360 claim. */
export const ACCOUNT_360_COVERAGE_CONTRACT: ProjectionCoverageContract = {
  projectionId: "account-360",
  readyLabel: "Account 360",
  partialContextLabel: "Account Context",
  overviewLabel: "Account Overview",
  requiredContextDomains: ["customer", "commercial", "support", "communications", "work"],
  supportingContextDomains: ["product_usage", "outcomes"],
};

/**
 * Map semantic capability ids (or categories) to context domains.
 * Host-controlled and managed-provider capabilities use the same vocabulary.
 */
const CAPABILITY_DOMAIN_RULES: { domain: ContextDomainId; patterns: RegExp[] }[] = [
  { domain: "customer", patterns: [/^crm\./i, /^spine\.crm\./i, /customer\.read/i, /account\.read/i] },
  {
    domain: "commercial",
    patterns: [/^billing\./i, /^finance\./i, /^subscription\./i, /^revops\./i, /invoice/i, /payment/i],
  },
  { domain: "support", patterns: [/^support\./i, /^spine\.support\./i, /ticket/i, /csat/i] },
  {
    domain: "communications",
    patterns: [/^email\./i, /^calendar\./i, /^meetings\./i, /^chat\./i, /^slack\./i, /^teams\./i, /communication/i],
  },
  { domain: "product_usage", patterns: [/^product\./i, /usage/i, /telemetry/i] },
  { domain: "work", patterns: [/^work\./i, /^spine\.work/i, /task/i, /approval/i, /decision/i] },
  { domain: "outcomes", patterns: [/^kpi\./i, /^goal\./i, /^signal\./i, /^metric\./i, /outcome/i] },
];

export function capabilityIdToContextDomains(capabilityId: string): ContextDomainId[] {
  const id = capabilityId.trim();
  if (!id) return [];
  const domains = new Set<ContextDomainId>();
  for (const rule of CAPABILITY_DOMAIN_RULES) {
    if (rule.patterns.some((p) => p.test(id))) domains.add(rule.domain);
  }
  return [...domains];
}

export function domainsFromCapabilityIds(capabilityIds: readonly string[]): Map<ContextDomainId, string[]> {
  const map = new Map<ContextDomainId, string[]>();
  for (const capId of capabilityIds) {
    for (const domain of capabilityIdToContextDomains(capId)) {
      const list = map.get(domain) ?? [];
      if (!list.includes(capId)) list.push(capId);
      map.set(domain, list);
    }
  }
  return map;
}

export function buildContextDomainEvidence(
  capabilityIds: readonly string[],
  normalizedKeysByDomain?: Partial<Record<ContextDomainId, string[]>>
): ContextDomainEvidence[] {
  const byDomain = domainsFromCapabilityIds(capabilityIds);
  const allDomains = new Set<ContextDomainId>([
    ...byDomain.keys(),
    ...(normalizedKeysByDomain ? (Object.keys(normalizedKeysByDomain) as ContextDomainId[]) : []),
  ]);
  return [...allDomains].map((domain) => ({
    domain,
    capabilityIds: byDomain.get(domain) ?? [],
    normalizedContextKeys: normalizedKeysByDomain?.[domain],
  }));
}

function displayLabelForState(
  contract: ProjectionCoverageContract,
  eligibility: ProjectionEligibilityState,
  satisfied: ContextDomainId[]
): string {
  if (eligibility === "READY") return contract.readyLabel;
  const hasCustomer = satisfied.includes("customer");
  const hasCommercialOrSupport =
    satisfied.includes("commercial") || satisfied.includes("support");
  if (eligibility === "PARTIAL" && hasCustomer && hasCommercialOrSupport) {
    return contract.partialContextLabel;
  }
  if (hasCustomer) return contract.overviewLabel;
  return contract.overviewLabel;
}

/**
 * Evaluate whether a projection's evidence claim is substantiated for this tenant.
 */
export function evaluateProjectionCoverage(
  contract: ProjectionCoverageContract,
  input: {
    /** Effective capability ids for the tenant (discovered + authorized). */
    capabilityIds?: readonly string[];
    /** Domains with normalized Spine context already mapped (optional boost). */
    normalizedDomains?: readonly ContextDomainId[];
  }
): ProjectionCoverageEvaluation {
  const capDomains = domainsFromCapabilityIds(input.capabilityIds ?? []);
  const satisfied = new Set<ContextDomainId>();
  for (const d of capDomains.keys()) satisfied.add(d);
  for (const d of input.normalizedDomains ?? []) satisfied.add(d);

  const satisfiedDomains = [...satisfied];
  const missingRequired = contract.requiredContextDomains.filter((d) => !satisfied.has(d));
  const missingSupporting = contract.supportingContextDomains.filter((d) => !satisfied.has(d));

  const requiredTotal = contract.requiredContextDomains.length;
  const requiredMet = requiredTotal - missingRequired.length;
  const coverage = requiredTotal === 0 ? 0 : requiredMet / requiredTotal;

  const supportingMet = contract.supportingContextDomains.filter((d) => satisfied.has(d)).length;
  const supportingTotal = contract.supportingContextDomains.length;
  const confidence =
    requiredTotal + supportingTotal === 0
      ? coverage
      : (requiredMet + supportingMet) / (requiredTotal + supportingTotal);

  let eligibility: ProjectionEligibilityState;
  let reason: string;

  if (satisfiedDomains.length === 0) {
    eligibility = "UNAVAILABLE";
    reason = `${contract.readyLabel} is unavailable: no substantiating context domains are connected for this tenant.`;
  } else if (missingRequired.length > 0) {
    eligibility = "PARTIAL";
    if (satisfiedDomains.length === 1 && satisfiedDomains[0] === "customer") {
      reason = `${contract.readyLabel} is not legitimate: customer context alone cannot substantiate a cross-domain view. Missing: ${missingRequired.join(", ")}.`;
    } else {
      reason = `${contract.readyLabel} is partial. Missing required domains: ${missingRequired.join(", ")}.`;
    }
  } else {
    eligibility = "READY";
    reason = `${contract.readyLabel} is substantiated: required context domains are available for this tenant.`;
  }

  const sourceEvidence = buildContextDomainEvidence(input.capabilityIds ?? []);

  return {
    contract,
    eligibility,
    displayLabel: displayLabelForState(contract, eligibility, satisfiedDomains),
    satisfiedDomains,
    missingRequiredDomains: missingRequired,
    missingSupportingDomains: missingSupporting,
    coverage,
    confidence,
    sourceEvidence,
    reason,
  };
}

/** Whether the UI may use the full "360" / comprehensive projection chrome. */
export function projectionClaimIsSubstantiated(evaluation: ProjectionCoverageEvaluation): boolean {
  return evaluation.eligibility === "READY";
}
