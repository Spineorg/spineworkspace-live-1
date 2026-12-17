import type { ReactNode } from "react";

import { applicationLabel, shellDestinations, type ShellApplicationHrefs, type ShellApplicationId } from "./applications";
import { GATEWAY_LABELS, SIGNED_OUT_STATUS, type ShellContext, type ShellStatus } from "./context";

/**
 * The shared customer application shell (ADR-2026-12-02-02, Pure Platform plan step 5).
 *
 * Structure follows the UX Pilot designs of record: WB-SHELL-001 "Shared Workbench Shell" (top bar, context
 * bar, sidebar and stage, status bar) and PLT-HOME-003 "Platform Console — Application Overview" (application
 * label, environment and Gateway status, search, approvals). Colours, type and radii come only from the
 * design-system tokens of the `workspace` appearance; the shell holds no data of its own and reads no session.
 * Everything it shows comes from the host application's props; without a verified context it shows the
 * signed-out state.
 */

export interface ShellNavItem {
  href: string;
  label: string;
  current?: boolean;
}

export interface ShellNavGroup {
  label: string;
  items: ShellNavItem[];
}

export interface ShellLinkCount {
  href: string;
  /** Pending count as the host verified it; omitted when unknown, never guessed. */
  count?: number;
}

export interface AppShellProps {
  application: ShellApplicationId;
  applicationHrefs: ShellApplicationHrefs;
  /** Verified context from One Auth and One Access, or null when there is no verified session. */
  context: ShellContext | null;
  status?: ShellStatus;
  navigation?: ShellNavGroup[];
  /** "ink" is the navy sidebar of the Human Workbench and Agentic Home designs; "light" is the Console's. */
  sidebarTone?: "ink" | "light";
  /** A GET form target for search; the search box is shown only when the host has somewhere to send it. */
  searchAction?: string;
  searchPlaceholder?: string;
  approvals?: ShellLinkCount;
  notifications?: ShellLinkCount;
  /** Application / Canvas mode switch of the Human Workbench design. */
  mode?: { current: "application" | "canvas"; applicationHref: string; canvasHref: string };
  signInHref?: string;
  profileHref?: string;
  homeHref?: string;
  breadcrumbs?: { label: string; href?: string }[];
  children: ReactNode;
}

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

function countLabel(name: string, count: number | undefined): string {
  return count === undefined ? name : `${name}, ${count} pending`;
}

export function AppShell(props: AppShellProps) {
  const {
    application,
    applicationHrefs,
    context,
    navigation,
    sidebarTone = "light",
    searchAction,
    searchPlaceholder = "Search authorized context",
    approvals,
    notifications,
    mode,
    signInHref,
    profileHref,
    homeHref = "/",
    breadcrumbs,
    children,
  } = props;
  const status = props.status ?? (context ? undefined : SIGNED_OUT_STATUS);
  const destinations = shellDestinations(application, applicationHrefs);
  const appName = applicationLabel(application);
  const ink = sidebarTone === "ink";

  return (
    <div data-iw-appearance="workspace" data-shell-application={application} className="flex min-h-dvh flex-col bg-background font-sans text-foreground">
      <a href="#shell-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:text-link">
        Skip to content
      </a>

      <header className="flex items-center gap-3 border-b border-border bg-card px-4 py-2.5">
        <a href={homeHref} className="flex shrink-0 items-center gap-2 border-r border-border pr-3" aria-label={`Spine Workspace, ${appName} home`}>
          <span aria-hidden="true" className="inline-flex size-7 items-center justify-center rounded-md bg-shell text-xs font-semibold text-shell-foreground">S</span>
          <span className="text-sm font-semibold text-foreground">Spine</span>
        </a>

        <nav aria-label="Applications" className="shrink-0">
          <ul className="flex items-center gap-1">
            {destinations.map((destination) => (
              <li key={destination.id}>
                {destination.href ? (
                  <a
                    href={destination.href}
                    aria-current={destination.current ? "page" : undefined}
                    className={cx(
                      "block rounded-md px-2.5 py-1.5 text-sm",
                      destination.current ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {destination.label}
                  </a>
                ) : (
                  <span aria-disabled="true" title={`${destination.label} is not available yet`} className="block cursor-not-allowed rounded-md px-2.5 py-1.5 text-sm text-muted-foreground opacity-60">
                    {destination.label}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>

        {context ? (
          <div className="hidden shrink-0 items-center gap-2 xl:flex">
            <span className="rounded-md border border-border px-2.5 py-1.5 text-sm text-foreground">
              <span className="sr-only">Organization: </span>
              {context.organization.name}
            </span>
            <span className="rounded-md border border-border px-2.5 py-1.5 text-sm text-muted-foreground">
              <span className="sr-only">Workspace: </span>
              {context.workspace?.name ?? "Workspace"}
            </span>
          </div>
        ) : null}

        <div className="min-w-0 flex-1">
          {searchAction && context ? (
            <form role="search" action={searchAction} method="get">
              <label htmlFor="shell-search" className="sr-only">
                Search
              </label>
              <input
                id="shell-search"
                name="q"
                type="search"
                placeholder={searchPlaceholder}
                className="w-full rounded-md bg-muted px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </form>
          ) : null}
        </div>

        {mode ? (
          <nav aria-label="Mode" className="flex shrink-0 overflow-hidden rounded-md border border-border text-xs font-medium">
            <a href={mode.applicationHref} aria-current={mode.current === "application" ? "page" : undefined} className={cx("px-2.5 py-1.5", mode.current === "application" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground")}>
              Application
            </a>
            <a href={mode.canvasHref} aria-current={mode.current === "canvas" ? "page" : undefined} className={cx("px-2.5 py-1.5", mode.current === "canvas" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground")}>
              Canvas
            </a>
          </nav>
        ) : null}

        {context && approvals ? (
          <a href={approvals.href} aria-label={countLabel("Approvals", approvals.count)} className="shrink-0 px-2 py-1 text-xs font-medium text-link">
            Approvals
            {approvals.count !== undefined ? <span aria-hidden="true" className="ml-1 rounded-full bg-primary px-1.5 text-primary-foreground">{approvals.count}</span> : null}
          </a>
        ) : null}
        {context && notifications ? (
          <a href={notifications.href} aria-label={countLabel("Notifications", notifications.count)} className="shrink-0 px-2 py-1 text-xs font-medium text-link">
            Notifications
            {notifications.count !== undefined ? <span aria-hidden="true" className="ml-1 rounded-full bg-primary px-1.5 text-primary-foreground">{notifications.count}</span> : null}
          </a>
        ) : null}

        {context ? (
          profileHref ? (
            <a href={profileHref} aria-label={`Profile: ${context.user.name}`} className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-shell text-xs font-semibold text-shell-foreground">
              <span aria-hidden="true">{context.user.initials}</span>
            </a>
          ) : (
            <span role="img" aria-label={context.user.name} className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-shell text-xs font-semibold text-shell-foreground">
              <span aria-hidden="true">{context.user.initials}</span>
            </span>
          )
        ) : signInHref ? (
          <a href={signInHref} className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-[var(--iw-primary-hover)]">
            Sign in
          </a>
        ) : null}
      </header>

      <div role="region" aria-label="Context" className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-accent px-4 py-2 text-xs text-foreground">
        {context ? (
          <>
            <span><span className="text-muted-foreground">Organization</span> {context.organization.name}</span>
            <span><span className="text-muted-foreground">Workspace</span> {context.workspace?.name ?? "Not selected"}</span>
            <span><span className="text-muted-foreground">Domain</span> {context.domain?.name ?? "Not selected"}</span>
            <span><span className="text-muted-foreground">Role</span> {context.role ?? "Not resolved"}</span>
            {context.account ? (
              <span><span className="text-muted-foreground">Account</span> {context.account.name}</span>
            ) : (
              <span className="text-muted-foreground">An account appears when one is open</span>
            )}
          </>
        ) : (
          <span>Not signed in. Sign in through One Auth to load your organization, workspace and domain.</span>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {navigation && navigation.length ? (
          <aside className={cx("hidden w-64 shrink-0 flex-col gap-1 p-3 lg:flex", ink ? "bg-shell text-shell-foreground" : "border-r border-border bg-card")}>
            <nav aria-label={`${appName} navigation`}>
              {navigation.map((group, index) => (
                <div key={group.label}>
                  <p className={cx("px-2 pb-2 text-[11px] font-semibold uppercase tracking-wide", index === 0 ? "pt-1" : "pt-4", ink ? "text-shell-foreground/60" : "text-muted-foreground")}>
                    {group.label}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {group.items.map((item) => (
                      <li key={`${group.label}:${item.href}`}>
                        <a
                          href={item.href}
                          aria-current={item.current ? "page" : undefined}
                          className={cx(
                            "block rounded-md px-2.5 py-2 text-sm",
                            ink
                              ? item.current ? "bg-white/10 text-shell-foreground" : "text-shell-foreground/85 hover:bg-white/5"
                              : item.current ? "bg-accent font-medium text-link" : "text-foreground/80 hover:bg-muted"
                          )}
                        >
                          {item.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          </aside>
        ) : null}

        <main id="shell-main" className="flex min-w-0 flex-1 flex-col gap-4 bg-background p-6">
          {breadcrumbs && breadcrumbs.length ? (
            <nav aria-label="Breadcrumb" className="text-xs text-muted-foreground">
              <ol className="flex flex-wrap items-center gap-1">
                {breadcrumbs.map((crumb, index) => (
                  <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                    {index > 0 ? <span aria-hidden="true">/</span> : null}
                    {crumb.href ? <a href={crumb.href} className="text-link hover:underline">{crumb.label}</a> : <span aria-current="page">{crumb.label}</span>}
                  </li>
                ))}
              </ol>
            </nav>
          ) : null}
          {children}
        </main>
      </div>

      {status ? (
        <footer className="flex flex-wrap items-center gap-4 border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{GATEWAY_LABELS[status.gateway]}</span>
          {status.environment ? <span>{status.environment}</span> : null}
          {status.contractVersion ? <span>Contract {status.contractVersion}</span> : null}
          {(status.notes ?? []).map((note) => (
            <span key={note}>{note}</span>
          ))}
        </footer>
      ) : null}
    </div>
  );
}
