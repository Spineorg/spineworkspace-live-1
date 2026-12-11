/**
 * Fixed sidebar Platform + Administration destinations.
 *
 * Labels are SSOT in `domain-estate.ts` (UI-DOCTRINE). Shell hrefs land in
 * `apps/web` so every Work host keeps one composition. Platform `surface`
 * declares ownership; apps/web resolves control-plane origin and BFF health.
 */

import type { PlatformSurfaceBinding } from "@spineworkspace/contracts";
import {
  ADMINISTRATION_CHILDREN,
  COMMUNICATIONS_CHILDREN,
  MY_WORK_CHILDREN,
  PERSONAL_CHILDREN,
  PLATFORM_CHILDREN,
} from "./domain-estate";
import { PLATFORM_SURFACE_BY_ID } from "./platform-surfaces";

function controlPlanePathFromSurface(surface: PlatformSurfaceBinding): string | null {
  return surface.mode === "control_plane" ? surface.controlPlanePath : null;
}

export type SidebarNavItem = {
  id: string;
  label: string;
  /** Same-origin path in the common shell (`apps/web`) when embedded */
  href: string;
  surface: PlatformSurfaceBinding;
  /** Legacy alias for tests and admin items */
  controlPlanePath: string | null;
};

function platformItem(
  id: string,
  label: string,
  href: string,
  surface: PlatformSurfaceBinding
): SidebarNavItem {
  return {
    id,
    label,
    href,
    surface,
    controlPlanePath: controlPlanePathFromSurface(surface),
  };
}

/** Platform children — order matches PLATFORM_CHILDREN / UI-DOCTRINE */
export const PLATFORM_NAV_ITEMS: readonly SidebarNavItem[] = [
  platformItem(
    "integration-manager",
    "Integration Manager",
    "/platform/integration-manager",
    PLATFORM_SURFACE_BY_ID["integration-manager"]
  ),
  platformItem(
    "connector-marketplace",
    "Connector Marketplace",
    "/platform/connector-marketplace",
    PLATFORM_SURFACE_BY_ID["connector-marketplace"]
  ),
  platformItem(
    "capability-manager",
    "Capability Manager",
    "/platform/capability-manager",
    PLATFORM_SURFACE_BY_ID["capability-manager"]
  ),
  platformItem("mcp-pool", "MCP Pool", "/platform/mcp-pool", PLATFORM_SURFACE_BY_ID["mcp-pool"]),
  platformItem("ai-models", "AI Models", "/platform/ai-models", PLATFORM_SURFACE_BY_ID["ai-models"]),
  platformItem("knowledge", "Knowledge", "/platform/knowledge", PLATFORM_SURFACE_BY_ID.knowledge),
  platformItem(
    "memory-continuity",
    "Memory & Continuity",
    "/platform/memory-continuity",
    PLATFORM_SURFACE_BY_ID["memory-continuity"]
  ),
  platformItem("automation", "Automation", "/platform/automation", PLATFORM_SURFACE_BY_ID.automation),
  platformItem("pipelines", "Pipelines", "/platform/pipelines", PLATFORM_SURFACE_BY_ID.pipelines),
  platformItem("governance", "Governance", "/platform/governance", PLATFORM_SURFACE_BY_ID.governance),
  platformItem(
    "observability",
    "Observability",
    "/platform/observability",
    PLATFORM_SURFACE_BY_ID.observability
  ),
] as const;

/** Administration children — order matches ADMINISTRATION_CHILDREN */
export const ADMINISTRATION_NAV_ITEMS: readonly SidebarNavItem[] = [
  {
    id: "organizations",
    label: "Organizations",
    href: "/admin/organizations",
    surface: { mode: "control_plane", controlPlanePath: "/tenants" },
    controlPlanePath: "/tenants",
  },
  {
    id: "users",
    label: "Users",
    href: "/admin/users",
    surface: { mode: "control_plane", controlPlanePath: "/admin/tenants" },
    controlPlanePath: "/admin/tenants",
  },
  {
    id: "roles",
    label: "Roles",
    href: "/admin/roles",
    surface: { mode: "planned", reason: "Roles admin is not bound to the control plane in this release." },
    controlPlanePath: null,
  },
  {
    id: "permissions",
    label: "Permissions",
    href: "/admin/permissions",
    surface: {
      mode: "planned",
      reason: "Permissions admin is not bound to the control plane in this release.",
    },
    controlPlanePath: null,
  },
  {
    id: "audit",
    label: "Audit",
    href: "/admin/audit",
    surface: { mode: "planned", reason: "Audit log is not bound to the control plane in this release." },
    controlPlanePath: null,
  },
  {
    id: "billing",
    label: "Billing",
    href: "/admin/billing",
    surface: { mode: "planned", reason: "Billing is not bound to the control plane in this release." },
    controlPlanePath: null,
  },
  {
    id: "deployments",
    label: "Deployments",
    href: "/admin/deployments",
    surface: {
      mode: "planned",
      reason: "Deployments are not bound to the control plane in this release.",
    },
    controlPlanePath: null,
  },
  {
    id: "api-keys",
    label: "API Keys",
    href: "/admin/api-keys",
    surface: { mode: "planned", reason: "API keys are not bound to the control plane in this release." },
    controlPlanePath: null,
  },
  {
    id: "security",
    label: "Security",
    href: "/admin/security",
    surface: { mode: "planned", reason: "Security settings are not bound in this release." },
    controlPlanePath: null,
  },
  {
    id: "admin-console",
    label: "Admin",
    href: "/admin",
    surface: { mode: "planned", reason: "Admin console defers to Administration subsections." },
    controlPlanePath: null,
  },
  {
    id: "paywall",
    label: "Paywall",
    href: "/admin/paywall",
    surface: { mode: "control_plane", controlPlanePath: "/settings" },
    controlPlanePath: "/settings",
  },
] as const;

export type CommonNavGroup = "home" | "my-work" | "communications" | "personal";

export type CommonNavItem = {
  id: string;
  label: string;
  href: string;
  group: CommonNavGroup;
};

/** Same Home / My Work / Communications / Personal items on every subdomain. */
export const COMMON_NAV_ITEMS: readonly CommonNavItem[] = [
  { id: "home", label: "Home", href: "/workspace/home", group: "home" },
  { id: "inbox", label: "Inbox", href: "/workspace/inbox", group: "my-work" },
  { id: "tasks", label: "Tasks", href: "/workspace/tasks", group: "my-work" },
  { id: "queue", label: "My Queue", href: "/workspace/queue", group: "my-work" },
  { id: "approvals", label: "Approvals", href: "/workspace/approvals", group: "my-work" },
  { id: "notifications", label: "Notifications", href: "/workspace/notifications", group: "my-work" },
  { id: "recent-work", label: "Recent Work", href: "/workspace/recent-work", group: "my-work" },
  { id: "favorites", label: "Favorites", href: "/workspace/favorites", group: "my-work" },
  {
    id: "activity-feed",
    label: "Activity Feed",
    href: "/workspace/communications/activity",
    group: "communications",
  },
  { id: "email", label: "Email", href: "/workspace/communications/email", group: "communications" },
  {
    id: "calendar",
    label: "Calendar",
    href: "/workspace/communications/calendar",
    group: "communications",
  },
  {
    id: "meetings",
    label: "Meetings",
    href: "/workspace/communications/meetings",
    group: "communications",
  },
  { id: "chat", label: "Chat", href: "/workspace/communications/chat", group: "communications" },
  { id: "calls", label: "Calls", href: "/workspace/communications/calls", group: "communications" },
  {
    id: "documents-shared",
    label: "Shared Documents",
    href: "/workspace/communications/documents",
    group: "communications",
  },
  { id: "notes", label: "Notes", href: "/workspace/personal/notes", group: "personal" },
  {
    id: "knowledge-base",
    label: "Knowledge Base",
    href: "/workspace/personal/knowledge",
    group: "personal",
  },
  {
    id: "brainstorming",
    label: "Brainstorming Sessions",
    href: "/workspace/personal/brainstorming",
    group: "personal",
  },
  { id: "my-activity", label: "Activity", href: "/workspace/personal/activity", group: "personal" },
] as const;

export function assertSidebarNavMatchesGrammar(): void {
  const platformLabels = PLATFORM_NAV_ITEMS.map((i) => i.label);
  const adminLabels = ADMINISTRATION_NAV_ITEMS.map((i) => i.label);
  if (platformLabels.join("|") !== PLATFORM_CHILDREN.join("|")) {
    throw new Error(
      `PLATFORM_NAV_ITEMS labels drift from PLATFORM_CHILDREN: ${platformLabels.join(", ")}`
    );
  }
  if (adminLabels.join("|") !== ADMINISTRATION_CHILDREN.join("|")) {
    throw new Error(
      `ADMINISTRATION_NAV_ITEMS labels drift from ADMINISTRATION_CHILDREN: ${adminLabels.join(", ")}`
    );
  }
  const byGroup = {
    "my-work": COMMON_NAV_ITEMS.filter((item) => item.group === "my-work").map((item) => item.label),
    communications: COMMON_NAV_ITEMS.filter((item) => item.group === "communications").map(
      (item) => item.label
    ),
    personal: COMMON_NAV_ITEMS.filter((item) => item.group === "personal").map((item) => item.label),
  };
  if (byGroup["my-work"].join("|") !== MY_WORK_CHILDREN.join("|")) {
    throw new Error("COMMON_NAV_ITEMS My Work labels drift from MY_WORK_CHILDREN");
  }
  if (byGroup.communications.join("|") !== COMMUNICATIONS_CHILDREN.join("|")) {
    throw new Error("COMMON_NAV_ITEMS Communications labels drift from COMMUNICATIONS_CHILDREN");
  }
  if (byGroup.personal.join("|") !== PERSONAL_CHILDREN.join("|")) {
    throw new Error("COMMON_NAV_ITEMS Personal labels drift from PERSONAL_CHILDREN");
  }
}

export { PLATFORM_SURFACE_BY_ID };
