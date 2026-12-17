import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "../lib/utils";
import { IconButton } from "./banner";

/** Field label on console centers. Same size and tracking as the page eyebrow. */
export const consoleFieldLabelClass =
  "text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";

/**
 * Right-rail detail inspector. Every platform object exposes the same seven
 * sections: identity, owner, configuration version, effective permissions,
 * operational state, evidence, actions. Pass only the sections that apply;
 * order is fixed so users learn one layout.
 */
export function Inspector({
  title,
  subtitle,
  badge,
  onClose,
  children,
  footer,
  className,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <aside
      aria-label={`${title} details`}
      className={cn(
        "flex h-full w-full flex-col border-l border-border bg-card text-card-foreground",
        className
      )}
    >
      <header className="flex items-start gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold leading-6">{title}</h2>
            {badge}
          </div>
          {subtitle ? (
            <p className="truncate font-mono text-[11px] leading-4 text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {onClose ? (
          <IconButton label="Close inspector" onClick={onClose} className="-mr-1 -mt-0.5 h-7 w-7">
            <X className="h-3.5 w-3.5" aria-hidden />
          </IconButton>
        ) : null}
      </header>
      <div className="flex-1 overflow-y-auto">{children}</div>
      {footer ? <footer className="border-t border-border px-4 py-3">{footer}</footer> : null}
    </aside>
  );
}

export type InspectorSectionKind =
  | "identity"
  | "owner"
  | "configuration"
  | "permissions"
  | "state"
  | "evidence"
  | "actions";

const sectionLabel: Record<InspectorSectionKind, string> = {
  identity: "Identity",
  owner: "Owner",
  configuration: "Configuration version",
  permissions: "Effective permissions",
  state: "Operational state",
  evidence: "Evidence",
  actions: "Actions",
};

export function InspectorSection({
  kind,
  title,
  children,
  className,
}: {
  kind: InspectorSectionKind;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-b border-border px-4 py-3 last:border-b-0", className)}>
      <h3 className={cn("mb-2", consoleFieldLabelClass)}>
        {title ?? sectionLabel[kind]}
      </h3>
      {children}
    </section>
  );
}

/** Label/value pair used inside inspector sections. */
export function InspectorField({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0 py-3 first:pt-0 last:pb-0">
      <dt className={consoleFieldLabelClass}>{label}</dt>
      <dd
        className={
          mono
            ? "mt-1 break-all font-mono text-sm leading-6 text-foreground"
            : "mt-1 break-words text-sm leading-6 font-medium text-foreground"
        }
      >
        {value}
      </dd>
    </div>
  );
}

export function InspectorFields({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-border/60">{children}</dl>;
}
