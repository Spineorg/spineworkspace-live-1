import { readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DOMAIN_APPS,
  SHARED_FRAMEWORK_DOMAIN_PACKAGES,
  SHARED_FRAMEWORK_ENTRIES,
  SHARED_FRAMEWORK_PROJECTIONS,
  domainAppForEntry,
  domainAppForProjection,
  domainAppGaps,
  domainAppsInSuite,
  suiteForDomainApp,
} from "./domain-apps";
import { PROJECTION_REGISTRY } from "./projection-registry/registry";
import { ONTOLOGY_DOMAIN_KEYS, SOLUTION_COMPOSITIONS } from "./solution-compositions";
import { CANONICAL_SOLUTION_ENTRIES, resolveSolutionEntry } from "./solution-entry-contract";

function expectPartition(placed: readonly string[], universe: readonly string[]) {
  expect(new Set(placed).size).toBe(placed.length);
  expect([...placed].sort()).toEqual([...universe].sort());
}

describe("thirteen domain apps (ADR-2026-11-17-01)", () => {
  it("defines one app per ontology domain, in ontology order", () => {
    expect(DOMAIN_APPS).toHaveLength(13);
    expect(new Set(DOMAIN_APPS.map((app) => app.id)).size).toBe(13);
    expect(DOMAIN_APPS.map((app) => app.ontologyDomain)).toEqual([...ONTOLOGY_DOMAIN_KEYS]);
  });

  it("places every Solution Entry Contract entry in exactly one app or the shared framework", () => {
    expectPartition(
      [...DOMAIN_APPS.flatMap((app) => app.entries), ...SHARED_FRAMEWORK_ENTRIES],
      CANONICAL_SOLUTION_ENTRIES.map((entry) => entry.publicSolutionSlug)
    );
  });

  it("places every registered projection in exactly one app or the shared framework", () => {
    expectPartition(
      [...DOMAIN_APPS.flatMap((app) => app.projections), ...SHARED_FRAMEWORK_PROJECTIONS],
      Object.keys(PROJECTION_REGISTRY)
    );
  });

  it("places every packages/workbenches domain package in exactly one app or the shared framework", () => {
    const root = new URL("../../workbenches/src/", import.meta.url);
    const packages = readdirSync(root).filter((name) =>
      statSync(new URL(name, root)).isDirectory()
    );
    expectPartition(
      [...DOMAIN_APPS.flatMap((app) => app.domainPackages), ...SHARED_FRAMEWORK_DOMAIN_PACKAGES],
      packages
    );
  });

  it("starts each app's routing from one of its own entries through the existing contract", () => {
    for (const app of DOMAIN_APPS) {
      if (app.primaryEntry === null) {
        expect(app.entries).toEqual([]);
        continue;
      }
      expect(app.entries).toContain(app.primaryEntry);
      expect(resolveSolutionEntry(app.primaryEntry)?.publicSolutionSlug).toBe(app.primaryEntry);
    }
  });

  it("resolves entries and projections back to their owning app", () => {
    expect(domainAppForEntry("technical-account-success")?.id).toBe("customer-success");
    expect(domainAppForEntry("personal")).toBeNull();
    expect(domainAppForProjection("businessops")?.id).toBe("operations");
    expect(domainAppForProjection("business-intelligence")).toBeNull();
  });

  it("derives the seven suites from the apps' ontology domains", () => {
    for (const suite of SOLUTION_COMPOSITIONS) {
      const apps = domainAppsInSuite(suite);
      expect(apps.length).toBeGreaterThan(0);
      for (const app of apps) expect(suiteForDomainApp(app)?.id).toBe(suite.id);
      // A suite's entries are exactly its apps' entries.
      expect([...suite.entries].sort()).toEqual(apps.flatMap((app) => app.entries).sort());
    }
    const unbundled = DOMAIN_APPS.filter((app) => suiteForDomainApp(app) === null).map(
      (app) => app.id
    );
    expect(unbundled).toEqual(["legal", "platform-administration"]);
  });

  it("delivers every app through the unified runtime until a separate decision", () => {
    expect(DOMAIN_APPS.every((app) => app.delivery === "unified-runtime")).toBe(true);
  });

  it("records the apps that still lack an entry or a domain package", () => {
    // Frozen baseline: the debt may only shrink. `people`, `legal` and
    // `platform-administration` now own their `packages/workbenches` packages, so the only
    // remaining gap is the Platform & Administration entry — it has no solution entry because
    // admin is an internal surface, not a customer entry point.
    expect(domainAppGaps()).toEqual([{ id: "platform-administration", missing: ["entry"] }]);
  });

  it("declares capability-first remix blueprints for all 13 domain apps", () => {
    expect(DOMAIN_APPS.every((app) => app.remixBlueprint.registeredCapabilities.length >= 8)).toBe(true);
    expect(DOMAIN_APPS.every((app) => app.remixBlueprint.platformCapabilities.includes("integration.list"))).toBe(true);
    const cs = DOMAIN_APPS.find((app) => app.id === "customer-success");
    expect(cs?.remixBlueprint.workbenchRepository).toBe("NirmalPrinceJ/account-success");
    expect(cs?.remixBlueprint.repositoryStatus).toBe("active");
    expect(cs?.remixBlueprint.template).toBe("account-success-tam");
  });
});

describe("subdomain-only hosts for domain apps", () => {
  /**
   * Founder direction (2026-12-03): Account Success and Business Intelligence are reached on their own
   * subdomains, never on a core domain. Every domain app must therefore declare a subdomain of
   * spineworkspace.com, and none may claim the host that serves the Platform console.
   */
  const hosts = DOMAIN_APPS.map((app) => ({ id: app.id, host: app.remixBlueprint.targetHost }));

  it("gives every app a subdomain of spineworkspace.com, never the apex", () => {
    for (const { id, host } of hosts) {
      expect(host, `${id} has no host`).toBeTruthy();
      expect(host.endsWith(".spineworkspace.com"), `${id}: ${host}`).toBe(true);
      expect(host.split(".").length, `${id}: ${host} must be a subdomain`).toBeGreaterThanOrEqual(3);
    }
  });

  it("never places two apps on one host", () => {
    const seen = new Set<string>();
    for (const { id, host } of hosts) {
      expect(seen.has(host), `${id} duplicates ${host}`).toBe(false);
      seen.add(host);
    }
  });

  it("never claims the Platform console host, which ADR-2026-11-26-02 §4 freezes to the Lovable console", () => {
    expect(hosts.map((h) => h.host)).not.toContain("platform.spineworkspace.com");
  });
});
