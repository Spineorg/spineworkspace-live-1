import { describe, expect, it } from "vitest";

import { DOMAIN_MAP, domainMapEntry, estateReservedLabels, internalOnlyProjectionIds } from "./domain-estate";
import {
  DOMAIN_CLASSES,
  canonicalDomainIds,
  domainClassOf,
  domainLabelFromHost,
  resolveRequestedDomain,
} from "./domain-resolution";

const WORK = DOMAIN_MAP.filter((e) => e.class === "work");
const COMMON = DOMAIN_MAP.filter((e) => e.class === "common");
const INTERNAL = DOMAIN_MAP.filter((e) => e.class === "internal");

describe("canonical domain map (2026-10-06)", () => {
  it("has exactly the founder's hosts per class", () => {
    expect(DOMAIN_CLASSES.work).toEqual([
      "account-success", "technical-account-success", "businessops", "finance", "sales", "marketing", "content",
      "service", "productengineering", "personal", "humanresources", "legal", "support", "founderops", "ops",
    ]);
    expect(DOMAIN_CLASSES.common).toEqual(["auth", "onboarding", "activation", "connector", "platform", "mcp", "marketplace"]);
    expect(DOMAIN_CLASSES.internal).toEqual(["docs", "brandstore", "orgmemory", "portfolio", "changelog", "blog", "admin"]);
    expect(new Set(DOMAIN_MAP.map((e) => e.host)).size).toBe(DOMAIN_MAP.length);
  });

  it("maps subdomains to projection + department ids", () => {
    expect(domainMapEntry("businessops")).toMatchObject({ projectionId: "operations", departmentId: "operations" });
    expect(domainMapEntry("service")).toMatchObject({ projectionId: "service", departmentId: "service" });
    expect(domainMapEntry("productengineering")).toMatchObject({ projectionId: "productengineering" });
    expect(domainMapEntry("humanresources")).toMatchObject({ projectionId: "humanresources" });
    expect(domainMapEntry("founderops")).toMatchObject({ projectionId: "founderops", departmentId: "founder" });
    expect(domainMapEntry("activation")).toMatchObject({ class: "common", aliasOf: "onboarding" });
    expect(domainMapEntry("admin")).toMatchObject({ class: "internal", audience: "internal-company", onCommonShell: true });
    expect(internalOnlyProjectionIds()).toEqual(["brandstore", "orgmemory"]);
  });

  it("every common and internal host is a reserved entry label except projection-backed brandstore", () => {
    const reserved = new Set(estateReservedLabels());
    for (const entry of [...COMMON, ...INTERNAL]) {
      if (entry.host === "brandstore") continue;
      expect(reserved.has(entry.host), entry.host).toBe(true);
    }
  });
});

describe("domain resolution = projection request, for every host", () => {
  it.each(WORK.map((e) => [e.host, e.projectionId]))("work host %s → projection %s", (host, projectionId) => {
    for (const h of [`${host}.spineworkspace.com`, `${host}.test.spineworkspace.com:443`, `acme--${host}.spineworkspace.com`]) {
      expect(resolveRequestedDomain({ host: h }), h).toMatchObject({
        domain: projectionId,
        source: "host",
        domainClass: "work",
        known: true,
        internalOnly: false,
      });
    }
    expect(resolveRequestedDomain({ param: host })).toMatchObject({ domain: projectionId, source: "param" });
    expect(resolveRequestedDomain({ header: host.toUpperCase() })).toMatchObject({ domain: projectionId, source: "header" });
  });

  it.each(COMMON.map((e) => [e.host]))("common host %s requests no Work domain", (host) => {
    expect(resolveRequestedDomain({ host: `${host}.spineworkspace.com` })).toMatchObject({
      domain: null,
      domainClass: "common",
      known: true,
      internalOnly: false,
    });
    // Asking for a common surface *as a projection* is a request for a non-projection → denied downstream.
    expect(resolveRequestedDomain({ param: host })).toMatchObject({ domain: host, domainClass: "common" });
  });

  it.each(INTERNAL.map((e) => [e.host, e.projectionId ?? e.host]))(
    "internal host %s is internal-company only (requests %s)",
    (host, domain) => {
      for (const input of [{ host: `${host}.spineworkspace.com` }, { param: host }, { header: host }]) {
        expect(resolveRequestedDomain(input)).toMatchObject({ domain, domainClass: "internal", internalOnly: true });
      }
    }
  );

  it("aliases canonicalize (cs, engineering, product-engineering, hr, bizops)", () => {
    expect(resolveRequestedDomain({ host: "cs.spineworkspace.com" }).domain).toBe("account-success");
    expect(resolveRequestedDomain({ param: "engineering" }).domain).toBe("productengineering");
    expect(resolveRequestedDomain({ param: "product-engineering" }).domain).toBe("productengineering");
    expect(resolveRequestedDomain({ header: "hr" }).domain).toBe("humanresources");
    expect(resolveRequestedDomain({ header: "bizops" }).domain).toBe("operations");
    expect(resolveRequestedDomain({ param: "product_engineering" }).domain).toBe("productengineering");
  });

  it("infrastructure / corporate hosts and foreign hosts request nothing", () => {
    for (const host of [
      "app.spineworkspace.com",
      "api.spineworkspace.com",
      "console.spineworkspace.com",
      "gateway.test.spineworkspace.com",
      "www.spineworkspace.com",
      "status.spineworkspace.com",
      "staging.spineworkspace.com",
      "spineworkspace.com",
      "localhost:3000",
      "sales.evil.example.com",
    ]) {
      expect(resolveRequestedDomain({ host }).domain, host).toBeNull();
    }
  });

  it("an unknown spineworkspace host is a request for an unknown domain (denied, existence not revealed)", () => {
    expect(resolveRequestedDomain({ host: "nonexistent.spineworkspace.com" })).toMatchObject({
      domain: "nonexistent",
      known: false,
      source: "host",
    });
    expect(resolveRequestedDomain({ param: "nonexistent-domain" })).toMatchObject({ domain: "nonexistent-domain", known: false });
    expect(resolveRequestedDomain({ header: "../../etc" }).known).toBe(false);
    expect(resolveRequestedDomain({ header: "../../etc" }).domain).not.toBeNull();
  });

  it("explicit param beats header beats host", () => {
    expect(resolveRequestedDomain({ param: "finance", header: "sales", host: "legal.spineworkspace.com" })).toMatchObject({
      domain: "finance",
      source: "param",
    });
    expect(resolveRequestedDomain({ header: "sales", host: "legal.spineworkspace.com" })).toMatchObject({
      domain: "sales",
      source: "header",
    });
  });

  it("domainClassOf covers map, estate projections and unknowns", () => {
    expect(domainClassOf("founder")).toBe("work");
    expect(domainClassOf("revops")).toBe("work");
    expect(domainClassOf("hr")).toBe("work");
    expect(domainClassOf("brandstore")).toBe("internal");
    expect(domainClassOf("activation")).toBe("common");
    expect(domainClassOf("admin")).toBe("internal");
    expect(domainClassOf("nope")).toBeNull();
  });

  it("domainLabelFromHost only accepts spineworkspace hosts", () => {
    expect(domainLabelFromHost("Legal.SpineWorkspace.com.")).toBe("legal");
    expect(domainLabelFromHost("legal.spineworkspace.com.evil.io")).toBeNull();
    expect(domainLabelFromHost("acme--sales.spineworkspace.com")).toBe("sales");
  });

  it("canonicalDomainIds de-duplicates aliases of One Access grants", () => {
    expect(canonicalDomainIds(["account-success", "cs", "businessops", "operations", "bizops", "hr"])).toEqual([
      "account-success",
      "operations",
      "humanresources",
    ]);
  });
});
