import { describe, expect, it } from "vitest";
import {
  ADMINISTRATION_CHILDREN,
  PLATFORM_CHILDREN,
} from "./domain-estate";
import {
  ADMINISTRATION_NAV_ITEMS,
  COMMON_NAV_ITEMS,
  PLATFORM_NAV_ITEMS,
  PLATFORM_SURFACE_BY_ID,
  assertSidebarNavMatchesGrammar,
} from "./sidebar-nav";

describe("sidebar-nav", () => {
  it("matches platform and administration grammar exactly", () => {
    expect(PLATFORM_NAV_ITEMS.map((i) => i.label)).toEqual([...PLATFORM_CHILDREN]);
    expect(ADMINISTRATION_NAV_ITEMS.map((i) => i.label)).toEqual([
      ...ADMINISTRATION_CHILDREN,
    ]);
    expect(() => assertSidebarNavMatchesGrammar()).not.toThrow();
  });

  it("names Connector Marketplace in Platform (product topology 2026-10-06)", () => {
    expect(PLATFORM_NAV_ITEMS.find((i) => i.id === "connector-marketplace")?.label).toBe(
      "Connector Marketplace"
    );
    expect(PLATFORM_NAV_ITEMS.some((i) => i.label === "Connected Ecosystem")).toBe(false);
  });

  it("ends administration with Paywall and includes Admin", () => {
    expect(ADMINISTRATION_NAV_ITEMS.at(-1)?.label).toBe("Paywall");
    expect(ADMINISTRATION_NAV_ITEMS.some((i) => i.label === "Plan & Usage")).toBe(false);
    expect(ADMINISTRATION_NAV_ITEMS.some((i) => i.label === "Admin")).toBe(true);
    expect(ADMINISTRATION_NAV_ITEMS.some((i) => i.label === "Paywall")).toBe(true);
    expect(ADMINISTRATION_NAV_ITEMS.find((i) => i.label === "Paywall")?.href).toBe(
      "/admin/paywall"
    );
  });

  it("maps control-plane paths only for control_plane surfaces", () => {
    const byId = Object.fromEntries(
      PLATFORM_NAV_ITEMS.map((i) => [i.id, i.controlPlanePath])
    );
    expect(byId["integration-manager"]).toBeNull();
    expect(byId["connector-marketplace"]).toBeNull();
    expect(byId["mcp-pool"]).toBeNull();
    expect(PLATFORM_NAV_ITEMS.some((i) => i.id === "activation-hub")).toBe(false);
    expect(byId["governance"]).toBeNull();
    expect(byId["ai-models"]).toBeNull();
    expect(byId.knowledge).toBeNull();
    expect(byId.automation).toBeNull();
    expect(byId.observability).toBeNull();
  });

  it("embeds platform surfaces that read the tenant projection", () => {
    expect(PLATFORM_SURFACE_BY_ID["activation-hub"].mode).toBe("embedded");
    for (const id of ["ai-models", "knowledge", "automation", "pipelines", "governance", "observability"] as const) {
      expect(PLATFORM_SURFACE_BY_ID[id].mode).toBe("embedded");
      expect(PLATFORM_NAV_ITEMS.find((item) => item.id === id)?.href).toBe(`/platform/${id}`);
    }
  });

  it("uses the founder common labels on every host", () => {
    expect(COMMON_NAV_ITEMS.find((item) => item.id === "activity-feed")?.label).toBe(
      "Activity Feed"
    );
    expect(COMMON_NAV_ITEMS.find((item) => item.id === "documents-shared")?.label).toBe(
      "Shared Documents"
    );
    expect(COMMON_NAV_ITEMS.find((item) => item.id === "knowledge-base")?.label).toBe(
      "Knowledge Base"
    );
    expect(COMMON_NAV_ITEMS.find((item) => item.id === "brainstorming")?.label).toBe(
      "Brainstorming Sessions"
    );
    expect(COMMON_NAV_ITEMS.find((item) => item.id === "my-activity")?.label).toBe(
      "Activity"
    );
    expect(() => assertSidebarNavMatchesGrammar()).not.toThrow();
  });
});
