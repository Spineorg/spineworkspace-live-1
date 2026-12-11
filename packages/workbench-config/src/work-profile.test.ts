import { describe, expect, it } from "vitest";
import { orgSpineNav, workProfileHomePath, workProfileEntryPath, workProfileFromMetadata } from "./work-profile";
const sales = { role: "sales-rep" as const, projectionId: "sales" };
describe("saved role entry intent", () => {
  it("keeps shared workspace and same-role view destinations", () => {
    expect(workProfileEntryPath(sales, "/workspace/settings?section=membership")).toBe("/workspace/settings?section=membership");
    expect(workProfileEntryPath(sales, "/workspace/work/sales/accounts")).toBe("/workspace/work/sales/accounts");
  });
  it.each(["/workspace/work/founderops/company-overview", "//example.test", "/workspace/work/sales/../../founderops/company-overview", "/workspace/work/sales/%2f..%2ffounderops", "/workspace/%2e%2e/admin", "/workspace/work/sales/%2e%2e/finance/dashboard", "/workspace/work/sales/%2E./finance/dashboard", "/admin"])("does not widen the saved role via %s", (path) => {
    expect(workProfileEntryPath(sales, path)).toBe("/workspace/work/sales/dashboard");
  });
  it("keeps descriptive context while deriving projection from the role", () => {
    expect(workProfileFromMetadata({ work_profile: { ...sales, projectionId: "finance", industry: "saas", organization: "Example" } })).toEqual({ ...sales, industry: "saas", organization: "Example" });
  });
  it("lists granted org domains once and leaves Personal off the org spine", () => {
    expect(orgSpineNav(["personal", "sales", "founderops", "founder", "finance", "unknown-domain"]).map((item) => item.label))
      .toEqual(["Founder", "Sales", "Finance"]);
    expect(orgSpineNav(["founderops"])[0]).toEqual({
      id: "founderops", label: "Founder", href: "/workspace/work/founderops/company-overview",
    });
  });
});

it.each([["tam", "technical-account-success"], ["content", "content"], ["service", "service"], ["ops", "ops"]])("keeps the %s profile distinct", (role, projectionId) => {
  expect(workProfileFromMetadata({ work_profile: { role, projectionId: "account-success" } })).toEqual({ role, projectionId });
});
it("opens Personal at the actual Notes workbench", () => {
  expect(workProfileHomePath({ role: "personal", projectionId: "personal" })).toBe("/workspace/personal/notes");
});
