import { describe, expect, it } from "vitest";
import { workbenchHref } from "../app-origins";
import { owningHref, resolveOwningSurface, TWIN_HOME_ROUTE } from "./owning-surface";

function ids(start: number, end: number) {
  const list: string[] = [];
  for (let i = start; i <= end; i += 1) list.push(`S${String(i).padStart(3, "0")}`);
  return list;
}

describe("screen catalog owning surfaces", () => {
  it("maps S001–S011 except S006 to One Auth", () => {
    for (const id of ids(1, 11)) {
      if (id === "S006") continue;
      const surface = resolveOwningSurface(id);
      expect(surface.kind).toBe("auth");
    }
    expect(resolveOwningSurface("S001")).toEqual({ kind: "auth", mode: "login", href: "/login" });
    expect(resolveOwningSurface("S003")).toEqual({ kind: "auth", mode: "signup", href: null });
    expect(resolveOwningSurface("S007")).toEqual({ kind: "auth", mode: "login", href: null });
  });

  it("maps S012–S025 except S019 to onboarding", () => {
    for (const id of ids(12, 25)) {
      if (id === "S019") continue;
      expect(resolveOwningSurface(id)).toEqual({ kind: "onboarding", href: workbenchHref("/onboarding") });
    }
  });

  it("maps S056–S075 except S057 to the connection registry", () => {
    for (const id of ids(56, 75)) {
      if (id === "S057") continue;
      expect(resolveOwningSurface(id).kind).toBe("connection-registry");
    }
    expect(owningHref(resolveOwningSurface("S056"))).toBe("/integrate");
    expect(owningHref(resolveOwningSurface("S068"))).toBe("/health");
    expect(owningHref(resolveOwningSurface("S058"))).toBe("/integrate?view=connections");
  });

  it("maps host, marketplace, MCP, and approval ranges", () => {
    for (const id of ["S006", "S019", "S057", ...ids(146, 150)]) {
      expect(resolveOwningSurface(id)).toEqual({ kind: "host-registration", href: "/integrate/hosts" });
    }
    for (const id of ids(96, 110)) {
      expect(resolveOwningSurface(id)).toEqual({
        kind: "marketplace-host",
        href: "/integrate/marketplace",
      });
    }
    expect(owningHref(resolveOwningSurface("S110"))).toBe("/integrate/marketplace");
    expect(owningHref(resolveOwningSurface("S127"))).toBe("/capabilities/mcp-pool");
    expect(resolveOwningSurface("S111").kind).toBe("marketplace-mcp");
    expect(owningHref(resolveOwningSurface("S236"))).toBe("/govern/approvals");
    expect(owningHref(resolveOwningSurface("S237"))).toBe("/govern/policies");
  });

  it("opens profile on the account page and leaves settings redirects missing", () => {
    expect(resolveOwningSurface("S272")).toEqual({ kind: "profile", href: "/account" });
    for (const id of ["S273", "S274", "S275"]) {
      expect(resolveOwningSurface(id)).toEqual({ kind: "missing" });
    }
  });

  it("keeps unwired services missing", () => {
    for (const id of ["S076", "S080", "S269", "S270", "S353", "S363", "S393"]) {
      expect(resolveOwningSurface(id)).toEqual({ kind: "missing" });
      expect(owningHref(resolveOwningSurface(id))).toBeNull();
    }
  });

  it("opens the Twin screen in the Workbench, not a removed console route", () => {
    expect(resolveOwningSurface("S277")).toEqual({ kind: "workbench", href: TWIN_HOME_ROUTE });
    expect(TWIN_HOME_ROUTE).toMatch(/^https:\/\/app\.[^/]+\/workspace\/twin$/);
  });

  it("sends personal and domain work to the Workbench and never to a retired Console address", () => {
    expect(owningHref(resolveOwningSurface("S354"))).toBe(workbenchHref("/workspace/my-work"));
    expect(owningHref(resolveOwningSurface("S385"))).toBe(workbenchHref("/workspace/work/account-success/accounts"));
    expect(owningHref(resolveOwningSurface("S392"))).toBe(workbenchHref("/workspace/work/account-success"));
    expect(owningHref(resolveOwningSurface("S036"))).toBe("/admin/organizations");
    expect(owningHref(resolveOwningSurface("S266"))).toBe("/admin/billing");
    expect(owningHref(resolveOwningSurface("S228"))).toBe("/pipelines/runs");
    expect(owningHref(resolveOwningSurface("S368"))).toBe("/context/knowledge");
    const retired = /^\/(overview|audit|billing|organization|workspaces|knowledge|developer|screens|connections|runs|onboarding|my-work|customer-success|technical-operations)(\/|\?|$)/;
    for (let i = 1; i <= 400; i += 1) {
      const href = owningHref(resolveOwningSurface(`S${String(i).padStart(3, "0")}`));
      if (href) expect(href, `S${i}`).not.toMatch(retired);
    }
  });
});
