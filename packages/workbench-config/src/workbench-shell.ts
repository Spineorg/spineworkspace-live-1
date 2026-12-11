/**
 * Workbench Shell — the single canonical definition of the stable
 * SpineWorkspace shell (product topology, 2026-10-06).
 *
 *   Home
 *   My Work         Inbox, Tasks, My Queue, Approvals, Notifications, Recent Work, Favorites
 *   Communications  Activity Feed, Email, Calendar, Meetings, Chat, Calls, Shared Documents
 *   Personal        Notes, Knowledge Base, Brainstorming Sessions, Activity
 *   Work            adaptive — Base Work + domain package + role/department +
 *                   industry + connectors + tenant config + active Work
 *   Platform        Ecosystem / Spine / Runtime sections
 *   Administration  Organization / Controls sections
 *
 * Every group except Work is identical on every domain host. A hostname only
 * requests a Work projection; it never adds, removes or authorizes shell
 * groups. Consumers:
 *   - apps/web sidebar (`components/shell/ia-sidebar.tsx`)
 *   - Gateway Base Workbench marker + `GET /api/v1/entry` (`universal-entry.ts`)
 *
 * Items whose surface is not built yet carry `status: "planned"` and must
 * render as a valid inactive/empty state — never an error or a dead link.
 */

import type { PlatformSurfaceBinding } from "@spineworkspace/contracts";
import {
  ADMINISTRATION_SECTIONS,
  FIXED_SIDEBAR_GRAMMAR,
  PLATFORM_SECTIONS,
} from "./domain-estate";
import {
  ADMINISTRATION_NAV_ITEMS,
  COMMON_NAV_ITEMS,
  PLATFORM_NAV_ITEMS,
  type CommonNavGroup,
} from "./sidebar-nav";

export const WORKBENCH_SHELL_VERSION = "workbench-shell.v1";

export type ShellGroupId =
  | "home"
  | "my-work"
  | "communications"
  | "personal"
  | "work"
  | "platform"
  | "administration";

/** `available`: routed surface (renders live data or a valid empty state). `planned`: not built — render inactive. */
export type ShellItemStatus = "available" | "planned";

export interface ShellItem {
  id: string;
  label: string;
  /** Same-origin path in the common shell (`apps/web`). */
  href: string;
  status: ShellItemStatus;
  /** Owning control-plane path (apps/platform) when one exists. */
  controlPlanePath?: string | null;
  /** Declarative Platform surface; apps/web resolves runtime href. */
  surface?: PlatformSurfaceBinding;
}

export interface ShellSection {
  id: string;
  label: string;
  itemIds: readonly string[];
}

export interface ShellGroup {
  id: ShellGroupId;
  label: string;
  /** Only Work adapts per projection; every other group is fixed. */
  adaptive: boolean;
  items: readonly ShellItem[];
  sections?: readonly ShellSection[];
}

function commonItems(group: CommonNavGroup): ShellItem[] {
  return COMMON_NAV_ITEMS.filter((item) => item.group === group).map((item) => ({
    id: item.id,
    label: item.label,
    href: item.href,
    status: "available" as const,
  }));
}

/**
 * Base Work — what the Work group shows before (or without) any domain
 * package: the Base Workbench "my-work" view provisioned for every workspace
 * at onboarding (universal entry). Domain packages extend this list.
 */
export const BASE_WORK_ITEMS: readonly ShellItem[] = [
  { id: "all-work", label: "All Work", href: "/workspace/my-work", status: "available" },
] as const;

export const WORKBENCH_SHELL: readonly ShellGroup[] = [
  { id: "home", label: "Home", adaptive: false, items: commonItems("home") },
  { id: "my-work", label: "My Work", adaptive: false, items: commonItems("my-work") },
  { id: "communications", label: "Communications", adaptive: false, items: commonItems("communications") },
  { id: "personal", label: "Personal", adaptive: false, items: commonItems("personal") },
  { id: "work", label: "Work", adaptive: true, items: BASE_WORK_ITEMS },
  {
    id: "platform",
    label: "Platform",
    adaptive: false,
    items: PLATFORM_NAV_ITEMS.map((item) => ({
      id: item.id,
      label: item.label,
      href: item.href,
      status: item.surface.mode === "planned" ? ("planned" as const) : ("available" as const),
      controlPlanePath: item.controlPlanePath,
      surface: item.surface,
    })),
    sections: PLATFORM_SECTIONS.map((s) => ({ id: s.id, label: s.label, itemIds: [...s.itemIds] })),
  },
  {
    id: "administration",
    label: "Administration",
    adaptive: false,
    items: ADMINISTRATION_NAV_ITEMS.map((item) => ({
      id: item.id,
      label: item.label,
      href: item.href,
      status: "available" as const,
      controlPlanePath: item.controlPlanePath,
    })),
    sections: ADMINISTRATION_SECTIONS.map((s) => ({ id: s.id, label: s.label, itemIds: [...s.itemIds] })),
  },
];

export function getShellGroup(id: ShellGroupId): ShellGroup {
  const group = WORKBENCH_SHELL.find((g) => g.id === id);
  if (!group) throw new Error(`Unknown shell group: ${id}`);
  return group;
}

/**
 * Resolve the shell for one session. Only the Work group's items change;
 * `workItems` defaults to Base Work (universal entry: a new user gets the
 * full shell with Work showing base items, never an empty sidebar).
 */
export function resolveWorkbenchShell(workItems?: readonly ShellItem[]): ShellGroup[] {
  return WORKBENCH_SHELL.map((group) =>
    group.id === "work"
      ? { ...group, items: workItems && workItems.length > 0 ? [...workItems] : [...BASE_WORK_ITEMS] }
      : group
  );
}

/** Compact, JSON-safe shell manifest (Gateway entry response + workspace marker). */
export interface WorkbenchShellManifest {
  version: typeof WORKBENCH_SHELL_VERSION;
  groups: Array<{
    id: ShellGroupId;
    label: string;
    adaptive: boolean;
    items: Array<{ id: string; label: string; href: string; status: ShellItemStatus }>;
  }>;
}

export function workbenchShellManifest(workItems?: readonly ShellItem[]): WorkbenchShellManifest {
  return {
    version: WORKBENCH_SHELL_VERSION,
    groups: resolveWorkbenchShell(workItems).map((group) => ({
      id: group.id,
      label: group.label,
      adaptive: group.adaptive,
      items: group.items.map(({ id, label, href, status }) => ({ id, label, href, status })),
    })),
  };
}

/** Flat `<group>.<item>` module ids, stable order (legacy `modules` field). */
export function workbenchShellModuleIds(workItems?: readonly ShellItem[]): string[] {
  return resolveWorkbenchShell(workItems).flatMap((group) =>
    group.items.map((item) => `${group.id}.${item.id}`)
  );
}

/** Throws when the typed shell drifts from the fixed grammar or has broken items. */
export function assertWorkbenchShellIntegrity(): void {
  const labels = WORKBENCH_SHELL.map((g) => g.label);
  if (labels.join("|") !== FIXED_SIDEBAR_GRAMMAR.join("|")) {
    throw new Error(`WORKBENCH_SHELL groups drift from FIXED_SIDEBAR_GRAMMAR: ${labels.join(", ")}`);
  }
  const seen = new Set<string>();
  for (const group of WORKBENCH_SHELL) {
    for (const item of group.items) {
      const key = `${group.id}.${item.id}`;
      if (seen.has(key)) throw new Error(`Duplicate shell item ${key}`);
      seen.add(key);
      if (!item.href.startsWith("/")) throw new Error(`Shell item ${key} has non-local href`);
    }
    for (const section of group.sections ?? []) {
      for (const itemId of section.itemIds) {
        if (!group.items.some((item) => item.id === itemId)) {
          throw new Error(`Section ${group.id}/${section.id} references unknown item ${itemId}`);
        }
      }
    }
    if (group.sections) {
      const sectioned = new Set(group.sections.flatMap((s) => s.itemIds));
      const orphan = group.items.find((item) => !sectioned.has(item.id));
      if (orphan) throw new Error(`Shell item ${group.id}.${orphan.id} is not in any section`);
    }
  }
}
