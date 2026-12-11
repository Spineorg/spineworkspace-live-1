import { describe, expect, it } from "vitest";

import { DOMAIN_APPS } from "./domain-apps";
import { DOMAIN_IDENTITIES, resolveDomainApp } from "./domain-identity";
import { CANONICAL_DOMAIN_SHELL_IDS } from "./domain-shell-ia";

/** Workbench packs in NirmalPrinceJ/spine-marketplace at 875b0fe (marketplace/internal/workbench.json). */
const MARKETPLACE_PACKS = [
  "wb-founder", "wb-sales", "wb-revops", "wb-account-success", "wb-service", "wb-marketing",
  "wb-finance", "wb-operations", "wb-product", "wb-engineering", "wb-humanresources", "wb-legal",
];

/** Marketing routes of the founder's inventory (config/screens/mkt.yaml, MKT-D01…MKT-D13). */
const FOUNDER_SLUGS = [
  "executive-strategy", "sales", "revenue-operations", "account-success", "customer-support", "marketing", "finance",
  "business-operations", "product-adoption", "engineering", "people-talent", "legal-compliance", "platform-administration",
];

describe("domain identity (ADR-2026-12-02-03 decision 6)", () => {
  it("numbers the 13 domain apps D01–D13 in registry order", () => {
    expect(DOMAIN_APPS.map((app) => DOMAIN_IDENTITIES[app.id].code)).toEqual(
      Array.from({ length: 13 }, (_, i) => `D${String(i + 1).padStart(2, "0")}`)
    );
  });

  it("uses the founder's readable slugs", () => {
    expect(DOMAIN_APPS.map((app) => DOMAIN_IDENTITIES[app.id].slug)).toEqual(FOUNDER_SLUGS);
  });

  it("resolves every reference form to one domain app", () => {
    expect(resolveDomainApp("D04")?.id).toBe("customer-success");
    expect(resolveDomainApp("account-success")?.id).toBe("customer-success");
    expect(resolveDomainApp("technical-account-success")?.id).toBe("customer-success");
    expect(resolveDomainApp("wb-humanresources")?.id).toBe("people");
    expect(resolveDomainApp("business-operations")?.id).toBe("operations");
    expect(resolveDomainApp("nonexistent")).toBeNull();
  });

  it("maps every Marketplace Workbench pack and records the one the Marketplace lacks", () => {
    for (const pack of MARKETPLACE_PACKS) expect(resolveDomainApp(pack), pack).not.toBeNull();
    const withoutPack = DOMAIN_APPS.filter((app) => DOMAIN_IDENTITIES[app.id].marketplacePack === null).map((app) => app.id);
    expect(withoutPack).toEqual(["platform-administration"]);
  });

  it("places every solution entry used by DomainProductManifest under a domain app", () => {
    for (const entry of CANONICAL_DOMAIN_SHELL_IDS) expect(resolveDomainApp(entry), entry).not.toBeNull();
  });
});
