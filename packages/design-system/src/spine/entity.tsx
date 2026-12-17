import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/**
 * Spine layer — Entity primitives.
 * Renders a business entity (customer, deal, person) with identity, health,
 * owner and slotted Context/Work sections so every surface composes the
 * same entity view the same way.
 */

export function EntityHeader({
  name,
  type,
  status,
  meta,
  actions,
  className,
}: {
  name: string;
  type?: string;
  status?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-lg font-semibold tracking-tight text-foreground">{name}</h2>
          {type ? (
            <span className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              {type}
            </span>
          ) : null}
          {status}
        </div>
        {meta ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {meta}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function EntityCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border bg-card text-card-foreground shadow-sm", className)}>
      {children}
    </section>
  );
}

export function ContextSection({
  title = "Context",
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("border-t px-4 py-3", className)}>
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </p>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

export function WorkSection({
  title = "Work",
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("border-t px-4 py-3", className)}>
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </p>
      <div className="space-y-2">{children}</div>
    </div>
  );
}
