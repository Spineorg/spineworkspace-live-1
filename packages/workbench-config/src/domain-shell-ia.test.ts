import { describe, expect, it } from "vitest";
import {
  DOMAIN_WORKBENCH_CONSUMER,
  PURE_PLATFORM_APPS,
  CANONICAL_DOMAIN_SHELL_IDS,
  DOMAIN_SHELL_SUFFICIENCY_FLOOR,
  DOMAIN_SHELL_WORK_MENUS,
  MY_TWIN_FACETS_V2,
  SHARED_BLANK_CANVAS_BLUEPRINTS,
  SHARED_SHELL_NAV,
  WORKBENCH_MODES_V2,
  domainShellIsSufficient,
  domainShellWorkMenu,
  domainTeamRoute,
  domainWorkRoute,
  twinFacetRoute,
} from "./domain-shell-ia";

describe("domain-shell-ia Full-Parity v2", () => {
  it("keeps Pure Platform in spineworkspace-live and Account Success outside it", () => {
    expect(PURE_PLATFORM_APPS.map((app) => app.id)).toEqual(["platform", "agentic-home", "admin"]);
    expect(DOMAIN_WORKBENCH_CONSUMER.repository).toBe("NirmalPrinceJ/account-success");
    expect(DOMAIN_WORKBENCH_CONSUMER.editable).toBe(false);
    expect(SHARED_SHELL_NAV.platform).toEqual([
      "Integrations Manager",
      "Connector Marketplace",
      "Activation Hub",
      "Capability Manager",
      "Pipelines",
      "Observability",
    ]);
  });

  it("covers exactly the 13 canonical launch domains", () => {
    expect(CANONICAL_DOMAIN_SHELL_IDS).toHaveLength(13);
    expect(Object.keys(DOMAIN_SHELL_WORK_MENUS).sort()).toEqual([...CANONICAL_DOMAIN_SHELL_IDS].sort());
  });

  it("enforces zero-thin-domain parity on every domain", () => {
    for (const id of CANONICAL_DOMAIN_SHELL_IDS) {
      expect(domainShellIsSufficient(id), id).toBe(true);
      const menu = domainShellWorkMenu(id)!;
      expect(menu.myWork.length).toBeGreaterThanOrEqual(DOMAIN_SHELL_SUFFICIENCY_FLOOR.myWorkMin);
      expect(menu.myWork.length).toBeLessThanOrEqual(25);
      expect(menu.myTeam).toHaveLength(DOMAIN_SHELL_SUFFICIENCY_FLOOR.myTeamExact);
      expect(menu.myOrganization.length).toBeGreaterThanOrEqual(DOMAIN_SHELL_SUFFICIENCY_FLOOR.myOrgMin);
      expect(menu.domainCanvases).toHaveLength(DOMAIN_SHELL_SUFFICIENCY_FLOOR.canvasesExact);
      expect(menu.twin.agents.length).toBeGreaterThanOrEqual(DOMAIN_SHELL_SUFFICIENCY_FLOOR.agentsMin);
    }
  });

  it("locks blank-first status on every Work / Team / Org view", () => {
    for (const id of CANONICAL_DOMAIN_SHELL_IDS) {
      const menu = DOMAIN_SHELL_WORK_MENUS[id];
      for (const view of [...menu.myWork, ...menu.myTeam, ...menu.myOrganization]) {
        expect(view.status, `${id}:${view.id}`).toBe("blank");
      }
      expect(menu.myWork[0]).toMatchObject({ id: "dashboard", label: "Dashboard", status: "blank" });
    }
  });

  it("keeps Twin facets, modes, and shared canvases at locked counts", () => {
    expect(MY_TWIN_FACETS_V2).toHaveLength(DOMAIN_SHELL_SUFFICIENCY_FLOOR.twinFacetsExact);
    expect(WORKBENCH_MODES_V2).toHaveLength(8);
    expect(SHARED_BLANK_CANVAS_BLUEPRINTS).toHaveLength(12);
    expect(SHARED_SHELL_NAV.twin).toHaveLength(17);
  });

  it("builds canonical domain and twin routes", () => {
    expect(domainWorkRoute("sales", "pipeline")).toBe("/workspace/work/sales/pipeline");
    expect(domainTeamRoute("sales", "forecast")).toBe("/workspace/work/sales/team/forecast");
    expect(twinFacetRoute("proposals")).toBe("/workspace/twin?tab=proposals");
  });

  it("matches Account Success founder baseline counts", () => {
    const as = DOMAIN_SHELL_WORK_MENUS["account-success"];
    expect(as.myWork).toHaveLength(24);
    expect(as.myTeam).toHaveLength(5);
    expect(as.myOrganization).toHaveLength(4);
    expect(as.domainCanvases).toHaveLength(5);
    expect(as.twin.agents).toHaveLength(4);
  });
});
