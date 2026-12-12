/**
 * Deterministic Domain Pricing Contract — integer-cent pricing arithmetic,
 * explicit stream allocation, proposal credit pools, and stable connection deduplication.
 *
 * Implements Detail C from Spine InnovTech constitutional specifications.
 */

export type PricingTierId = "free" | "pro" | "team";
export type BillingInterval = "monthly" | "annual";

export interface TierPricingConfig {
  readonly id: PricingTierId;
  readonly name: string;
  readonly monthlyBasePriceCents: number;
  readonly includedSeats: number;
  readonly additionalSeatMonthlyPriceCents: number;
  readonly includedSources: number;
  readonly includedStreams: number;
  readonly includedProposals: number;
}

export const TIER_CONFIGS: Record<PricingTierId, TierPricingConfig> = {
  free: {
    id: "free",
    name: "Free",
    monthlyBasePriceCents: 0,
    includedSeats: 1,
    additionalSeatMonthlyPriceCents: 0,
    includedSources: 2,
    includedStreams: 1,
    includedProposals: 25,
  },
  pro: {
    id: "pro",
    name: "User Pro",
    monthlyBasePriceCents: 1900, // $19.00
    includedSeats: 1,
    additionalSeatMonthlyPriceCents: 0,
    includedSources: 5,
    includedStreams: 3,
    includedProposals: 250,
  },
  team: {
    id: "team",
    name: "Team",
    monthlyBasePriceCents: 24900, // $249.00
    includedSeats: 5,
    additionalSeatMonthlyPriceCents: 2900, // $29.00
    includedSources: 15,
    includedStreams: 10,
    includedProposals: 1500,
  },
};

export const PRICING_CONSTANTS = {
  ANNUAL_DISCOUNT_PERCENT: 20,
  DISCOUNT_MULTIPLIER: 0.8,
  DESIGN_PARTNER_MONTHLY_CENTS: 14900, // $149.00
  DESIGN_PARTNER_DURATION_MONTHS: 6,
  STREAM_STANDARD_MONTHLY_CENTS: 800, // $8.00
  STREAM_REALTIME_MONTHLY_CENTS: 1000, // $10.00
  STREAM_UPGRADE_DELTA_MONTHLY_CENTS: 200, // $2.00
  PROPOSAL_PACK_SIZE: 1000,
  PROPOSAL_PACK_MONTHLY_CENTS: 2000, // $20.00
} as const;

export interface ConnectionSource {
  readonly workspaceId: string;
  readonly providerKey: string;
  readonly externalInstanceId: string;
  readonly domain?: string;
}

/**
 * Deduplicates connected sources by stable connection identity:
 * workspaceId + providerKey + externalInstanceId.
 */
export function deduplicateConnectionSources(sources: readonly ConnectionSource[]): ConnectionSource[] {
  const seen = new Set<string>();
  const deduped: ConnectionSource[] = [];
  for (const s of sources) {
    const key = `${s.workspaceId}:${s.providerKey.toLowerCase()}:${s.externalInstanceId.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(s);
    }
  }
  return deduped;
}

export const deduplicateConnectedSources = deduplicateConnectionSources;

export interface PricingCalculationInput {
  readonly tier: PricingTierId;
  readonly billingInterval: BillingInterval;
  readonly seats?: number;
  readonly standardStreams?: number;
  readonly realtimeStreams?: number;
  readonly proposals?: number;
  readonly isDesignPartnerPreview?: boolean;
  readonly sources?: readonly ConnectionSource[];
}

export interface StreamAllocationBreakdown {
  readonly standardRequested: number;
  readonly realtimeRequested: number;
  readonly totalRequested: number;
  readonly includedAllowance: number;
  readonly coveredStandard: number;
  readonly coveredRealtime: number;
  readonly excessStandard: number;
  readonly excessRealtime: number;
  readonly totalCostCents: number;
}

/**
 * Allocates included streams to standard streams first, then real-time streams,
 * charging standard/real-time overage and real-time upgrade deltas deterministically.
 */
export function calculateStreamAllocation(
  tier: PricingTierId,
  standardRequested: number,
  realtimeRequested: number,
  billingInterval: BillingInterval
): StreamAllocationBreakdown {
  const config = TIER_CONFIGS[tier];
  const included = config.includedStreams;
  const isAnnual = billingInterval === "annual";

  const stdReq = Math.max(0, Math.floor(standardRequested || 0));
  const rtReq = Math.max(0, Math.floor(realtimeRequested || 0));

  // Included streams cover standard first
  const coveredStandard = Math.min(stdReq, included);
  const remainingAllowance = included - coveredStandard;
  const coveredRealtime = Math.min(rtReq, remainingAllowance);

  const excessStandard = stdReq - coveredStandard;
  const excessRealtime = rtReq - coveredRealtime;

  const rateStd = isAnnual
    ? Math.round(PRICING_CONSTANTS.STREAM_STANDARD_MONTHLY_CENTS * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER)
    : PRICING_CONSTANTS.STREAM_STANDARD_MONTHLY_CENTS; // 640c or 800c

  const rateRt = isAnnual
    ? Math.round(PRICING_CONSTANTS.STREAM_REALTIME_MONTHLY_CENTS * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER)
    : PRICING_CONSTANTS.STREAM_REALTIME_MONTHLY_CENTS; // 800c or 1000c

  const upgradeDelta = isAnnual
    ? Math.round(PRICING_CONSTANTS.STREAM_UPGRADE_DELTA_MONTHLY_CENTS * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER)
    : PRICING_CONSTANTS.STREAM_UPGRADE_DELTA_MONTHLY_CENTS; // 160c or 200c

  const totalCostCents =
    coveredRealtime * upgradeDelta + excessStandard * rateStd + excessRealtime * rateRt;

  return {
    standardRequested: stdReq,
    realtimeRequested: rtReq,
    totalRequested: stdReq + rtReq,
    includedAllowance: included,
    coveredStandard,
    coveredRealtime,
    excessStandard,
    excessRealtime,
    totalCostCents,
  };
}

export interface PricingCalculationResult {
  readonly tier: PricingTierId;
  readonly isDesignPartner: boolean;
  readonly billingInterval: BillingInterval;
  readonly seats: {
    readonly requested: number;
    readonly included: number;
    readonly additional: number;
    readonly monthlyEquivalentCents: number;
    readonly ratePerSeatCents: number;
  };
  readonly baseMonthlyEquivalentCents: number;
  readonly streams: StreamAllocationBreakdown;
  readonly proposals: {
    readonly requested: number;
    readonly included: number;
    readonly additionalPacks: number;
    readonly monthlyEquivalentCents: number;
    readonly ratePerPackCents: number;
  };
  readonly sources: {
    readonly deduplicatedCount: number;
    readonly includedCount: number;
  };
  readonly monthlyEquivalentCents: number;
  readonly totalInvoicedCents: number;
  readonly display: {
    readonly monthlyEquivalentFormatted: string; // e.g. "$199.20"
    readonly totalInvoicedFormatted: string;     // e.g. "$2,390.40/yr" or "$249.00/mo"
    readonly baseFormatted: string;
    readonly seatsFormatted: string;
    readonly streamsFormatted: string;
    readonly proposalsFormatted: string;
    readonly previewNotice?: string;
  };
}

export function formatCurrency(
  cents: number,
  options?: { readonly forceDecimals?: boolean }
): string {
  const dollars = cents / 100;
  const hasFraction = cents % 100 !== 0;
  const minDecimals = options?.forceDecimals || hasFraction ? 2 : 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: 2,
  }).format(dollars);
}

export const formatCents = formatCurrency;

/**
 * Calculates deterministic pricing in integer cents.
 */
export function calculateDeterministicPricing(input: PricingCalculationInput): PricingCalculationResult {
  const tier = input.tier;
  const config = TIER_CONFIGS[tier];
  const isAnnual = input.billingInterval === "annual";
  const isDesignPartner = Boolean(tier === "team" && input.isDesignPartnerPreview);

  // 1. Base price
  let baseMonthlyCents = config.monthlyBasePriceCents;
  if (isDesignPartner) {
    // Design partner preview: 14900c ($149.00), non-stackable with annual discount
    baseMonthlyCents = PRICING_CONSTANTS.DESIGN_PARTNER_MONTHLY_CENTS;
  } else if (isAnnual && baseMonthlyCents > 0) {
    baseMonthlyCents = Math.round(baseMonthlyCents * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER);
  }

  // 2. Seats
  const requestedSeats = Math.max(config.includedSeats, input.seats ?? config.includedSeats);
  const additionalSeats = requestedSeats - config.includedSeats;
  let seatRateCents = config.additionalSeatMonthlyPriceCents;
  if (isAnnual && !isDesignPartner && seatRateCents > 0) {
    seatRateCents = Math.round(seatRateCents * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER);
  }
  const seatsCostCents = additionalSeats * seatRateCents;

  // 3. Streams
  const streams = calculateStreamAllocation(
    tier,
    input.standardStreams ?? 0,
    input.realtimeStreams ?? 0,
    isDesignPartner ? "monthly" : input.billingInterval
  );

  // 4. Proposals (workspace credit pool)
  const requestedProposals = Math.max(config.includedProposals, input.proposals ?? config.includedProposals);
  const excessProposals = requestedProposals - config.includedProposals;
  const additionalPacks = Math.ceil(excessProposals / PRICING_CONSTANTS.PROPOSAL_PACK_SIZE);
  let packRateCents: number = PRICING_CONSTANTS.PROPOSAL_PACK_MONTHLY_CENTS;
  if (isAnnual && !isDesignPartner) {
    packRateCents = Math.round(packRateCents * PRICING_CONSTANTS.DISCOUNT_MULTIPLIER);
  }
  const proposalsCostCents = additionalPacks * packRateCents;

  // 5. Sources deduplication
  const dedupedSources = input.sources ? deduplicateConnectionSources(input.sources) : [];
  const deduplicatedCount = dedupedSources.length;

  // 6. Totals
  const monthlyEquivalentCents = baseMonthlyCents + seatsCostCents + streams.totalCostCents + proposalsCostCents;
  const totalInvoicedCents = isAnnual && !isDesignPartner ? monthlyEquivalentCents * 12 : monthlyEquivalentCents;

  return {
    tier,
    isDesignPartner,
    billingInterval: input.billingInterval,
    seats: {
      requested: requestedSeats,
      included: config.includedSeats,
      additional: additionalSeats,
      monthlyEquivalentCents: seatsCostCents,
      ratePerSeatCents: seatRateCents,
    },
    baseMonthlyEquivalentCents: baseMonthlyCents,
    streams,
    proposals: {
      requested: requestedProposals,
      included: config.includedProposals,
      additionalPacks,
      monthlyEquivalentCents: proposalsCostCents,
      ratePerPackCents: packRateCents,
    },
    sources: {
      deduplicatedCount,
      includedCount: config.includedSources,
    },
    monthlyEquivalentCents,
    totalInvoicedCents,
    display: {
      monthlyEquivalentFormatted: formatCurrency(monthlyEquivalentCents),
      totalInvoicedFormatted:
        isAnnual && !isDesignPartner
          ? `${formatCurrency(totalInvoicedCents)}/yr`
          : `${formatCurrency(monthlyEquivalentCents)}/mo`,
      baseFormatted: formatCurrency(baseMonthlyCents),
      seatsFormatted: formatCurrency(seatsCostCents),
      streamsFormatted: formatCurrency(streams.totalCostCents),
      proposalsFormatted: formatCurrency(proposalsCostCents),
      previewNotice: isDesignPartner
        ? "Design Partner Cohort Estimate Preview (Subject to Eligibility Approval)"
        : undefined,
    },
  };
}

export const calculateWorkspaceEstimate = calculateDeterministicPricing;
