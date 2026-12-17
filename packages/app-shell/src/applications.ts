/**
 * The four customer applications that share one shell (ADR-2026-12-02-02). Marketing, Documentation and
 * Platform Admin use their own shells. Order is the order of the application switcher.
 */
export const SHELL_APPLICATIONS = [
  { id: "human-workbench", label: "Human Workbench" },
  { id: "agentic-home", label: "Agentic Home" },
  { id: "spine-fabric", label: "Spine Fabric" },
  { id: "platform-console", label: "Platform Console" },
] as const;

export type ShellApplicationId = (typeof SHELL_APPLICATIONS)[number]["id"];

/**
 * Where each application opens. The host application passes its own configured origins; an application
 * with no address (not deployed, not configured) is shown but not linked.
 */
export type ShellApplicationHrefs = Partial<Record<ShellApplicationId, string | null>>;

export interface ShellDestination {
  id: ShellApplicationId;
  label: string;
  href: string | null;
  current: boolean;
}

export function shellDestinations(current: ShellApplicationId, hrefs: ShellApplicationHrefs): ShellDestination[] {
  return SHELL_APPLICATIONS.map(({ id, label }) => ({
    id,
    label,
    href: hrefs[id] ?? null,
    current: id === current,
  }));
}

export function applicationLabel(id: ShellApplicationId): string {
  return SHELL_APPLICATIONS.find((app) => app.id === id)?.label ?? id;
}
