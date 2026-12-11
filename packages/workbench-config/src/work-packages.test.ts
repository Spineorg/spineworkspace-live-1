import { describe, expect, it } from "vitest";

import {
  ACCOUNT_SUCCESS_PACKAGE,
  RELOCATED_WORK_ITEMS,
  SALES_PACKAGE,
  composeWorkMenu,
  connectorCategoriesFor,
  getWorkPackage,
  relocationFor,
} from "./work-packages";

/** Every account-success manifest view id currently in the web registry Work list. */
const AS_VIEWS = [
  "dashboard", "cs-today", "csm-accounts-hub", "intelligence-center", "accounts", "account-master",
  "account-health", "at-risk", "contacts", "account-team", "renewals", "success-plans", "risk-matrix",
  "risk-register", "engagement-log", "meetings", "initiatives", "strategic-objectives",
  "stakeholder-outcomes", "business-context", "projects", "tasks", "documents", "capabilities",
  "platform-health", "value-streams", "insights", "company-growth", "expansion", "calendar",
  "account-360", "cs-accounts-hub", "cs-account-detail", "cs-contacts", "cs-meetings", "people-team",
  "task-manager", "strategic-account-success",
].map((id) => ({ id, label: id, path: id }));

const owner = { roleIds: ["owner"], departmentIds: ["account-success", "sales"] };
const labels = (items: ReadonlyArray<{ label: string }>) => items.map((item) => item.label);

describe("Work packages", () => {
  it("defines the Account Success package from the product topology", () => {
    expect(ACCOUNT_SUCCESS_PACKAGE.items.map((i) => i.label).sort()).toEqual(
      [
        "Account 360", "Account Health", "Account Master", "Account Team", "At Risk", "Business Context",
        "CS Account Detail", "CS Accounts", "CS Contacts", "CS Decision Log", "CS Meetings", "CS Today",
        "CSM Accounts Hub", "Customer Onboarding", "Engagement Log", "Initiatives", "Insights", "Risk Register",
        "Stakeholder Outcomes", "Strategic Objectives", "Success Plans", "Value Streams", "Company Growth",
      ].sort()
    );
    expect(getWorkPackage("cs")).toBe(ACCOUNT_SUCCESS_PACKAGE);
    expect(getWorkPackage("finance")).toBeNull();
  });

  it("defines a Sales skeleton with the topology items", () => {
    expect(labels(SALES_PACKAGE.items)).toEqual([
      "Sales Today", "Leads & Qualification", "Pipeline", "Accounts", "Contacts", "Opportunities", "Deals", "Forecast", "Meetings",
      "Activities", "Territory", "Account Plans", "Stakeholders", "Risks", "Business Context",
    ]);
  });

  it("never lists a relocated item inside a package", () => {
    const relocated = new Set(RELOCATED_WORK_ITEMS.flatMap((r) => r.viewIds));
    for (const pkg of [ACCOUNT_SUCCESS_PACKAGE, SALES_PACKAGE]) {
      for (const item of pkg.items) {
        expect(relocated.has(item.viewId ?? item.id)).toBe(false);
      }
    }
  });
});

describe("composeWorkMenu", () => {
  it("Account Success owner: Base Work + package, no relocated items", () => {
    const menu = composeWorkMenu({ domain: "account-success", ...owner, permittedViews: AS_VIEWS });
    expect(menu.packages).toEqual(["base", "account-success"]);
    expect(menu.items[0]).toMatchObject({ id: "all-work", source: "base", href: "/workspace/my-work" });
    const names = labels(menu.items);
    for (const expected of ["CS Today", "Account 360", "Risk Register", "Company Growth", "Insights"]) {
      expect(names).toContain(expected);
    }
    for (const moved of ["capabilities", "platform-health", "people-team", "task-manager", "intelligence-center"]) {
      expect(menu.items.some((item) => item.viewId === moved || item.id === moved)).toBe(false);
    }
    expect(menu.items.find((i) => i.id === "cs-today")).toMatchObject({
      status: "available",
      href: "/workspace/work/account-success/cs-today",
    });
    const packageOrder = menu.items.filter((i) => i.source === "package").map((i) => i.id);
    expect(packageOrder[0]).toBe("cs-today");
    expect(packageOrder.indexOf("account-360")).toBeGreaterThan(packageOrder.indexOf("cs-today"));
    expect(menu.items.find((i) => i.id === "cs-decision-log")?.status).toBe("planned");
  });

  it("never widens authority: unpermitted views are omitted", () => {
    const menu = composeWorkMenu({
      domain: "account-success",
      ...owner,
      permittedViews: AS_VIEWS.filter((v) => v.id === "cs-today"),
    });
    expect(menu.items.filter((i) => i.status === "available").map((i) => i.id)).toEqual(["all-work", "cs-today"]);
  });

  it("role composition: Company Growth is an owner/admin (founder) lens", () => {
    const member = composeWorkMenu({
      domain: "account-success",
      roleIds: ["member"],
      departmentIds: ["account-success"],
      permittedViews: AS_VIEWS,
    });
    expect(member.items.some((i) => i.id === "company-growth")).toBe(false);
    expect(member.items.some((i) => i.id === "cs-today")).toBe(true);
  });

  it("connector availability: CRM-backed Sales items need a CRM connector", () => {
    const salesViews = ["pipeline", "accounts", "contacts", "opportunities", "deals", "forecast", "activities"].map(
      (id) => ({ id, label: id, path: id })
    );
    const none = composeWorkMenu({ domain: "sales", ...owner, permittedViews: salesViews, connectorCategories: [] });
    expect(none.items.find((i) => i.id === "pipeline")?.status).toBe("needs_connector");
    expect(none.items.find((i) => i.id === "accounts")?.status).toBe("available");
    expect(none.items.find((i) => i.id === "territory")?.status).toBe("planned");
    const crm = composeWorkMenu({
      domain: "sales",
      ...owner,
      permittedViews: salesViews,
      connectorCategories: connectorCategoriesFor(["hubspot"]),
    });
    expect(crm.items.find((i) => i.id === "pipeline")?.status).toBe("available");
  });

  it("tenant config hides items", () => {
    const menu = composeWorkMenu({
      domain: "account-success",
      ...owner,
      permittedViews: AS_VIEWS,
      tenantConfig: { hiddenItemIds: ["value-streams", "cs-decision-log"] },
    });
    expect(menu.items.some((i) => i.id === "value-streams" || i.id === "cs-decision-log")).toBe(false);
  });

  it("UI render check turns unbuilt package items into planned", () => {
    const menu = composeWorkMenu({
      domain: "account-success",
      ...owner,
      permittedViews: AS_VIEWS,
      isViewRendered: (viewId) => viewId !== "at-risk",
    });
    expect(menu.items.find((i) => i.id === "at-risk")?.status).toBe("planned");
  });

  it("domains without a package keep their projection views minus relocated items", () => {
    const menu = composeWorkMenu({
      domain: "engineering",
      ...owner,
      permittedViews: [
        { id: "sprints", label: "Sprints", path: "sprints" },
        { id: "capabilities", label: "Capabilities", path: "capabilities" },
      ],
    });
    expect(menu.packages).toEqual(["base"]);
    expect(labels(menu.items)).toEqual(["All Work", "Sprints"]);
  });

  it("no domain ⇒ Base Work only (universal entry)", () => {
    const menu = composeWorkMenu({ domain: null, roleIds: [], departmentIds: [], permittedViews: [] });
    expect(menu.items.map((i) => i.id)).toEqual(["all-work"]);
  });
});

describe("relocations", () => {
  it("routes moved items to their new homes", () => {
    expect(relocationFor("account-success", "capabilities")?.to.href).toBe("/platform/capability-manager");
    expect(relocationFor("account-success", "platform-health")?.to.href).toBe("/platform/observability");
    expect(relocationFor("account-success", "task-manager")?.to.href).toBe("/workspace/tasks");
    expect(relocationFor("account-success", "tasks-cards")?.to.href).toBe("/workspace/tasks?view=board");
    expect(relocationFor("account-success", "people-team")?.to).toMatchObject({ kind: "domain", domain: "humanresources" });
    expect(relocationFor("account-success", "product-client")?.to).toMatchObject({ domain: "productengineering" });
    expect(relocationFor("account-success", "intelligence-center")?.to.href).toBe(
      "/workspace/work/account-success/insights"
    );
    expect(relocationFor(null, "capabilities")?.to.href).toBe("/platform/capability-manager");
  });

  it("keeps a view in its home domain", () => {
    expect(relocationFor("technical-account-success", "api-portfolio")).toBeNull();
    expect(relocationFor("humanresources", "people-team")).toBeNull();
    expect(relocationFor("account-success", "api-portfolio")?.to).toMatchObject({ domain: "technical-account-success" });
    expect(relocationFor("account-success", "cs-today")).toBeNull();
  });
});
