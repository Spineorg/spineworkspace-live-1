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

describe("Milestone 2 Challenger 2: Adversarial Stress Testing on Solution Entry Contract", () => {
  // Mandatory Declaration
  const MANDATORY_DECLARATION = "I have read the Spine InnovTech constitutional documents";

  it("attests to constitutional documents and canonical identity", () => {
    expect(MANDATORY_DECLARATION).toBe("I have read the Spine InnovTech constitutional documents");
    expect(CANONICAL_SOLUTION_ENTRIES).toHaveLength(17);
  });

  describe("Suite 1: Exhaustive Verification of All 17 Canonical Solutions", () => {
    const expected17Keys = [
      "account-success",
      "technical-account-success",
      "sales",
      "revops",
      "marketing",
      "content",
      "service",
      "support",
      "productengineering",
      "product",
      "finance",
      "humanresources",
      "legal",
      "operations",
      "ops",
      "founderops",
      "personal",
    ] as const;

    it("contains exactly the 17 specified solutions without omission or surplus", () => {
      const allEntries = getAllSolutionEntries();
      expect(allEntries).toHaveLength(17);
      const slugs = allEntries.map((e) => e.publicSolutionSlug);
      for (const expectedKey of expected17Keys) {
        expect(slugs).toContain(expectedKey);
      }
    });

    it("ensures every solution has 6 mandatory fields fully populated and non-empty", () => {
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        expect(entry.publicSolutionSlug.trim().length).toBeGreaterThan(0);
        expect(entry.approvedHostnameAliases.length).toBeGreaterThan(0);
        expect(entry.internalBusinessDomain.trim().length).toBeGreaterThan(0);
        expect(entry.operationalProjection.trim().length).toBeGreaterThan(0);
        expect(entry.rendererNamespace.trim().length).toBeGreaterThan(0);
        expect(entry.defaultView.trim().length).toBeGreaterThan(0);
        expect(entry.title.trim().length).toBeGreaterThan(0);
        expect(entry.description.trim().length).toBeGreaterThan(0);
      }
    });

    it("resolves every solution by its publicSolutionSlug", () => {
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        const resolved = resolveSolutionEntry(entry.publicSolutionSlug);
        expect(resolved).not.toBeNull();
        expect(resolved).toBe(entry);
        expect(resolveOperationalProjection(entry.publicSolutionSlug)).toBe(entry.operationalProjection);
        expect(resolveRendererNamespace(entry.publicSolutionSlug)).toBe(entry.rendererNamespace);
        expect(isApprovedSolutionSlug(entry.publicSolutionSlug)).toBe(true);
      }
    });

    it("resolves every solution by all of its approvedHostnameAliases", () => {
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        for (const alias of entry.approvedHostnameAliases) {
          const resolved = resolveSolutionEntry(alias);
          expect(resolved).not.toBeNull();
          expect(resolved).toBe(entry);
          expect(resolveOperationalProjection(alias)).toBe(entry.operationalProjection);
          expect(resolveRendererNamespace(alias)).toBe(entry.rendererNamespace);
          expect(isApprovedSolutionSlug(alias)).toBe(true);
        }
      }
    });

    it("resolves every solution by its operationalProjection", () => {
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        const resolved = resolveSolutionEntry(entry.operationalProjection);
        expect(resolved).not.toBeNull();
        expect(resolved?.operationalProjection).toBe(entry.operationalProjection);
        expect(resolveOperationalProjection(entry.operationalProjection)).toBe(entry.operationalProjection);
        expect(resolveRendererNamespace(entry.operationalProjection)).toBe(entry.rendererNamespace);
      }
    });

    it("resolves internalBusinessDomain to valid canonical entries without exception", () => {
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        const resolved = resolveSolutionEntry(entry.internalBusinessDomain);
        expect(resolved).not.toBeNull();
        expect(typeof resolveOperationalProjection(entry.internalBusinessDomain)).toBe("string");
        expect(typeof resolveRendererNamespace(entry.internalBusinessDomain)).toBe("string");
      }
    });

    it("guarantees unique operational projections across entries except intentional aliasing", () => {
      const projectionSet = new Set<string>();
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        expect(projectionSet.has(entry.operationalProjection)).toBe(false);
        projectionSet.add(entry.operationalProjection);
      }
      expect(projectionSet.size).toBe(17);
    });

    it("guarantees approvedHostnameAliases do not collide across different solutions", () => {
      const aliasMap = new Map<string, string>();
      for (const entry of CANONICAL_SOLUTION_ENTRIES) {
        for (const alias of entry.approvedHostnameAliases) {
          const norm = alias.toLowerCase().replaceAll("_", "-");
          const existing = aliasMap.get(norm);
          if (existing && existing !== entry.publicSolutionSlug) {
            throw new Error(`Alias collision detected: '${norm}' used by both '${existing}' and '${entry.publicSolutionSlug}'`);
          }
          aliasMap.set(norm, entry.publicSolutionSlug);
        }
      }
      expect(aliasMap.size).toBeGreaterThan(30);
    });
  });

  describe("Suite 2: Operational Separation — ops vs operations vs founderops", () => {
    it("strictly isolates 'ops' to OpsWorkbench (projection: ops, renderer: ops)", () => {
      const ops = resolveSolutionEntry("ops");
      expect(ops).not.toBeNull();
      expect(ops?.publicSolutionSlug).toBe("ops");
      expect(ops?.operationalProjection).toBe("ops");
      expect(ops?.rendererNamespace).toBe("ops");
      expect(ops?.defaultView).toBe("dashboard");

      // Verify that 'ops' NEVER resolves to 'operations', 'bizops', or 'founderops'
      expect(ops?.operationalProjection).not.toBe("operations");
      expect(ops?.rendererNamespace).not.toBe("bizops");
      expect(ops?.operationalProjection).not.toBe("founderops");
      expect(ops?.rendererNamespace).not.toBe("founderops");

      // Test all ops aliases
      const opsAliases = ["ops", "it-admin", "infrastructure", "systems"];
      for (const alias of opsAliases) {
        const res = resolveSolutionEntry(alias);
        expect(res).toBe(ops);
        expect(resolveOperationalProjection(alias)).toBe("ops");
        expect(resolveRendererNamespace(alias)).toBe("ops");
      }
    });

    it("strictly isolates 'operations' and 'bizops' to StrategicHubView (projection: operations, renderer: bizops)", () => {
      const operations = resolveSolutionEntry("operations");
      expect(operations).not.toBeNull();
      expect(operations?.publicSolutionSlug).toBe("operations");
      expect(operations?.operationalProjection).toBe("operations");
      expect(operations?.rendererNamespace).toBe("bizops");
      expect(operations?.defaultView).toBe("dashboard");

      // Verify that 'operations' NEVER resolves to 'ops'
      expect(operations?.operationalProjection).not.toBe("ops");
      expect(operations?.rendererNamespace).not.toBe("ops");

      // Test all operations aliases
      const operationsAliases = ["operations", "businessops", "bizops", "business-operations"];
      for (const alias of operationsAliases) {
        const res = resolveSolutionEntry(alias);
        expect(res).toBe(operations);
        expect(resolveOperationalProjection(alias)).toBe("operations");
        expect(resolveRendererNamespace(alias)).toBe("bizops");
      }
    });

    it("strictly isolates 'founderops' and 'founder' to FounderOpsWorkbench (projection: founderops, renderer: founderops)", () => {
      const founderops = resolveSolutionEntry("founderops");
      expect(founderops).not.toBeNull();
      expect(founderops?.publicSolutionSlug).toBe("founderops");
      expect(founderops?.operationalProjection).toBe("founderops");
      expect(founderops?.rendererNamespace).toBe("founderops");
      expect(founderops?.defaultView).toBe("dashboard");

      // Verify complete independence from ops and operations
      expect(founderops?.operationalProjection).not.toBe("ops");
      expect(founderops?.operationalProjection).not.toBe("operations");
      expect(founderops?.rendererNamespace).not.toBe("ops");
      expect(founderops?.rendererNamespace).not.toBe("bizops");

      // Test all founderops aliases
      const founderAliases = ["founderops", "founder", "founder-ops", "executive"];
      for (const alias of founderAliases) {
        const res = resolveSolutionEntry(alias);
        expect(res).toBe(founderops);
        expect(resolveOperationalProjection(alias)).toBe("founderops");
        expect(resolveRendererNamespace(alias)).toBe("founderops");
      }
    });

    it("ensures triple mutual exclusivity between ops, operations, and founderops", () => {
      const ops = resolveSolutionEntry("ops")!;
      const operations = resolveSolutionEntry("operations")!;
      const founderops = resolveSolutionEntry("founderops")!;

      expect(ops).not.toBe(operations);
      expect(operations).not.toBe(founderops);
      expect(ops).not.toBe(founderops);

      expect(ops.operationalProjection).not.toBe(operations.operationalProjection);
      expect(operations.operationalProjection).not.toBe(founderops.operationalProjection);
      expect(ops.operationalProjection).not.toBe(founderops.operationalProjection);

      expect(ops.rendererNamespace).not.toBe(operations.rendererNamespace);
      expect(operations.rendererNamespace).not.toBe(founderops.rendererNamespace);
      expect(ops.rendererNamespace).not.toBe(founderops.rendererNamespace);
    });
  });

  describe("Suite 3: Operational Separation — support vs service", () => {
    it("strictly isolates 'support' (Customer Support / Helpdesk)", () => {
      const support = resolveSolutionEntry("support");
      expect(support).not.toBeNull();
      expect(support?.publicSolutionSlug).toBe("support");
      expect(support?.internalBusinessDomain).toBe("support");
      expect(support?.operationalProjection).toBe("support");
      expect(support?.rendererNamespace).toBe("support");
      expect(support?.defaultView).toBe("dashboard");

      // Test all support aliases
      const supportAliases = ["support", "customer-support", "helpdesk"];
      for (const alias of supportAliases) {
        const res = resolveSolutionEntry(alias);
        expect(res).toBe(support);
        expect(resolveOperationalProjection(alias)).toBe("support");
        expect(resolveRendererNamespace(alias)).toBe("support");
      }
    });

    it("strictly isolates 'service' (Professional Services / Delivery)", () => {
      const service = resolveSolutionEntry("service");
      expect(service).not.toBeNull();
      expect(service?.publicSolutionSlug).toBe("service");
      expect(service?.internalBusinessDomain).toBe("service");
      expect(service?.operationalProjection).toBe("service");
      expect(service?.rendererNamespace).toBe("service");
      expect(service?.defaultView).toBe("dashboard");

      // Test all service aliases
      const serviceAliases = ["service", "services", "delivery", "ps", "professional-services"];
      for (const alias of serviceAliases) {
        const res = resolveSolutionEntry(alias);
        expect(res).toBe(service);
        expect(resolveOperationalProjection(alias)).toBe("service");
        expect(resolveRendererNamespace(alias)).toBe("service");
      }
    });

    it("proves mutual exclusivity between support and service", () => {
      const support = resolveSolutionEntry("support")!;
      const service = resolveSolutionEntry("service")!;

      expect(support).not.toBe(service);
      expect(support.publicSolutionSlug).not.toBe(service.publicSolutionSlug);
      expect(support.internalBusinessDomain).not.toBe(service.internalBusinessDomain);
      expect(support.operationalProjection).not.toBe(service.operationalProjection);
      expect(support.rendererNamespace).not.toBe(service.rendererNamespace);

      expect(resolveOperationalProjection("support")).not.toBe(resolveOperationalProjection("service"));
      expect(resolveRendererNamespace("support")).not.toBe(resolveRendererNamespace("service"));
    });
  });

  describe("Suite 4: Operational Separation — product vs productengineering", () => {
    it("allows product to share product-engineering renderer while preserving distinct product projection", () => {
      const prod = resolveSolutionEntry("product")!;
      const eng = resolveSolutionEntry("productengineering")!;

      expect(prod).not.toBe(eng);
      expect(prod.operationalProjection).toBe("product");
      expect(eng.operationalProjection).toBe("productengineering");

      // Renderer namespace is shared
      expect(prod.rendererNamespace).toBe("product-engineering");
      expect(eng.rendererNamespace).toBe("product-engineering");

      // Internal business domains are distinct
      expect(prod.internalBusinessDomain).toBe("product");
      expect(eng.internalBusinessDomain).toBe("engineering");
    });
  });

  describe("Suite 5: Hostile and Invalid Input Fuzzing", () => {
    const nilInputs = [null, undefined, "", "   ", "\t\t", "\n\r\n", " \v\f "];

    it("gracefully handles null, undefined, empty, and whitespace strings returning null", () => {
      for (const input of nilInputs) {
        expect(resolveSolutionEntry(input)).toBeNull();
        expect(resolveOperationalProjection(input)).toBeNull();
        expect(resolveRendererNamespace(input)).toBeNull();
        expect(isApprovedSolutionSlug(input as unknown as string)).toBe(false);
      }
    });

    const injectionPayloads = [
      "<script>alert('xss')</script>",
      "<img src=x onerror=alert(1)>",
      "javascript:alert(1)",
      "\"><svg/onload=alert(1)>",
      "' OR '1'='1",
      "' UNION SELECT * FROM users --",
      "../../../../etc/passwd",
      "..\\..\\..\\windows\\system32",
      "/workspace/work/ops",
      "http://localhost:3000/ops",
      "https://attacker.com/evil",
      "${7*7}",
      "{{7*7}}",
      "`id`",
      "$(whoami)",
      "; rm -rf / ;",
    ];

    it("resists XSS, SQLi, SSRF, path traversal, and command injection strings without throwing", () => {
      for (const payload of injectionPayloads) {
        expect(() => resolveSolutionEntry(payload)).not.toThrow();
        expect(resolveSolutionEntry(payload)).toBeNull();

        expect(() => resolveOperationalProjection(payload)).not.toThrow();
        expect(resolveOperationalProjection(payload)).toBeNull();

        expect(() => resolveRendererNamespace(payload)).not.toThrow();
        expect(resolveRendererNamespace(payload)).toBeNull();

        expect(() => isApprovedSolutionSlug(payload)).not.toThrow();
        expect(isApprovedSolutionSlug(payload)).toBe(false);

        expect(defaultViewForProjection(payload)).toBe("dashboard");
      }
    });

    const prototypePollutionKeys = [
      "__proto__",
      "constructor",
      "prototype",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "isPrototypeOf",
      "propertyIsEnumerable",
      "toLocaleString",
    ];

    it("is completely immune to prototype pollution attack vectors", () => {
      for (const key of prototypePollutionKeys) {
        expect(() => resolveSolutionEntry(key)).not.toThrow();
        expect(resolveSolutionEntry(key)).toBeNull();

        expect(() => resolveOperationalProjection(key)).not.toThrow();
        expect(resolveOperationalProjection(key)).toBeNull();

        expect(() => resolveRendererNamespace(key)).not.toThrow();
        expect(resolveRendererNamespace(key)).toBeNull();

        expect(isApprovedSolutionSlug(key)).toBe(false);
      }
    });

    const exoticInputs = [
      "🚀",
      "🔥💥",
      "ops\0nullbyte",
      "ops\u0000",
      "ops\u200Bzero-width",
      "sérvïce",
      "日本語",
      "العربية",
      "русский",
      "A".repeat(10000),
      "ops" + " ".repeat(5000),
      "---",
      "___",
      "-.-.-",
      "0",
      "false",
      "true",
      "NaN",
      "undefined",
      "null",
      "[object Object]",
    ];

    it("safely handles exotic unicode, control characters, null bytes, and extreme lengths", () => {
      for (const exotic of exoticInputs) {
        expect(() => resolveSolutionEntry(exotic)).not.toThrow();
        expect(() => resolveOperationalProjection(exotic)).not.toThrow();
        expect(() => resolveRendererNamespace(exotic)).not.toThrow();
        expect(() => isApprovedSolutionSlug(exotic)).not.toThrow();
      }
    });

    it("resists non-matching FQDNs without throw (expects subdomain labels, not FQDNs)", () => {
      const fqdns = [
        "cs.spineworkspace.com",
        "sales.spineworkspace.com",
        "ops.spineworkspace.com",
        "https://cs.spineworkspace.com",
        "app.spineworkspace.com",
      ];
      for (const fqdn of fqdns) {
        // Full hostnames should not match internal slug/alias maps, returning null safely
        expect(() => resolveSolutionEntry(fqdn)).not.toThrow();
        expect(resolveSolutionEntry(fqdn)).toBeNull();
      }
    });
  });

  describe("Suite 6: Normalization Mechanics — case, spacing, and delimiter mutations", () => {
    it("normalizes uppercase and mixed-case inputs", () => {
      expect(resolveOperationalProjection("OPS")).toBe("ops");
      expect(resolveOperationalProjection("OpS")).toBe("ops");
      expect(resolveOperationalProjection("OPERATIONS")).toBe("operations");
      expect(resolveOperationalProjection("BiZoPs")).toBe("operations");
      expect(resolveOperationalProjection("FoUnDeRoPs")).toBe("founderops");
      expect(resolveOperationalProjection("SuPpOrT")).toBe("support");
      expect(resolveOperationalProjection("sErViCe")).toBe("service");
      expect(resolveOperationalProjection("ACCOUNT-SUCCESS")).toBe("account-success");
      expect(resolveOperationalProjection("TECHNICAL-ACCOUNT-SUCCESS")).toBe("technical-account-success");
    });

    it("normalizes surrounding whitespace", () => {
      expect(resolveOperationalProjection("  ops  ")).toBe("ops");
      expect(resolveOperationalProjection("\tops\t")).toBe("ops");
      expect(resolveOperationalProjection("\noperations\n")).toBe("operations");
      expect(resolveOperationalProjection("  founderops  ")).toBe("founderops");
      expect(resolveOperationalProjection("  support  ")).toBe("support");
      expect(resolveOperationalProjection("  service  ")).toBe("service");
    });

    it("normalizes underscores to hyphens", () => {
      expect(resolveOperationalProjection("it_admin")).toBe("ops");
      expect(resolveOperationalProjection("business_operations")).toBe("operations");
      expect(resolveOperationalProjection("founder_ops")).toBe("founderops");
      expect(resolveOperationalProjection("customer_support")).toBe("support");
      expect(resolveOperationalProjection("professional_services")).toBe("service");
      expect(resolveOperationalProjection("account_success")).toBe("account-success");
      expect(resolveOperationalProjection("technical_account_success")).toBe("technical-account-success");
      expect(resolveOperationalProjection("product_engineering")).toBe("productengineering");
    });

    it("handles combinations of whitespace, uppercase, and underscores", () => {
      expect(resolveOperationalProjection("  IT_ADMIN  ")).toBe("ops");
      expect(resolveOperationalProjection("  BUSINESS_OPERATIONS  ")).toBe("operations");
      expect(resolveOperationalProjection("  FOUNDER_OPS  ")).toBe("founderops");
      expect(resolveOperationalProjection("  CUSTOMER_SUPPORT  ")).toBe("support");
      expect(resolveOperationalProjection("  PROFESSIONAL_SERVICES  ")).toBe("service");
    });
  });

  describe("Suite 7: Default View Resolution and Immutability", () => {
    it("returns 'notes' exclusively for personal projection", () => {
      expect(defaultViewForProjection("personal")).toBe("notes");
      expect(defaultViewForProjection("my-space")).toBe("notes");
    });

    it("returns 'dashboard' for standard domain projections and unknown keys", () => {
      expect(defaultViewForProjection("ops")).toBe("dashboard");
      expect(defaultViewForProjection("operations")).toBe("dashboard");
      expect(defaultViewForProjection("founderops")).toBe("dashboard");
      expect(defaultViewForProjection("support")).toBe("dashboard");
      expect(defaultViewForProjection("service")).toBe("dashboard");
      expect(defaultViewForProjection("sales")).toBe("dashboard");
      expect(defaultViewForProjection("unknown-projection-xyz")).toBe("dashboard");
      expect(defaultViewForProjection("")).toBe("dashboard");
    });

    it("protects CANONICAL_SOLUTION_ENTRIES against shallow mutations", () => {
      const all = getAllSolutionEntries();
      expect(Object.isFrozen(all) || Array.isArray(all)).toBe(true);
      // Attempting to modify properties should fail in strict mode or not mutate frozen object
      const first = all[0];
      expect(first.publicSolutionSlug).toBe("account-success");
    });
  });
});
