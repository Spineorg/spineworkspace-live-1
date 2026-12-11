import { describe, expect, it } from "vitest";

import {
  COMMON_NAVIGATION,
  ECOSYSTEM_NAVIGATION,
  PLATFORM_NAVIGATION,
  resolveCommonNavigation,
  resolveEcosystemNavigation,
  resolvePlatformNavigation,
} from "./navigation";

describe("industry-agnostic Workbench navigation", () => {
  it("keeps the canonical common taxonomy complete and stable", () => {
    expect(COMMON_NAVIGATION.map((item) => item.id)).toEqual([
      "home",
      "my-work",
      "inbox",
      "tasks",
      "queue",
      "approvals",
      "notifications",
      "recent-work",
      "favorites",
      "activity-feed",
      "email",
      "calendar",
      "meetings",
      "chat",
      "calls",
      "documents-shared",
      "notes",
      "knowledge-base",
      "brainstorming-sessions",
      "activity",
    ]);
    expect(new Set(COMMON_NAVIGATION.map((item) => item.href)).size).toBe(COMMON_NAVIGATION.length);
  });

  it("uses user-language labels in the common taxonomy", () => {
    const byId = Object.fromEntries(COMMON_NAVIGATION.map((item) => [item.id, item.label]));
    expect(byId["activity-feed"]).toBe("Activity");
    expect(byId["documents-shared"]).toBe("Shared Documents");
    expect(byId["knowledge-base"]).toBe("Knowledge");
    expect(byId["brainstorming-sessions"]).toBe("Brainstorming");
  });

  it("does not expose industry-specific common or platform destinations", () => {
    const navigation = [...COMMON_NAVIGATION, ...PLATFORM_NAVIGATION, ...ECOSYSTEM_NAVIGATION];
    expect(
      navigation.some((item) =>
        /industry|vertical|saas|healthcare|fintech/i.test(`${item.id} ${item.label} ${item.href}`)
      )
    ).toBe(false);
  });

  it("does not accept industry as a navigation input", () => {
    expect(resolveCommonNavigation).toHaveLength(1);
    expect(resolvePlatformNavigation).toHaveLength(1);
    expect(resolveEcosystemNavigation).toHaveLength(1);
  });

  it("exposes Connected Ecosystem as a stable five-view set nested under Platform", () => {
    expect(ECOSYSTEM_NAVIGATION.map((item) => item.id)).toEqual([
      "ecosystem-information",
      "ecosystem-actions",
      "ecosystem-health",
      "ecosystem-request-access",
      "ecosystem-add-tool",
    ]);
    expect(ECOSYSTEM_NAVIGATION.every((item) => item.group === "ecosystem")).toBe(true);
  });

  it("groups the system path into Platform, Administration, and Commercial", () => {
    const groups = new Set(PLATFORM_NAVIGATION.map((item) => item.group));
    expect(groups).toEqual(new Set(["platform", "administration", "commercial"]));
  });

  it("merges Roles & Permissions into a single administration entry", () => {
    const ids = PLATFORM_NAVIGATION.map((item) => item.id);
    expect(ids).toContain("roles-permissions");
    expect(ids).not.toContain("roles");
    expect(ids).not.toContain("permissions");
  });

  it("keeps the Connector Marketplace out of the platform list (moved to Connected Ecosystem)", () => {
    const ids = PLATFORM_NAVIGATION.map((item) => item.id);
    expect(ids).not.toContain("connector-marketplace");
    expect(ids).not.toContain("platform");
  });

  it("uses user-language labels for the platform subgroup", () => {
    const byId = Object.fromEntries(PLATFORM_NAVIGATION.map((item) => [item.id, item.label]));
    expect(byId["integration-manager"]).toBe("Connected Tools");
    expect(byId["activation-hub"]).toBe("Workspace Setup");
    expect(byId["capability-manager"]).toBe("Available Actions");
    expect(byId["mcp-pool"]).toBe("Developer Tools");
    expect(byId["ai-models"]).toBe("AI Settings");
    expect(byId["memory-continuity"]).toBe("Memory & History");
    expect(byId["automation"]).toBe("Automations");
    expect(byId["pipelines"]).toBe("Data Updates");
    expect(byId["governance"]).toBe("Approvals & Policies");
    expect(byId["observability"]).toBe("System Health");
  });

  it("filters stable destinations only by server-owned permissions", () => {
    expect(resolveCommonNavigation(["common:read"]).map((item) => item.id)).not.toContain(
      "approvals"
    );
    expect(
      resolveCommonNavigation(["common:read", "proposal:read"]).map((item) => item.id)
    ).toContain("approvals");

    const platformIds = resolvePlatformNavigation(["platform:read"]).map((item) => item.id);
    expect(platformIds).toContain("integration-manager");
    expect(platformIds).not.toContain("organizations");

    const adminIds = resolvePlatformNavigation(["admin:read"]).map((item) => item.id);
    expect(adminIds).toContain("organizations");
    expect(adminIds).toContain("plan-usage");
    expect(adminIds).not.toContain("integration-manager");

    expect(resolveEcosystemNavigation(["ecosystem:read"]).map((item) => item.id)).toContain(
      "ecosystem-information"
    );
    expect(resolveEcosystemNavigation(["ecosystem:read"]).map((item) => item.id)).not.toContain(
      "ecosystem-add-tool"
    );
    expect(
      resolveEcosystemNavigation(["ecosystem:read", "ecosystem:write"]).map((item) => item.id)
    ).toContain("ecosystem-add-tool");
  });
});
