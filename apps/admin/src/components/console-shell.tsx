import type { ReactNode } from "react";
import { Banner, PlatformBadge } from "@spineworkspace/design-system/primitives";
import type { OperatorActor } from "@spineworkspace/operator-auth/authority";
import { OPERATOR_ROLE_LABELS } from "@spineworkspace/operator-auth/roles";
import type { SupportAccessState } from "@spineworkspace/operator-auth/support-access";
import { SURFACE_GROUPS } from "@/lib/surfaces/registry";
import { ConsoleNav, ConsoleNavCompact, type NavGroup } from "./console-nav";

/**
 * Monitor is Admin's read-only section (ADR-2026-11-26-05): architecture notes,
 * the recorded estate and the screen catalog. Its pages read nothing live and
 * change nothing.
 */
export const MONITOR_NAV_GROUP: NavGroup = {
  group: "Monitor",
  items: [
    { id: "monitor-estate", path: "/monitor/estate", title: "Estate Hub" },
    { id: "monitor-architecture", path: "/monitor/architecture", title: "Architecture" },
    { id: "monitor-screens", path: "/monitor/screens", title: "Screen catalog" },
  ],
};

const NAV_GROUPS: NavGroup[] = [
  ...SURFACE_GROUPS.map((entry) => ({
    group: entry.group,
    items: entry.surfaces.map((surface) => ({
      id: surface.id,
      path: surface.path,
      title: surface.title,
    })),
  })),
  MONITOR_NAV_GROUP,
];

export function ConsoleShell({
  actor,
  support,
  children,
}: {
  actor: OperatorActor;
  support: SupportAccessState;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-card lg:flex">
        <div className="border-b border-border px-4 py-4">
          <p className="font-display text-[15px] font-semibold leading-tight tracking-tight text-foreground">
            Spine InnovTech
          </p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Platform Admin
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-4">
          <ConsoleNav groups={NAV_GROUPS} />
        </div>
        <div className="border-t border-border px-4 py-3">
          <p className="truncate text-xs font-medium text-foreground">
            {actor.name ?? actor.email ?? actor.userId}
          </p>
          <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
            {actor.userId}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <PlatformBadge tone="primary">{OPERATOR_ROLE_LABELS[actor.role]}</PlatformBadge>
            <PlatformBadge tone="neutral">{actor.method}</PlatformBadge>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 lg:px-6">
            <div className="flex items-center gap-2 lg:hidden">
              <span className="font-display text-sm font-semibold text-foreground">
                Spine InnovTech
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Console
              </span>
            </div>
            <div className="hidden items-center gap-2 lg:flex">
              <PlatformBadge tone="neutral">operator surface</PlatformBadge>
              <span className="text-xs text-muted-foreground">
                {actor.scopes.length} scopes · {actor.issuer}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <PlatformBadge tone={support.provisioned ? "info" : "warning"}>
                {support.provisioned
                  ? `${support.sessions.length} support grant${support.sessions.length === 1 ? "" : "s"}`
                  : "support store not provisioned"}
              </PlatformBadge>
            </div>
          </div>
          <div className="px-4 pb-2 lg:hidden">
            <ConsoleNavCompact groups={NAV_GROUPS} />
          </div>
        </header>

        {!support.provisioned ? (
          <div className="px-4 pt-4 lg:px-6">
            <Banner variant="warning" title="Support access is not provisioned">
              {support.detail} Operator support access defaults to metadata; content access needs a
              separate, tenant-scoped grant.
            </Banner>
          </div>
        ) : null}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
