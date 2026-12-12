import { describe, expect, it } from "vitest";
import {
  ENTRY_PROJECTION_LABELS,
  RESERVED_ENTRY_LABELS,
  parseEntryHostname,
} from "./entry-hosts";
import {
  ALL_ESTATE_SURFACES,
  FIXED_SIDEBAR_GRAMMAR,
  WORK_ALIASES,
  WORK_PROJECTIONS,
  estateProjectionIdForLabel,
  estateProjectionLabels,
  estateReservedLabels,
  FOUNDER_COMMON_HOSTS,
  FOUNDER_EXTERNAL_HOSTS,
  FOUNDER_INTERNAL_HOSTS,
  founderPlaneForLabel,
} from "./domain-estate";

describe("domain-estate inventory", () => {
  it("has unique labels across the estate", () => {
    const labels = ALL_ESTATE_SURFACES.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("derives entry projection labels from the estate", () => {
    expect([...ENTRY_PROJECTION_LABELS].sort()).toEqual(
      [...estateProjectionLabels()].sort()
    );
  });

  it("keeps reserved and projection labels disjoint", () => {
    const reserved = new Set(estateReservedLabels());
    for (const label of estateProjectionLabels()) {
      expect(reserved.has(label)).toBe(false);
    }
  });

  it("resolves aliases to canonical projection ids", () => {
    expect(estateProjectionIdForLabel("cs")).toBe("account-success");
    expect(estateProjectionIdForLabel("businessops")).toBe("operations");
    expect(estateProjectionIdForLabel("service")).toBe("service");
    expect(estateProjectionIdForLabel("engineering")).toBe("productengineering");
    expect(estateProjectionIdForLabel("tam")).toBe("technical-account-success");
    expect(estateProjectionIdForLabel("technical-success")).toBe("technical-account-success");
    expect(estateProjectionIdForLabel("contracts")).toBe("legal");
    expect(estateProjectionIdForLabel("compliance")).toBe("legal");
    expect(estateProjectionIdForLabel("counsel")).toBe("legal");
    expect(estateProjectionIdForLabel("executive")).toBe("founderops");
    expect(estateProjectionIdForLabel("people")).toBe("humanresources");
    expect(estateProjectionIdForLabel("marketing-workbench")).toBe("marketing");
  });

  it("includes founder department hosts as work projections", () => {
    const labels = new Set(WORK_PROJECTIONS.map((s) => s.label));
    for (const required of [
      "account-success",
      "technical-account-success",
      "sales",
      "marketing",
      "finance",
      "support",
      "ops",
      "founderops",
      "brandstore",
    ]) {
      expect(labels.has(required)).toBe(true);
    }
  });

  it("locks the common sidebar primaries", () => {
    expect(FIXED_SIDEBAR_GRAMMAR).toEqual([
      "Home",
      "My Work",
      "Communications",
      "Personal",
      "Work",
      "Platform",
      "Administration",
    ]);
  });

  it("parses work hosts as projections and common hosts as canonical", () => {
    expect(parseEntryHostname("sales.spineworkspace.com").kind).toBe("projection");
    expect(parseEntryHostname("brandstore.spineworkspace.com").kind).toBe(
      "projection"
    );
    expect(parseEntryHostname("onboarding.spineworkspace.com").kind).toBe(
      "canonical"
    );
    expect(parseEntryHostname("portfolio.spineworkspace.com").kind).toBe(
      "canonical"
    );
    expect(parseEntryHostname("auth.spineworkspace.com").projectionHint).toBeNull();
  });

  it("normalizes work-alias hosts to canonical projectionHint", () => {
    expect(parseEntryHostname("service.spineworkspace.com")).toMatchObject({
      kind: "projection",
      projectionHint: "service",
    });
    expect(parseEntryHostname("businessops.spineworkspace.com")).toMatchObject({
      kind: "projection",
      projectionHint: "operations",
    });
    expect(parseEntryHostname("cs.spineworkspace.com")).toMatchObject({
      kind: "projection",
      projectionHint: "account-success",
    });
    expect(parseEntryHostname("engineering.spineworkspace.com")).toMatchObject({
      kind: "projection",
      projectionHint: "productengineering",
    });
    expect(parseEntryHostname("suppport.spineworkspace.com")).toMatchObject({
      kind: "projection",
      projectionHint: "support",
    });
    expect(parseEntryHostname("acme--service.spineworkspace.com")).toMatchObject({
      kind: "tenant-projection",
      projectionHint: "service",
      tenantSlugHint: "acme",
    });
  });

  it("binds the founder external, common, and internal hosts", () => {
    for (const label of FOUNDER_EXTERNAL_HOSTS) {
      expect(founderPlaneForLabel(label)).toBe("external");
      expect(estateProjectionIdForLabel(label)).toBeTruthy();
    }
    for (const label of FOUNDER_COMMON_HOSTS) {
      expect(estateProjectionIdForLabel(label)).toBeNull();
    }
    for (const label of FOUNDER_COMMON_HOSTS) {
      if (label === "admin") continue; // listed in both; internal wins (2026-10-06)
      expect(founderPlaneForLabel(label)).toBe("common");
    }
    for (const label of FOUNDER_INTERNAL_HOSTS) {
      expect(founderPlaneForLabel(label)).toBe("internal");
    }
    expect(founderPlaneForLabel("brandstore")).toBe("internal");
    expect(estateProjectionIdForLabel("brandstore")).toBe("brandstore");
    expect(parseEntryHostname("businessops.spineworkspace.com").projectionHint).toBe(
      "operations"
    );
    expect(parseEntryHostname("service.spineworkspace.com").projectionHint).toBe("service");
  });

  it("lists every alias as a work-alias surface", () => {
    expect(WORK_ALIASES.every((a) => a.class === "work-alias")).toBe(true);
  });

  it("includes deploy env labels in reserved entry set", () => {
    expect(RESERVED_ENTRY_LABELS).toContain("staging");
    expect(RESERVED_ENTRY_LABELS).toContain("dev");
  });
});
