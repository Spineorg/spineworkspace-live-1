import { describe, expect, it } from "vitest";
import {
  calculateStreamAllocation,
  calculateWorkspaceEstimate,
  deduplicateConnectionSources,
  PRICING_CONSTANTS,
  type ConnectionSource,
} from "./domain-pricing-contract";

/**
 * Milestone 2 Challenger 1 — Empirical Adversarial Stress Test Suite
 *
 * Exhaustively tests:
 * 1. Seat boundaries (0, 5, 6, 100, negative, undefined, large)
 * 2. Mixed streams (within 10 allowance, over allowance, partial absorption)
 * 3. Discrete proposal packs (0, 1500, 1501, 2500, 2501, 10000)
 * 4. Design Partner evaluation program non-stacking & conversion rules
 * 5. Connection deduplication by workspaceId + providerKey + externalInstanceId
 */

describe("Challenger M2.1: Seat Boundary Adversarial Tests", () => {
  it("0 seats clamps to included base (5 seats on Team tier) with 0 additional seat fee", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: 0,
    });
    expect(monthly.seats.requested).toBe(5);
    expect(monthly.seats.included).toBe(5);
    expect(monthly.seats.additional).toBe(0);
    expect(monthly.seats.monthlyEquivalentCents).toBe(0);
    expect(monthly.baseMonthlyEquivalentCents).toBe(24900);
    expect(monthly.monthlyEquivalentCents).toBe(24900);
    expect(monthly.totalInvoicedCents).toBe(24900);
    expect(monthly.display.monthlyEquivalentFormatted).toBe("$249");
    expect(monthly.display.seatsFormatted).toBe("$0");

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      seats: 0,
    });
    expect(annual.seats.requested).toBe(5);
    expect(annual.seats.included).toBe(5);
    expect(annual.seats.additional).toBe(0);
    expect(annual.seats.monthlyEquivalentCents).toBe(0);
    expect(annual.baseMonthlyEquivalentCents).toBe(19920);
    expect(annual.monthlyEquivalentCents).toBe(19920);
    expect(annual.totalInvoicedCents).toBe(239040); // 19920 * 12
    expect(annual.display.monthlyEquivalentFormatted).toBe("$199.20");
    expect(annual.display.totalInvoicedFormatted).toBe("$2,390.40/yr");
  });

  it("5 seats is the exact included boundary (0 additional seat cost)", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: 5,
    });
    expect(monthly.seats.requested).toBe(5);
    expect(monthly.seats.included).toBe(5);
    expect(monthly.seats.additional).toBe(0);
    expect(monthly.seats.monthlyEquivalentCents).toBe(0);
    expect(monthly.monthlyEquivalentCents).toBe(24900);

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      seats: 5,
    });
    expect(annual.seats.requested).toBe(5);
    expect(annual.seats.included).toBe(5);
    expect(annual.seats.additional).toBe(0);
    expect(annual.seats.monthlyEquivalentCents).toBe(0);
    expect(annual.monthlyEquivalentCents).toBe(19920);
    expect(annual.totalInvoicedCents).toBe(239040);
  });

  it("6 seats = 1 extra seat: $29.00/mo monthly, $23.20/mo annual equivalent ($278.40/yr invoiced)", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: 6,
    });
    expect(monthly.seats.requested).toBe(6);
    expect(monthly.seats.included).toBe(5);
    expect(monthly.seats.additional).toBe(1);
    expect(monthly.seats.ratePerSeatCents).toBe(2900); // $29.00
    expect(monthly.seats.monthlyEquivalentCents).toBe(2900);
    expect(monthly.monthlyEquivalentCents).toBe(24900 + 2900); // 27800c = $278.00
    expect(monthly.totalInvoicedCents).toBe(27800);
    expect(monthly.display.monthlyEquivalentFormatted).toBe("$278");
    expect(monthly.display.seatsFormatted).toBe("$29");

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      seats: 6,
    });
    expect(annual.seats.requested).toBe(6);
    expect(annual.seats.included).toBe(5);
    expect(annual.seats.additional).toBe(1);
    expect(annual.seats.ratePerSeatCents).toBe(2320); // 2900 * 0.80 = 2320c = $23.20
    expect(annual.seats.monthlyEquivalentCents).toBe(2320);
    expect(annual.monthlyEquivalentCents).toBe(19920 + 2320); // 22240c = $222.40/mo
    // Annual total invoiced: 22240 * 12 = 266880c ($2,668.80)
    expect(annual.totalInvoicedCents).toBe(266880);
    // Additional seat portion invoiced annually: 2320 * 12 = 27840c = $278.40/yr
    expect(annual.seats.ratePerSeatCents * 12).toBe(27840);
    expect(annual.display.monthlyEquivalentFormatted).toBe("$222.40");
    expect(annual.display.totalInvoicedFormatted).toBe("$2,668.80/yr");
  });

  it("100 seats = 95 extra seats: computes exact integer cent pricing", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: 100,
    });
    expect(monthly.seats.requested).toBe(100);
    expect(monthly.seats.included).toBe(5);
    expect(monthly.seats.additional).toBe(95);
    expect(monthly.seats.ratePerSeatCents).toBe(2900);
    // 95 * 2900c = 275500c ($2,755.00)
    expect(monthly.seats.monthlyEquivalentCents).toBe(275500);
    // 24900 + 275500 = 300400c ($3,004.00)
    expect(monthly.monthlyEquivalentCents).toBe(300400);
    expect(monthly.totalInvoicedCents).toBe(300400);

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      seats: 100,
    });
    expect(annual.seats.requested).toBe(100);
    expect(annual.seats.additional).toBe(95);
    expect(annual.seats.ratePerSeatCents).toBe(2320); // $23.20
    // 95 * 2320c = 220400c ($2,204.00/mo)
    expect(annual.seats.monthlyEquivalentCents).toBe(220400);
    // 19920 + 220400 = 240320c ($2,403.20/mo)
    expect(annual.monthlyEquivalentCents).toBe(240320);
    // 240320 * 12 = 2883840c ($28,838.40/yr)
    expect(annual.totalInvoicedCents).toBe(2883840);
    expect(annual.display.monthlyEquivalentFormatted).toBe("$2,403.20");
    expect(annual.display.totalInvoicedFormatted).toBe("$28,838.40/yr");
  });

  it("negative or undefined seats safely default to included seats without throwing", () => {
    const negative = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: -10,
    });
    expect(negative.seats.requested).toBe(5);
    expect(negative.seats.additional).toBe(0);

    const undef = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      seats: undefined,
    });
    expect(undef.seats.requested).toBe(5);
    expect(undef.seats.additional).toBe(0);
  });
});

describe("Challenger M2.1: Mixed Streams Allocation Stress Tests", () => {
  it("within 10 allowance: 5 standard + 5 real-time absorbs with $10.00 total delta (5 * $2.00)", () => {
    const monthlyAllocation = calculateStreamAllocation("team", 5, 5, "monthly");
    expect(monthlyAllocation.standardRequested).toBe(5);
    expect(monthlyAllocation.realtimeRequested).toBe(5);
    expect(monthlyAllocation.totalRequested).toBe(10);
    expect(monthlyAllocation.includedAllowance).toBe(10);
    expect(monthlyAllocation.coveredStandard).toBe(5);
    expect(monthlyAllocation.coveredRealtime).toBe(5);
    expect(monthlyAllocation.excessStandard).toBe(0);
    expect(monthlyAllocation.excessRealtime).toBe(0);
    // Upgrade delta: 5 * 200c = 1000c ($10.00)
    expect(monthlyAllocation.totalCostCents).toBe(1000);

    const monthlyEstimate = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      standardStreams: 5,
      realtimeStreams: 5,
    });
    expect(monthlyEstimate.streams.totalCostCents).toBe(1000);
    expect(monthlyEstimate.monthlyEquivalentCents).toBe(24900 + 1000); // 25900c ($259.00)
    expect(monthlyEstimate.display.streamsFormatted).toBe("$10");

    // Annual billing: 20% discount applies to upgrade delta (200c * 0.8 = 160c)
    // 5 * 160c = 800c ($8.00/mo equivalent)
    const annualAllocation = calculateStreamAllocation("team", 5, 5, "annual");
    expect(annualAllocation.coveredRealtime).toBe(5);
    expect(annualAllocation.totalCostCents).toBe(800);

    const annualEstimate = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      standardStreams: 5,
      realtimeStreams: 5,
    });
    expect(annualEstimate.streams.totalCostCents).toBe(800);
    expect(annualEstimate.monthlyEquivalentCents).toBe(19920 + 800); // 20720c ($207.20/mo)
    expect(annualEstimate.totalInvoicedCents).toBe(20720 * 12); // 248640c ($2,486.40/yr)
    expect(annualEstimate.display.streamsFormatted).toBe("$8");
  });

  it("over allowance: 10 standard + 5 real-time (10 standard absorbed, 5 real-time excess at $10.00/mo or $8.00/mo annual)", () => {
    const monthlyAllocation = calculateStreamAllocation("team", 10, 5, "monthly");
    expect(monthlyAllocation.standardRequested).toBe(10);
    expect(monthlyAllocation.realtimeRequested).toBe(5);
    expect(monthlyAllocation.totalRequested).toBe(15);
    expect(monthlyAllocation.coveredStandard).toBe(10);
    expect(monthlyAllocation.coveredRealtime).toBe(0); // 0 remaining included slots
    expect(monthlyAllocation.excessStandard).toBe(0);
    expect(monthlyAllocation.excessRealtime).toBe(5);
    // 5 excess real-time * 1000c = 5000c ($50.00/mo)
    expect(monthlyAllocation.totalCostCents).toBe(5000);

    const monthlyEstimate = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      standardStreams: 10,
      realtimeStreams: 5,
    });
    expect(monthlyEstimate.streams.totalCostCents).toBe(5000);
    expect(monthlyEstimate.monthlyEquivalentCents).toBe(24900 + 5000); // 29900c ($299.00)
    expect(monthlyEstimate.display.streamsFormatted).toBe("$50");

    // Annual billing: 5 excess real-time * 800c (1000 * 0.8) = 4000c ($40.00/mo)
    const annualAllocation = calculateStreamAllocation("team", 10, 5, "annual");
    expect(annualAllocation.coveredStandard).toBe(10);
    expect(annualAllocation.coveredRealtime).toBe(0);
    expect(annualAllocation.excessRealtime).toBe(5);
    expect(annualAllocation.totalCostCents).toBe(4000);

    const annualEstimate = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      standardStreams: 10,
      realtimeStreams: 5,
    });
    expect(annualEstimate.streams.totalCostCents).toBe(4000);
    expect(annualEstimate.monthlyEquivalentCents).toBe(19920 + 4000); // 23920c ($239.20/mo)
    expect(annualEstimate.totalInvoicedCents).toBe(23920 * 12); // 287040c ($2,870.40/yr)
    expect(annualEstimate.display.streamsFormatted).toBe("$40");
  });

  it("partial absorption: 7 standard + 8 real-time on Team tier (10 included allowance)", () => {
    // 7 standard absorbed ($0)
    // 3 real-time absorbed with upgrade delta (3 * 200c = 600c monthly; 3 * 160c = 480c annual)
    // 5 real-time excess (5 * 1000c = 5000c monthly; 5 * 800c = 4000c annual)
    // Monthly total: 600c + 5000c = 5600c ($56.00)
    // Annual total: 480c + 4000c = 4480c ($44.80)
    const monthly = calculateStreamAllocation("team", 7, 8, "monthly");
    expect(monthly.coveredStandard).toBe(7);
    expect(monthly.coveredRealtime).toBe(3);
    expect(monthly.excessStandard).toBe(0);
    expect(monthly.excessRealtime).toBe(5);
    expect(monthly.totalCostCents).toBe(5600);

    const annual = calculateStreamAllocation("team", 7, 8, "annual");
    expect(annual.coveredStandard).toBe(7);
    expect(annual.coveredRealtime).toBe(3);
    expect(annual.excessRealtime).toBe(5);
    expect(annual.totalCostCents).toBe(4480);
  });

  it("excess standard streams beyond allowance: 14 standard + 2 real-time", () => {
    // 10 standard absorbed ($0)
    // 4 standard excess: 4 * 800c = 3200c monthly (4 * 640c = 2560c annual)
    // 2 real-time excess: 2 * 1000c = 2000c monthly (2 * 800c = 1600c annual)
    // Monthly total: 3200 + 2000 = 5200c ($52.00)
    // Annual total: 2560 + 1600 = 4160c ($41.60)
    const monthly = calculateStreamAllocation("team", 14, 2, "monthly");
    expect(monthly.coveredStandard).toBe(10);
    expect(monthly.coveredRealtime).toBe(0);
    expect(monthly.excessStandard).toBe(4);
    expect(monthly.excessRealtime).toBe(2);
    expect(monthly.totalCostCents).toBe(5200);

    const annual = calculateStreamAllocation("team", 14, 2, "annual");
    expect(annual.coveredStandard).toBe(10);
    expect(annual.coveredRealtime).toBe(0);
    expect(annual.excessStandard).toBe(4);
    expect(annual.excessRealtime).toBe(2);
    expect(annual.totalCostCents).toBe(4160);
  });

  it("safely handles negative or float stream counts", () => {
    const neg = calculateStreamAllocation("team", -5, -3, "monthly");
    expect(neg.standardRequested).toBe(0);
    expect(neg.realtimeRequested).toBe(0);
    expect(neg.totalCostCents).toBe(0);

    const floatReq = calculateStreamAllocation("team", 3.7, 4.2, "monthly");
    expect(floatReq.standardRequested).toBe(3);
    expect(floatReq.realtimeRequested).toBe(4);
  });
});

describe("Challenger M2.1: Discrete Proposal Packs Stress Tests", () => {
  it("0 proposals requested defaults to included allowance (0 packs, $0 cost)", () => {
    const res = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 0,
    });
    expect(res.proposals.requested).toBe(1500);
    expect(res.proposals.included).toBe(1500);
    expect(res.proposals.additionalPacks).toBe(0);
    expect(res.proposals.monthlyEquivalentCents).toBe(0);
    expect(res.display.proposalsFormatted).toBe("$0");
  });

  it("1500 proposals requested is exact included allowance (0 packs, $0 cost)", () => {
    const res = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 1500,
    });
    expect(res.proposals.requested).toBe(1500);
    expect(res.proposals.included).toBe(1500);
    expect(res.proposals.additionalPacks).toBe(0);
    expect(res.proposals.monthlyEquivalentCents).toBe(0);
  });

  it("1501 proposals requires 1 discrete 1,000 pack = $20.00 monthly ($16.00 annual)", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 1501,
    });
    expect(monthly.proposals.requested).toBe(1501);
    expect(monthly.proposals.additionalPacks).toBe(1);
    expect(monthly.proposals.ratePerPackCents).toBe(2000);
    expect(monthly.proposals.monthlyEquivalentCents).toBe(2000); // $20.00
    expect(monthly.display.proposalsFormatted).toBe("$20");

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      proposals: 1501,
    });
    expect(annual.proposals.requested).toBe(1501);
    expect(annual.proposals.additionalPacks).toBe(1);
    expect(annual.proposals.ratePerPackCents).toBe(1600); // 2000 * 0.8 = 1600c ($16.00)
    expect(annual.proposals.monthlyEquivalentCents).toBe(1600);
    expect(annual.display.proposalsFormatted).toBe("$16");
  });

  it("2500 proposals requires exactly 1 pack = $20.00 monthly ($16.00 annual)", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 2500,
    });
    expect(monthly.proposals.requested).toBe(2500);
    expect(monthly.proposals.additionalPacks).toBe(1); // (2500 - 1500) = 1000 / 1000 = 1
    expect(monthly.proposals.monthlyEquivalentCents).toBe(2000);

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      proposals: 2500,
    });
    expect(annual.proposals.additionalPacks).toBe(1);
    expect(annual.proposals.monthlyEquivalentCents).toBe(1600);
  });

  it("2501 proposals requires 2 packs = $40.00 monthly ($32.00 annual)", () => {
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 2501,
    });
    expect(monthly.proposals.requested).toBe(2501);
    expect(monthly.proposals.additionalPacks).toBe(2); // ceil((2501 - 1500)/1000) = ceil(1001/1000) = 2
    expect(monthly.proposals.ratePerPackCents).toBe(2000);
    expect(monthly.proposals.monthlyEquivalentCents).toBe(4000); // $40.00
    expect(monthly.display.proposalsFormatted).toBe("$40");

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      proposals: 2501,
    });
    expect(annual.proposals.requested).toBe(2501);
    expect(annual.proposals.additionalPacks).toBe(2);
    expect(annual.proposals.ratePerPackCents).toBe(1600);
    expect(annual.proposals.monthlyEquivalentCents).toBe(3200); // $32.00
    expect(annual.display.proposalsFormatted).toBe("$32");
  });

  it("large proposal scale (10,000 proposals): computes 9 packs accurately", () => {
    // 10,000 - 1500 = 8500 excess -> 9 packs
    const monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      proposals: 10000,
    });
    expect(monthly.proposals.additionalPacks).toBe(9);
    expect(monthly.proposals.monthlyEquivalentCents).toBe(9 * 2000); // 18000c = $180.00

    const annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      proposals: 10000,
    });
    expect(annual.proposals.additionalPacks).toBe(9);
    expect(annual.proposals.monthlyEquivalentCents).toBe(9 * 1600); // 14400c = $144.00
  });
});

describe("Challenger M2.1: Design Partner Non-Stacking & Conversion Stress Tests", () => {
  it("applies flat $149.00/mo and NEVER stacks with 20% annual discount", () => {
    const dpMonthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      isDesignPartnerPreview: true,
    });
    expect(dpMonthly.isDesignPartner).toBe(true);
    expect(dpMonthly.baseMonthlyEquivalentCents).toBe(14900); // $149.00
    expect(dpMonthly.monthlyEquivalentCents).toBe(14900);
    expect(dpMonthly.totalInvoicedCents).toBe(14900);
    expect(dpMonthly.display.monthlyEquivalentFormatted).toBe("$149");
    expect(dpMonthly.display.totalInvoicedFormatted).toBe("$149/mo");
    expect(dpMonthly.display.previewNotice).toBe(
      "Design Partner Cohort Estimate Preview (Subject to Eligibility Approval)"
    );

    // Adversarial: passing billingInterval: "annual" MUST NOT reduce $149.00 by 20% ($119.20)
    // AND must NOT multiply total invoiced by 12 (must bill monthly for the 6-month evaluation)
    const dpAnnual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      isDesignPartnerPreview: true,
    });
    expect(dpAnnual.isDesignPartner).toBe(true);
    expect(dpAnnual.baseMonthlyEquivalentCents).toBe(14900); // Exactly $149.00, not 11920c
    expect(dpAnnual.monthlyEquivalentCents).toBe(14900);
    expect(dpAnnual.totalInvoicedCents).toBe(14900); // Billed monthly, NOT 14900 * 12
    expect(dpAnnual.display.monthlyEquivalentFormatted).toBe("$149");
    expect(dpAnnual.display.totalInvoicedFormatted).toBe("$149/mo"); // NOT $1,788.00/yr
  });

  it("Design partner evaluation program constants and month 7 conversion target", () => {
    // Constitutional rule: 6 months duration
    expect(PRICING_CONSTANTS.DESIGN_PARTNER_DURATION_MONTHS).toBe(6);
    expect(PRICING_CONSTANTS.DESIGN_PARTNER_MONTHLY_CENTS).toBe(14900);

    // Month 7 conversion: reverts to standard Team tier
    const month7Monthly = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      isDesignPartnerPreview: false, // Converted to standard
    });
    expect(month7Monthly.baseMonthlyEquivalentCents).toBe(24900); // $249.00/mo
    expect(month7Monthly.display.monthlyEquivalentFormatted).toBe("$249");

    const month7Annual = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      isDesignPartnerPreview: false, // Converted to standard
    });
    expect(month7Annual.baseMonthlyEquivalentCents).toBe(19920); // $199.20/mo
    expect(month7Annual.totalInvoicedCents).toBe(239040); // $2,390.40/yr
    expect(month7Annual.display.monthlyEquivalentFormatted).toBe("$199.20");
  });

  it("add-ons under Design Partner preview are billed at full monthly rates without annual discount", () => {
    // 6 seats (1 extra seat) + 1 proposal pack under Design Partner preview with annual billing
    const res = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "annual",
      isDesignPartnerPreview: true,
      seats: 6,
      proposals: 2500,
    });
    expect(res.isDesignPartner).toBe(true);
    expect(res.baseMonthlyEquivalentCents).toBe(14900);
    // Extra seat is billed at monthly $29.00 (2900c), not discounted $23.20 (2320c)
    expect(res.seats.ratePerSeatCents).toBe(2900);
    expect(res.seats.monthlyEquivalentCents).toBe(2900);
    // Proposal pack is billed at monthly $20.00 (2000c), not discounted $16.00 (1600c)
    expect(res.proposals.ratePerPackCents).toBe(2000);
    expect(res.proposals.monthlyEquivalentCents).toBe(2000);
    // Total monthly: 14900 + 2900 + 2000 = 19800c ($198.00)
    expect(res.monthlyEquivalentCents).toBe(19800);
    expect(res.totalInvoicedCents).toBe(19800);
  });

  it("Design partner preview flag is ignored on non-team tiers (pro, free)", () => {
    const pro = calculateWorkspaceEstimate({
      tier: "pro",
      billingInterval: "monthly",
      isDesignPartnerPreview: true,
    });
    expect(pro.isDesignPartner).toBe(false);
    expect(pro.baseMonthlyEquivalentCents).toBe(1900);

    const free = calculateWorkspaceEstimate({
      tier: "free",
      billingInterval: "monthly",
      isDesignPartnerPreview: true,
    });
    expect(free.isDesignPartner).toBe(false);
    expect(free.baseMonthlyEquivalentCents).toBe(0);
  });
});

describe("Challenger M2.1: Stable Connection Identity Deduplication Stress Tests", () => {
  it("deduplicates 2 identical connections with same externalInstanceId into 1 source", () => {
    const sources: ConnectionSource[] = [
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100", domain: "sales" },
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100", domain: "account-success" },
    ];
    const deduped = deduplicateConnectionSources(sources);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.externalInstanceId).toBe("na100");
  });

  it("keeps 2 different externalInstanceIds as 2 separate sources", () => {
    const sources: ConnectionSource[] = [
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100", domain: "sales" },
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "eu40", domain: "sales" },
    ];
    const deduped = deduplicateConnectionSources(sources);
    expect(deduped).toHaveLength(2);
  });

  it("is case-insensitive across providerKey and externalInstanceId", () => {
    const sources: ConnectionSource[] = [
      { workspaceId: "ws_acme", providerKey: "Salesforce", externalInstanceId: "NA100" },
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100" },
      { workspaceId: "ws_acme", providerKey: "SALESFORCE", externalInstanceId: "Na100" },
    ];
    const deduped = deduplicateConnectionSources(sources);
    expect(deduped).toHaveLength(1);
  });

  it("enforces cross-workspace isolation (same providerKey and externalInstanceId in different workspaces are distinct)", () => {
    const sources: ConnectionSource[] = [
      { workspaceId: "ws_tenant_1", providerKey: "salesforce", externalInstanceId: "na100" },
      { workspaceId: "ws_tenant_2", providerKey: "salesforce", externalInstanceId: "na100" },
    ];
    const deduped = deduplicateConnectionSources(sources);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.workspaceId).toBe("ws_tenant_1");
    expect(deduped[1]?.workspaceId).toBe("ws_tenant_2");
  });

  it("integrates cleanly into calculateWorkspaceEstimate sources summary", () => {
    const sources: ConnectionSource[] = [
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100" },
      { workspaceId: "ws_acme", providerKey: "salesforce", externalInstanceId: "na100" },
      { workspaceId: "ws_acme", providerKey: "zendesk", externalInstanceId: "main" },
      { workspaceId: "ws_acme", providerKey: "github", externalInstanceId: "org-spine" },
    ];
    const res = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      sources,
    });
    expect(res.sources.deduplicatedCount).toBe(3);
    expect(res.sources.includedCount).toBe(15);
  });

  it("handles empty sources array or undefined safely", () => {
    const emptyRes = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      sources: [],
    });
    expect(emptyRes.sources.deduplicatedCount).toBe(0);

    const undefRes = calculateWorkspaceEstimate({
      tier: "team",
      billingInterval: "monthly",
      sources: undefined,
    });
    expect(undefRes.sources.deduplicatedCount).toBe(0);
  });
});
