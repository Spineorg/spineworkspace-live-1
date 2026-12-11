import { describe, expect, it } from "vitest";

import type { SemanticCapability } from "./contracts";

describe("SemanticCapability optional 09 §4 evidence/policy fields (G-35)", () => {
  it("constructs and round-trips WITHOUT the new optional fields (backward compatible)", () => {
    const semantic: SemanticCapability = {
      id: "crm.account.update",
      domain: "crm",
      name: "account.update",
      description: "Update a CRM account record.",
      inputSchema: { type: "object", properties: {} },
    };
    const round = JSON.parse(JSON.stringify(semantic)) as SemanticCapability;
    expect(round).toEqual(semantic);
    // The additive fields are absent, not manufactured.
    expect(round.semanticIntent).toBeUndefined();
    expect(round.evidenceRequirements).toBeUndefined();
    expect(round.policyRefs).toBeUndefined();
  });

  it("constructs and round-trips WITH semanticIntent, evidenceRequirements and policyRefs", () => {
    const semantic: SemanticCapability = {
      id: "finance.refund.issue",
      domain: "finance",
      name: "refund.issue",
      description: "Issue a refund against a settled invoice.",
      inputSchema: { type: "object", properties: {} },
      semanticIntent: "Return funds to a customer for a settled charge.",
      evidenceRequirements: ["approval_receipt", "reconciliation_record"],
      policyRefs: ["pol_finance_refund", "pol_dual_control"],
    };
    const round = JSON.parse(JSON.stringify(semantic)) as SemanticCapability;
    expect(round).toEqual(semantic);
    expect(round.semanticIntent).toBe("Return funds to a customer for a settled charge.");
    expect(round.evidenceRequirements).toEqual(["approval_receipt", "reconciliation_record"]);
    expect(round.policyRefs).toEqual(["pol_finance_refund", "pol_dual_control"]);
  });
});
