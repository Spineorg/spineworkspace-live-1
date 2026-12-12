import { describe, expect, it } from "vitest";

import {
  ACCOUNT_360_COVERAGE_CONTRACT,
  capabilityIdToContextDomains,
  evaluateProjectionCoverage,
  projectionClaimIsSubstantiated,
} from "./projection-coverage-contract.js";

describe("Projection coverage contract", () => {
  it("maps capabilities to semantic domains, not vendors", () => {
    expect(capabilityIdToContextDomains("crm.account.read")).toContain("customer");
    expect(capabilityIdToContextDomains("billing.invoice.read")).toContain("commercial");
    expect(capabilityIdToContextDomains("support.ticket.read")).toContain("support");
    expect(capabilityIdToContextDomains("email.send")).toContain("communications");
    expect(capabilityIdToContextDomains("work.task.read")).toContain("work");
  });

  it("is UNAVAILABLE with no connected context", () => {
    const ev = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, { capabilityIds: [] });
    expect(ev.eligibility).toBe("UNAVAILABLE");
    expect(ev.displayLabel).toBe("Account Overview");
    expect(projectionClaimIsSubstantiated(ev)).toBe(false);
  });

  it("is PARTIAL with CRM only — must not claim Account 360", () => {
    const ev = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, {
      capabilityIds: ["crm.account.read", "crm.opportunity.read"],
    });
    expect(ev.eligibility).toBe("PARTIAL");
    expect(ev.displayLabel).toBe("Account Overview");
    expect(ev.displayLabel).not.toBe("Account 360");
    expect(ev.missingRequiredDomains).toContain("commercial");
    expect(ev.reason).toMatch(/customer context alone/i);
  });

  it("uses Account Context label when customer + commercial + support but not full 360", () => {
    const ev = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, {
      capabilityIds: ["crm.account.read", "billing.invoice.read", "support.ticket.read"],
    });
    expect(ev.eligibility).toBe("PARTIAL");
    expect(ev.displayLabel).toBe("Account Context");
    expect(ev.missingRequiredDomains).toEqual(
      expect.arrayContaining(["communications", "work"])
    );
  });

  it("is READY when all required semantic domains are satisfied", () => {
    const ev = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, {
      capabilityIds: [
        "crm.account.read",
        "billing.invoice.read",
        "support.ticket.read",
        "email.send",
        "calendar.event.read",
        "work.task.read",
      ],
    });
    expect(ev.eligibility).toBe("READY");
    expect(ev.displayLabel).toBe("Account 360");
    expect(projectionClaimIsSubstantiated(ev)).toBe(true);
    expect(ev.missingRequiredDomains).toEqual([]);
  });

  it("accepts alternate vendor stacks via the same capability vocabulary", () => {
    const ev = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, {
      capabilityIds: [
        "crm.account.read",
        "subscription.plan.read",
        "support.ticket.read",
        "teams.message.read",
        "work.approval.read",
      ],
    });
    expect(ev.eligibility).toBe("READY");
    expect(ev.displayLabel).toBe("Account 360");
  });
});
