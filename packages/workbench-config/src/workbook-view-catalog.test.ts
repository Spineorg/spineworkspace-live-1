import { describe, expect, it } from "vitest";
import { composeWorkMenu } from "./work-packages";
import {
  WORKBOOK_CATALOG_TOTALS,
  WORKBOOK_CATALOG_VIEWS,
  workbookViewBySourceId,
  workbookViewsForProjection,
} from "./workbook-view-catalog";

describe("Excel catalog and Work package activation boundaries", () => {
  it("preserves 411 exact source identities without duplicate ids", () => {
    expect(WORKBOOK_CATALOG_TOTALS.all).toBe(411);
    expect(WORKBOOK_CATALOG_VIEWS).toHaveLength(411);
    expect(new Set(WORKBOOK_CATALOG_VIEWS.map((view) => view.sourceId)).size).toBe(411);
    expect(new Set(WORKBOOK_CATALOG_VIEWS.map((view) => view.domainId)).size).toBe(13);
    expect(workbookViewBySourceId("PV-EXECUTIVE-003")?.label).toBe("Company Goals & OKRs");
    expect(workbookViewsForProjection("sales").some((v) => v.slug === "leads-and-qualification")).toBe(true);
  });

  it("does not turn a workbook candidate into Work navigation without a permitted Gateway view", () => {
    const missing = composeWorkMenu({
      domain: "sales", roleIds: ["sales"], departmentIds: ["sales"], permittedViews: [],
    });
    expect(missing.items.some((item) => item.viewId === "leads-and-qualification")).toBe(false);
    const granted = composeWorkMenu({
      domain: "sales", roleIds: ["sales"], departmentIds: ["sales"],
      permittedViews: [{
        id: "leads-and-qualification", label: "Leads & Qualification", path: "leads-and-qualification",
      }],
      isViewRendered: (id) => id === "leads-and-qualification",
    });
    expect(granted.items.find((item) => item.viewId === "leads-and-qualification")?.status)
      .toBe("available");
  });

  it("does not leak Customer Onboarding into the Sales package", () => {
    const menu = composeWorkMenu({
      domain: "sales", roleIds: ["sales"], departmentIds: ["sales"],
      permittedViews: [{
        id: "customer-onboarding", label: "Customer Onboarding", path: "customer-onboarding",
      }],
    });
    expect(menu.items.some((item) => item.viewId === "customer-onboarding")).toBe(false);
  });
});
