import { describe, expect, it } from "vitest";
import {
  CANONICAL_SOLUTION_ENTRIES,
  defaultViewForProjection,
  getAllSolutionEntries,
  isApprovedSolutionSlug,
  resolveOperationalProjection,
  resolveRendererNamespace,
  resolveSolutionEntry,
} from "./solution-entry-contract";

describe("Solution Entry Contract (Detail A)", () => {
  it("defines exactly 17 canonical entries with all 6 required fields", () => {
    expect(CANONICAL_SOLUTION_ENTRIES).toHaveLength(17);
    for (const entry of CANONICAL_SOLUTION_ENTRIES) {
      expect(entry.publicSolutionSlug).toBeTruthy();
      expect(entry.approvedHostnameAliases.length).toBeGreaterThan(0);
      expect(entry.internalBusinessDomain).toBeTruthy();
      expect(entry.operationalProjection).toBeTruthy();
      expect(entry.rendererNamespace).toBeTruthy();
      expect(entry.defaultView).toBeTruthy();
      expect(entry.title).toBeTruthy();
      expect(entry.description).toBeTruthy();
    }
  });

  describe("Preserves distinct operational identities without conflation", () => {
    it("distinguishes ops vs operations vs founderops", () => {
      // ops: IT admin / infrastructure
      const ops = resolveSolutionEntry("ops");
      expect(ops).not.toBeNull();
      expect(ops?.operationalProjection).toBe("ops");
      expect(ops?.rendererNamespace).toBe("ops");
      expect(ops?.defaultView).toBe("dashboard");

      const itAdmin = resolveSolutionEntry("it-admin");
      expect(itAdmin).toBe(ops);

      // operations: business operations / strategic hub (bizops)
      const operations = resolveSolutionEntry("operations");
      expect(operations).not.toBeNull();
      expect(operations?.operationalProjection).toBe("operations");
      expect(operations?.rendererNamespace).toBe("bizops");

      const businessops = resolveSolutionEntry("businessops");
      expect(businessops).toBe(operations);
      const bizops = resolveSolutionEntry("bizops");
      expect(bizops).toBe(operations);

      // founderops: executive workbench
      const founderops = resolveSolutionEntry("founderops");
      expect(founderops).not.toBeNull();
      expect(founderops?.operationalProjection).toBe("founderops");
      expect(founderops?.rendererNamespace).toBe("founderops");

      const founder = resolveSolutionEntry("founder");
      expect(founder).toBe(founderops);

      // Assert they are 3 completely distinct entries
      expect(ops).not.toBe(operations);
      expect(operations).not.toBe(founderops);
      expect(ops).not.toBe(founderops);
    });

    it("handles product reusing product-engineering renderer while preserving product projection", () => {
      const product = resolveSolutionEntry("product");
      expect(product).not.toBeNull();
      expect(product?.operationalProjection).toBe("product");
      expect(product?.rendererNamespace).toBe("product-engineering");

      const productEng = resolveSolutionEntry("productengineering");
      expect(productEng).not.toBeNull();
      expect(productEng?.operationalProjection).toBe("productengineering");
      expect(productEng?.rendererNamespace).toBe("product-engineering");

      expect(resolveOperationalProjection("product")).toBe("product");
      expect(resolveOperationalProjection("productengineering")).toBe("productengineering");
      expect(resolveRendererNamespace("product")).toBe("product-engineering");
      expect(resolveRendererNamespace("productengineering")).toBe("product-engineering");
    });

    it("preserves service and support as distinct operational projections", () => {
      const service = resolveSolutionEntry("service");
      const support = resolveSolutionEntry("support");

      expect(service).not.toBeNull();
      expect(support).not.toBeNull();

      expect(service?.operationalProjection).toBe("service");
      expect(service?.rendererNamespace).toBe("service");

      expect(support?.operationalProjection).toBe("support");
      expect(support?.rendererNamespace).toBe("support");

      expect(resolveOperationalProjection("service")).toBe("service");
      expect(resolveOperationalProjection("support")).toBe("support");
      expect(resolveOperationalProjection("helpdesk")).toBe("support");
      expect(resolveOperationalProjection("ps")).toBe("service");
    });

    it("resolves all canonical alias families", () => {
      // cs -> account-success
      expect(resolveOperationalProjection("cs")).toBe("account-success");
      expect(resolveOperationalProjection("customer-success")).toBe("account-success");
      expect(resolveOperationalProjection("accounts")).toBe("account-success");

      // tam / technical-success -> technical-account-success
      expect(resolveOperationalProjection("tam")).toBe("technical-account-success");
      expect(resolveOperationalProjection("technical-success")).toBe("technical-account-success");
      expect(resolveOperationalProjection("tas")).toBe("technical-account-success");

      // hr -> humanresources
      expect(resolveOperationalProjection("hr")).toBe("humanresources");
      expect(resolveOperationalProjection("people")).toBe("humanresources");
      expect(resolveOperationalProjection("talent")).toBe("humanresources");

      // contracts / compliance / counsel -> legal
      expect(resolveOperationalProjection("contracts")).toBe("legal");
      expect(resolveOperationalProjection("compliance")).toBe("legal");
      expect(resolveOperationalProjection("counsel")).toBe("legal");
      expect(resolveOperationalProjection("legal")).toBe("legal");
    });
  });

  describe("Helper function mechanics", () => {
    it("handles casing, whitespace, and underscores cleanly", () => {
      expect(resolveOperationalProjection("  ACCOUNT_SUCCESS  ")).toBe("account-success");
      expect(resolveOperationalProjection("Technical_Account_Success")).toBe("technical-account-success");
      expect(resolveOperationalProjection("FOUNDER_OPS")).toBe("founderops");
      expect(resolveOperationalProjection("IT_ADMIN")).toBe("ops");
    });

    it("returns null for unknown or empty candidates", () => {
      expect(resolveSolutionEntry("")).toBeNull();
      expect(resolveSolutionEntry(null)).toBeNull();
      expect(resolveSolutionEntry(undefined)).toBeNull();
      expect(resolveSolutionEntry("completely-unknown-domain")).toBeNull();

      expect(resolveOperationalProjection("")).toBeNull();
      expect(resolveOperationalProjection(null)).toBeNull();
      expect(resolveOperationalProjection("unknown")).toBeNull();

      expect(resolveRendererNamespace("unknown")).toBeNull();
    });

    it("resolves defaultViewForProjection correctly", () => {
      expect(defaultViewForProjection("personal")).toBe("notes");
      expect(defaultViewForProjection("account-success")).toBe("dashboard");
      expect(defaultViewForProjection("ops")).toBe("dashboard");
      expect(defaultViewForProjection("operations")).toBe("dashboard");
      expect(defaultViewForProjection("unknown")).toBe("dashboard");
    });

    it("isApprovedSolutionSlug checks validity", () => {
      expect(isApprovedSolutionSlug("account-success")).toBe(true);
      expect(isApprovedSolutionSlug("cs")).toBe(true);
      expect(isApprovedSolutionSlug("ops")).toBe(true);
      expect(isApprovedSolutionSlug("it-admin")).toBe(true);
      expect(isApprovedSolutionSlug("non-existent-solution")).toBe(false);
    });

    it("getAllSolutionEntries returns all entries", () => {
      expect(getAllSolutionEntries()).toHaveLength(17);
    });
  });
});
