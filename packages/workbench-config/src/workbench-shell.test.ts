import { describe, expect, it } from "vitest";

import { FIXED_SIDEBAR_GRAMMAR } from "./domain-estate";
import {
  BASE_WORK_ITEMS,
  WORKBENCH_SHELL,
  WORKBENCH_SHELL_VERSION,
  assertWorkbenchShellIntegrity,
  getShellGroup,
  resolveWorkbenchShell,
  workbenchShellManifest,
  workbenchShellModuleIds,
} from "./workbench-shell";

const labels = (id: Parameters<typeof getShellGroup>[0]) =>
  getShellGroup(id).items.map((item) => item.label);

describe("canonical workbench shell", () => {
  it("has the seven stable groups in product order", () => {
    expect(WORKBENCH_SHELL.map((g) => g.label)).toEqual([...FIXED_SIDEBAR_GRAMMAR]);
    expect(WORKBENCH_SHELL.map((g) => g.id)).toEqual([
      "home",
      "my-work",
      "communications",
      "personal",
      "work",
      "platform",
      "administration",
    ]);
    expect(() => assertWorkbenchShellIntegrity()).not.toThrow();
  });

  it("only Work is adaptive", () => {
    expect(WORKBENCH_SHELL.filter((g) => g.adaptive).map((g) => g.id)).toEqual(["work"]);
  });

  it("matches the product topology item lists", () => {
    expect(labels("home")).toEqual(["Home"]);
    expect(labels("my-work")).toEqual([
      "Inbox",
      "Tasks",
      "My Queue",
      "Approvals",
      "Notifications",
      "Recent Work",
      "Favorites",
    ]);
    expect(labels("communications")).toEqual([
      "Activity Feed",
      "Email",
      "Calendar",
      "Meetings",
      "Chat",
      "Calls",
      "Shared Documents",
    ]);
    expect(labels("personal")).toEqual([
      "Notes",
      "Knowledge Base",
      "Brainstorming Sessions",
      "Activity",
    ]);
    expect(labels("platform")).toEqual([
      "Integration Manager",
      "Connector Marketplace",
      "Capability Manager",
      "MCP Pool",
      "AI Models",
      "Knowledge",
      "Memory & Continuity",
      "Automation",
      "Pipelines",
      "Governance",
      "Observability",
    ]);
    expect(labels("administration")).toEqual([
      "Organizations",
      "Users",
      "Roles",
      "Permissions",
      "Audit",
      "Billing",
      "Deployments",
      "API Keys",
      "Security",
      "Admin",
      "Paywall",
    ]);
  });

  it("gives a new user Base Work when no domain package applies", () => {
    const shell = resolveWorkbenchShell();
    expect(shell.find((g) => g.id === "work")?.items).toEqual([...BASE_WORK_ITEMS]);
    expect(resolveWorkbenchShell([]).find((g) => g.id === "work")?.items).toEqual([
      ...BASE_WORK_ITEMS,
    ]);
  });

  it("replaces only the Work items when a projection supplies them", () => {
    const work = [{ id: "cs-today", label: "CS Today", href: "/workspace/work/account-success/cs-today", status: "available" as const }];
    const shell = resolveWorkbenchShell(work);
    expect(shell.find((g) => g.id === "work")?.items).toEqual(work);
    for (const group of shell.filter((g) => g.id !== "work")) {
      expect(group).toBe(WORKBENCH_SHELL.find((g) => g.id === group.id));
    }
  });

  it("serializes a JSON-safe manifest and flat module ids", () => {
    const manifest = workbenchShellManifest();
    expect(manifest.version).toBe(WORKBENCH_SHELL_VERSION);
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);
    expect(manifest.groups).toHaveLength(7);
    const modules = workbenchShellModuleIds();
    expect(modules[0]).toBe("home.home");
    expect(modules).toContain("my-work.tasks");
    expect(modules).toContain("work.all-work");
    expect(modules).toContain("platform.capability-manager");
    expect(modules).toContain("administration.paywall");
    expect(new Set(modules).size).toBe(modules.length);
  });

  it("every item is routed in the shell and either available or planned", () => {
    for (const group of WORKBENCH_SHELL) {
      for (const item of group.items) {
        expect(item.href.startsWith("/")).toBe(true);
        expect(["available", "planned"]).toContain(item.status);
      }
    }
  });
});
