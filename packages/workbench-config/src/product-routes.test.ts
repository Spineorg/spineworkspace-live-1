import { describe, expect, it } from "vitest";
import { PRODUCT_AREAS, BUSINESS_DOMAINS, WORKBENCH_MODES, canonicalWorkbenchMode, workbenchModePath, canonicalProductPath, domainViewPath, domainEntryPath, resolveDomainRoute, compatibilityDestination } from "./product-routes";

describe("product routes", () => {
  it("preserves the complete route context across all eight workbook modes", () => {
    expect(WORKBENCH_MODES.map(mode => mode.label)).toEqual(["Workbench", "Table", "Canvas", "Documents", "Graph", "Analytics", "Automations", "Twin"]);
    const original = "/workspace/work/technical-account-success/accounts?scope=team&team=authorized&entity=account-1&workId=work-1&filter=a&filter=b#evidence";
    for (const mode of WORKBENCH_MODES) {
      const destination = workbenchModePath(original, mode.id)!;
      expect(destination).toContain("/workspace/work/technical-account-success/accounts?");
      const url = new URL(destination, "https://product.invalid");
      expect(url.searchParams.get("mode")).toBe(mode.id);
      expect(url.searchParams.get("scope")).toBe("team");
      expect(url.searchParams.get("team")).toBe("authorized");
      expect(url.searchParams.get("entity")).toBe("account-1");
      expect(url.searchParams.get("workId")).toBe("work-1");
      expect(url.searchParams.getAll("filter")).toEqual(["a", "b"]);
      expect(url.hash).toBe("#evidence");
    }
    expect(canonicalWorkbenchMode("database")).toBe("table");
    expect(canonicalWorkbenchMode("document")).toBe("documents");
    expect(canonicalWorkbenchMode("library")).toBe("documents");
    expect(canonicalWorkbenchMode("execution")).toBeNull();
    expect(workbenchModePath("https://outside.test/work", "canvas")).toBeNull();
    expect(workbenchModePath("/admin", "canvas")).toBeNull();
  });
  it("has nine stable product areas and thirteen business domains", () => {
    expect(PRODUCT_AREAS.map((area) => area.href)).toEqual(["/workspace/home", "/workspace/recents", "/workspace/personal", "/workspace/communications", "/workspace/work", "/workspace/twin", "/platform", "/admin", "/workspace/profile"]);
    expect(BUSINESS_DOMAINS).toHaveLength(13);
    expect(domainViewPath("customer_success", "accounts")).toBe("/workspace/work/account-success/accounts");
  });
  it("normalizes legacy paths without losing scope, entity or mode", () => {
    expect(canonicalProductPath("/workspace/my-work?scope=team&team=42&mode=canvas#detail")).toBe("/workspace/work?scope=team&team=42&mode=canvas#detail");
    expect(canonicalProductPath("/workspace/work/technical-account-success/accounts?entity=123")).toBe("/workspace/work/technical-account-success/accounts?entity=123");
    expect(canonicalProductPath("/workspace/communications/email?thread=1")).toBe("/workspace/communications/email?thread=1");
    expect(canonicalProductPath("/workspace/workbench")).toBe("/workspace/work");
    expect(canonicalProductPath("/workspace/canvas?entity=42&workId=work-1")).toBe("/workspace/work?mode=canvas&entity=42&workId=work-1");
    expect(canonicalProductPath("/workspace/database?scope=team&team=authorized")).toBe("/workspace/work?mode=table&scope=team&team=authorized");
    expect(canonicalProductPath("/workspace/my-work?filter=a&filter=b&entity=42")).toBe("/workspace/work?filter=a&filter=b&entity=42");
    expect(canonicalProductPath("/work?filter=a&filter=b")).toBe("/workspace/work?filter=a&filter=b");
  });
  it("is idempotent and rejects unsafe destinations", () => {
    const destination = canonicalProductPath("/workspace/work/sales/deals?q=one");
    expect(canonicalProductPath(destination)).toBe(destination);
    for (const bad of ["https://evil.test/work", "//evil.test/work", "/work/../admin", "/work/%2e%2e/admin", "/work/%2fadmin", "/work\\admin", "/work\n", "/api/token", "/unknown"]) {
      expect(canonicalProductPath(bad), bad).toBeNull();
    }
  });
  it("keeps specialists in their domain and does not invent platform work activation", () => {
    expect(resolveDomainRoute("customer-success", "technical-account-success")).toEqual({ domainId: "customer_success", projectionId: "technical-account-success" });
    expect(resolveDomainRoute("sales", "technical-account-success")).toBeNull();
    expect(resolveDomainRoute("platform")).toEqual({ domainId: "platform", projectionId: null });
    expect(resolveDomainRoute("unknown")).toBeNull();
  });
  it("opens a domain through an accessible lens and retains the current specialist", () => {
    expect(domainEntryPath("customer-success", ["technical-account-success"])).toBe("/workspace/work/technical-account-success/dashboard");
    expect(domainEntryPath("customer-success", ["account-success", "technical-account-success"], "technical-account-success")).toBe("/workspace/work/technical-account-success/dashboard");
    expect(domainEntryPath("sales", ["sales", "technical-account-success"], "technical-account-success")).toBe("/workspace/work/sales/dashboard");
    expect(domainEntryPath("executive", ["founderops"])).toBe("/workspace/work/founderops/company-overview");
    expect(domainEntryPath("sales", ["technical-account-success"])).toBeNull();
  });
  it("maps compatibility UI hosts while excluding protocol paths", () => {
    expect(compatibilityDestination("auth", "/sessions?next=%2Fwork")).toBe("/profile/sessions?next=%2Fwork");
    expect(compatibilityDestination("platform-console", "/organizations")).toBe("/platform/console/organizations");
    expect(compatibilityDestination("connector", "/marketplace")).toBe("/platform/connected-ecosystem/marketplace");
    expect(compatibilityDestination("one-access", "/api/v1/auth")).toBeNull();
    expect(compatibilityDestination("platform", "/.well-known/oauth-protected-resource")).toBeNull();
  });
});
