"use client";

import type { ReactNode } from "react";
import { Boxes, ChevronDown, KeyRound, Sparkles } from "lucide-react";
import type { AccessContext, CrossAppUrls, HostClient } from "./context";

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function OneAccessMark({ className }: { className?: string }) {
  return (
    <span className={cx("flex items-center gap-2", className)}>
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <KeyRound className="h-4 w-4" aria-hidden />
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-sm font-semibold tracking-tight">One Access</span>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
          SpineWorkspace
        </span>
      </span>
    </span>
  );
}

function ContextSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ id: string; name: string }>;
  onChange: (id: string) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <span className="sr-only">{label}</span>
      <span className="relative">
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="appearance-none rounded-md border border-border bg-card py-1.5 pl-2.5 pr-7 text-xs font-medium text-foreground"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
      </span>
    </label>
  );
}

export function OneAccessHeader({
  context,
  hosts,
  urls,
  currentApp,
  onHostChange,
  actions,
}: {
  context: AccessContext;
  hosts: HostClient[];
  urls: CrossAppUrls;
  currentApp: "auth" | "activation" | "connector";
  onHostChange?: (hostId: string) => void;
  actions?: ReactNode;
}) {
  const apps = [
    { id: "auth" as const, name: "Auth", href: urls.auth, icon: KeyRound },
    {
      id: "activation" as const,
      name: "Activation",
      href: urls.activation,
      icon: Sparkles,
    },
    {
      id: "connector" as const,
      name: "Connector",
      href: urls.connector,
      icon: Boxes,
    },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
      <div className="flex h-14 items-center gap-4 px-4 lg:px-6">
        <a href={urls[currentApp]} className="shrink-0">
          <OneAccessMark />
        </a>

        <nav aria-label="One Access apps" className="hidden items-center gap-1 md:flex">
          {apps.map((app) => {
            const Icon = app.icon;
            const active = app.id === currentApp;
            return (
              <a
                key={app.id}
                href={app.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {app.name}
              </a>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <ContextSelect
            label="Host or client"
            value={context.host.id}
            options={hosts.map((h) => ({ id: h.id, name: h.name }))}
            onChange={(id) => onHostChange?.(id)}
          />
          <span className="hidden items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground lg:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
            {context.workspace.name} · {context.environment}
          </span>
          {actions}
        </div>
      </div>
    </header>
  );
}

export function PageHeader({
  title,
  description,
  breadcrumb,
  actions,
  icon,
  variant = "default",
}: {
  title: string;
  description?: string;
  breadcrumb?: ReactNode;
  actions?: ReactNode;
  /** Shown in a tile beside the title in the enterprise variant. Decorative. */
  icon?: ReactNode;
  /**
   * `enterprise` is the Figma Make page title (SpineInnovTech/DesignSystem `PageTitle`):
   * a card band with an icon tile, a muted eyebrow and a compact title. Surfaces on the
   * enterprise appearance use it; everything else keeps `default`.
   */
  variant?: "default" | "enterprise";
}) {
  if (variant === "enterprise") {
    return (
      <div data-slot="page-header" className="flex flex-wrap items-center justify-between gap-5 border-b border-border bg-card px-5 py-4 shadow-sm lg:px-7">
        <div className="flex min-w-0 items-start gap-4">
          {icon ? (
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary [&_svg]:size-5" aria-hidden="true">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0">
            {breadcrumb ? (
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{breadcrumb}</div>
            ) : null}
            <h1 className="mt-1 font-display text-xl font-semibold tracking-tight text-foreground">{title}</h1>
            {description ? (
              <p className="mt-1 max-w-2xl text-pretty text-xs leading-5 text-muted-foreground">{description}</p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    );
  }
  return (
    <div className="border-b border-border bg-background">
      <div className="px-4 py-5 lg:px-6">
        {breadcrumb ? (
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-link">
            {breadcrumb}
          </div>
        ) : null}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="font-display text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {title}
            </h1>
            {description ? (
              <p className="mt-2 max-w-2xl text-pretty text-sm leading-6 text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      </div>
    </div>
  );
}
