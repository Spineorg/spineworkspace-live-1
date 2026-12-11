import { describe, expect, it } from "vitest";
import {
  calculateDeterministicPricing,
  calculateStreamAllocation,
  calculateWorkspaceEstimate,
  deduplicateConnectionSources,
  formatCurrency,
} from "./domain-pricing-contract";

describe("Domain Pricing Contract (Detail C)", () => {
  describe("Exact 20% Annual Discount Arithmetic (Integer Cents)", () => {
    it("Free tier calculates to exactly 0 cents", () => {
      const monthly = calculateDeterministicPricing({ tier: "free", billingInterval: "monthly" });
      expect(monthly.monthlyEquivalentCents).toBe(0);
      expect(monthly.totalInvoicedCents).toBe(0);
      expect(monthly.display.monthlyEquivalentFormatted).toBe("$0");

      const annual = calculateDeterministicPricing({ tier: "free", billingInterval: "annual" });
      expect(annual.monthlyEquivalentCents).toBe(0);
      expect(annual.totalInvoicedCents).toBe(0);
      expect(annual.display.monthlyEquivalentFormatted).toBe("$0");
    });

    it("User Pro tier: $19.00 monthly, $15.20/mo annual equivalent, $182.40/yr invoiced", () => {
      const monthly = calculateDeterministicPricing({ tier: "pro", billingInterval: "monthly" });
      expect(monthly.baseMonthlyEquivalentCents).toBe(1900);
      expect(monthly.monthlyEquivalentCents).toBe(1900);
      expect(monthly.totalInvoicedCents).toBe(1900);
      expect(monthly.display.monthlyEquivalentFormatted).toBe("$19");
      expect(monthly.display.totalInvoicedFormatted).toBe("$19/mo");

      const annual = calculateDeterministicPricing({ tier: "pro", billingInterval: "annual" });
      // Exact 20% discount: 1900 * 0.80 = 1520 cents
      expect(annual.baseMonthlyEquivalentCents).toBe(1520);
      expect(annual.monthlyEquivalentCents).toBe(1520);
      // Invoiced annually: 1520 * 12 = 18240 cents ($182.40)
      expect(annual.totalInvoicedCents).toBe(18240);
      expect(annual.display.monthlyEquivalentFormatted).toBe("$15.20");
      expect(annual.display.totalInvoicedFormatted).toBe("$182.40/yr");
    });

    it("Team Base tier: $249.00 monthly, $199.20/mo annual equivalent, $2,390.40/yr invoiced", () => {
      const monthly = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly" });
      expect(monthly.baseMonthlyEquivalentCents).toBe(24900);
      expect(monthly.monthlyEquivalentCents).toBe(24900);
      expect(monthly.totalInvoicedCents).toBe(24900);
      expect(monthly.display.monthlyEquivalentFormatted).toBe("$249");
      expect(monthly.display.totalInvoicedFormatted).toBe("$249/mo");

      const annual = calculateDeterministicPricing({ tier: "team", billingInterval: "annual" });
      // Exact 20% discount: 24900 * 0.80 = 19920 cents ($199.20)
      expect(annual.baseMonthlyEquivalentCents).toBe(19920);
      expect(annual.monthlyEquivalentCents).toBe(19920);
      // Invoiced annually: 19920 * 12 = 239040 cents ($2,390.40)
      expect(annual.totalInvoicedCents).toBe(239040);
      expect(annual.display.monthlyEquivalentFormatted).toBe("$199.20");
      expect(annual.display.totalInvoicedFormatted).toBe("$2,390.40/yr");
    });

    it("Team Extra Seats: $29.00/seat/mo monthly, $23.20/seat/mo annual equivalent, $278.40/seat/yr invoiced", () => {
      // 6 seats = 5 included + 1 extra
      const monthly1 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly", seats: 6 });
      expect(monthly1.seats.requested).toBe(6);
      expect(monthly1.seats.included).toBe(5);
      expect(monthly1.seats.additional).toBe(1);
      expect(monthly1.seats.ratePerSeatCents).toBe(2900);
      expect(monthly1.seats.monthlyEquivalentCents).toBe(2900);
      expect(monthly1.monthlyEquivalentCents).toBe(24900 + 2900); // 27800c ($278.00)

      const annual1 = calculateDeterministicPricing({ tier: "team", billingInterval: "annual", seats: 6 });
      expect(annual1.seats.ratePerSeatCents).toBe(2320); // 2900 * 0.80 = 2320 cents ($23.20)
      expect(annual1.seats.monthlyEquivalentCents).toBe(2320);
      expect(annual1.monthlyEquivalentCents).toBe(19920 + 2320); // 22240c ($222.40)
      expect(annual1.totalInvoicedCents).toBe(22240 * 12); // 266880c ($2,668.80)

      // 10 seats = 5 included + 5 extra
      const annual5 = calculateDeterministicPricing({ tier: "team", billingInterval: "annual", seats: 10 });
      expect(annual5.seats.additional).toBe(5);
      expect(annual5.seats.monthlyEquivalentCents).toBe(5 * 2320); // 11600c ($116.00)
      // 5 extra seats invoiced annually: 5 * 27840 = 139200c ($1,392.00)
      expect(5 * 2320 * 12).toBe(139200);
    });
  });

  describe("Explicit Included-Stream Allocation Rule", () => {
    it("covers standard streams first up to included allowance", () => {
      // Team has 10 streams included. Request 6 standard, 6 real-time (12 total).
      const allocation = calculateStreamAllocation("team", 6, 6, "monthly");
      expect(allocation.standardRequested).toBe(6);
      expect(allocation.realtimeRequested).toBe(6);
      expect(allocation.includedAllowance).toBe(10);
      expect(allocation.coveredStandard).toBe(6);
      expect(allocation.coveredRealtime).toBe(4); // remaining 4 slots of allowance
      expect(allocation.excessStandard).toBe(0);
      expect(allocation.excessRealtime).toBe(2); // 6 - 4 = 2 excess real-time

      // Cost: 4 real-time upgrade deltas @ $2.00 (200c) + 2 excess real-time @ $10.00 (1000c)
      // = 800c + 2000c = 2800c ($28.00)
      expect(allocation.totalCostCents).toBe(2800);
    });

    it("applies 20% discount on streams for annual billing", () => {
      // Annual: upgrade delta = 160c, excess rt = 800c
      // 4 * 160c + 2 * 800c = 640c + 1600c = 2240c ($22.40/mo equivalent)
      const allocationAnnual = calculateStreamAllocation("team", 6, 6, "annual");
      expect(allocationAnnual.coveredRealtime).toBe(4);
      expect(allocationAnnual.excessRealtime).toBe(2);
      expect(allocationAnnual.totalCostCents).toBe(2240);
    });

    it("charges standard overage when standard streams exceed allowance", () => {
      // Team: 10 included. Request 12 standard, 0 real-time.
      const allocation = calculateStreamAllocation("team", 12, 0, "monthly");
      expect(allocation.coveredStandard).toBe(10);
      expect(allocation.excessStandard).toBe(2);
      expect(allocation.totalCostCents).toBe(2 * 800); // 1600c ($16.00)
    });
  });

  describe("Workspace-Scoped Proposal Credit Pool", () => {
    it("allocates discrete 1,000-proposal packs beyond included pool", () => {
      // Team includes 1,500 proposals/mo.
      // 1,500 requested -> 0 packs
      const res0 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly", proposals: 1500 });
      expect(res0.proposals.additionalPacks).toBe(0);
      expect(res0.proposals.monthlyEquivalentCents).toBe(0);

      // 1,501 requested -> 1 pack (ceil((1501-1500)/1000) = 1) -> 2000c ($20.00)
      const res1 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly", proposals: 1501 });
      expect(res1.proposals.additionalPacks).toBe(1);
      expect(res1.proposals.monthlyEquivalentCents).toBe(2000);

      // 2,500 requested -> 1 pack -> 2000c ($20.00)
      const res2 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly", proposals: 2500 });
      expect(res2.proposals.additionalPacks).toBe(1);
      expect(res2.proposals.monthlyEquivalentCents).toBe(2000);

      // 2,501 requested -> 2 packs -> 4000c ($40.00)
      const res3 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly", proposals: 2501 });
      expect(res3.proposals.additionalPacks).toBe(2);
      expect(res3.proposals.monthlyEquivalentCents).toBe(4000);
    });

    it("applies 20% discount on proposal packs for annual billing", () => {
      // 2 packs: 2 * (2000 * 0.80) = 2 * 1600c = 3200c ($32.00/mo)
      const resAnnual = calculateDeterministicPricing({ tier: "team", billingInterval: "annual", proposals: 2600 });
      expect(resAnnual.proposals.additionalPacks).toBe(2);
      expect(resAnnual.proposals.ratePerPackCents).toBe(1600);
      expect(resAnnual.proposals.monthlyEquivalentCents).toBe(3200);
    });
  });

  describe("6-Month Design Partner Evaluation Program", () => {
    it("applies $149.00/mo non-stackable rate to Team tier", () => {
      const dpMonthly = calculateDeterministicPricing({
        tier: "team",
        billingInterval: "monthly",
        isDesignPartnerPreview: true,
      });
      expect(dpMonthly.isDesignPartner).toBe(true);
      expect(dpMonthly.baseMonthlyEquivalentCents).toBe(14900);
      expect(dpMonthly.monthlyEquivalentCents).toBe(14900);
      expect(dpMonthly.display.previewNotice).toBe(
        "Design Partner Cohort Estimate Preview (Subject to Eligibility Approval)"
      );

      // Non-stackable with 20% annual discount: remains $149.00/mo base
      const dpAnnual = calculateDeterministicPricing({
        tier: "team",
        billingInterval: "annual",
        isDesignPartnerPreview: true,
      });
      expect(dpAnnual.isDesignPartner).toBe(true);
      expect(dpAnnual.baseMonthlyEquivalentCents).toBe(14900);
      expect(dpAnnual.monthlyEquivalentCents).toBe(14900);
    });

    it("does not apply Design Partner preview to non-team tiers", () => {
      const pro = calculateDeterministicPricing({
        tier: "pro",
        billingInterval: "monthly",
        isDesignPartnerPreview: true,
      });
      expect(pro.isDesignPartner).toBe(false);
      expect(pro.baseMonthlyEquivalentCents).toBe(1900);
    });
  });

  describe("Stable Connection Identity Deduplication", () => {
    it("deduplicates connections by workspaceId + providerKey + externalInstanceId", () => {
      const sources = [
        // Shared Salesforce NA instance used by sales and account-success
        { workspaceId: "ws_1", providerKey: "salesforce", externalInstanceId: "na100", domain: "sales" },
        { workspaceId: "ws_1", providerKey: "Salesforce", externalInstanceId: "NA100", domain: "account-success" },
        // Separate Salesforce EU instance
        { workspaceId: "ws_1", providerKey: "salesforce", externalInstanceId: "eu40", domain: "sales" },
        // Zendesk instance
        { workspaceId: "ws_1", providerKey: "zendesk", externalInstanceId: "support-main", domain: "support" },
      ];

      const deduped = deduplicateConnectionSources(sources);
      // NA100 should be counted once; EU40 once; Zendesk once = 3 sources
      expect(deduped).toHaveLength(3);
    });
  });

  describe("Aliases and Helper Consistency", () => {
    it("exports calculateWorkspaceEstimate identical to calculateDeterministicPricing", () => {
      const res1 = calculateDeterministicPricing({ tier: "team", billingInterval: "monthly" });
      const res2 = calculateWorkspaceEstimate({ tier: "team", billingInterval: "monthly" });
      expect(res1).toEqual(res2);
    });

    it("formats currency cleanly with formatCurrency", () => {
      expect(formatCurrency(0)).toBe("$0");
      expect(formatCurrency(1900)).toBe("$19");
      expect(formatCurrency(1520)).toBe("$15.20");
      expect(formatCurrency(19920)).toBe("$199.20");
      expect(formatCurrency(24900)).toBe("$249");
      expect(formatCurrency(239040)).toBe("$2,390.40");
      expect(formatCurrency(24900, { forceDecimals: true })).toBe("$249.00");
    });
  });
});
