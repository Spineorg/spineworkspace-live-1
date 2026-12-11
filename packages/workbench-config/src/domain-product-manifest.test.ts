import { describe, expect, it } from "vitest";
import {
  ACCOUNT_SUCCESS_PRODUCT_MANIFEST,
  DOMAIN_COMPLETION_GATES,
  DOMAIN_PRODUCT_MANIFESTS,
  evaluateDomainCompletion,
} from "./domain-product-manifest";
import { CANONICAL_DOMAIN_SHELL_IDS } from "./domain-shell-ia";

describe("domain product completion contract", () => {
  it("separates Account Success domain records from canonical projections", () => {
    const ownership = Object.fromEntries(
      ACCOUNT_SUCCESS_PRODUCT_MANIFEST.entities.map((entity) => [entity.id, entity.ownership])
    );
    expect(ownership.account).toBe("spine-reference");
    expect(ownership.renewal).toBe("projection");
    expect(ownership["success-plan"]).toBe("domain");
    expect(
      ACCOUNT_SUCCESS_PRODUCT_MANIFEST.workflows.some((workflow) => workflow.consequential)
    ).toBe(true);
  });

  it("does not classify a scaffold as complete", () => {
    const result = evaluateDomainCompletion({
      productId: "spine-workbench-sales",
      gates: [
        {
          gate: "branded-entry-and-onboarding",
          status: "passed",
          evidence: ["route-browser-check"],
        },
      ],
    });
    expect(result.complete).toBe(false);
    expect(result.missing).toHaveLength(DOMAIN_COMPLETION_GATES.length - 1);
  });

  it("requires passed evidence for every completion gate", () => {
    expect(
      evaluateDomainCompletion({
        productId: "test-domain",
        gates: DOMAIN_COMPLETION_GATES.map((gate) => ({
          gate,
          status: "passed" as const,
          evidence: [`${gate}-contract-test`],
        })),
      })
    ).toEqual({ complete: true, missing: [], unpassed: [] });
  });

  it("covers every canonical domain without carrying authority state", () => {
    expect(Object.keys(DOMAIN_PRODUCT_MANIFESTS).sort()).toEqual(
      [...CANONICAL_DOMAIN_SHELL_IDS].sort()
    );
    for (const manifest of Object.values(DOMAIN_PRODUCT_MANIFESTS)) {
      const serialized = JSON.stringify(manifest);
      expect(serialized).not.toContain("activated");
      expect(serialized).not.toContain("entitled");
      expect(serialized).not.toContain("granted");
      expect(manifest.manifestVersion).toMatch(/^\d+\.\d+\.\d+-development$/);
    }
  });
});
