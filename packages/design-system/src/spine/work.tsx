import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { StatusPill, type StatusTone } from "../core/status";

/**
 * Spine layer — Work primitives.
 * Work is the primary coordination unit (tasks are components of Work).
 * Allocation (human / twin / agent / system) is rendered explicitly.
 */

export type WorkAllocation = "human" | "twin" | "agent" | "system" | "shared";

export type WorkState = "open" | "in-progress" | "blocked" | "in-review" | "done";

const stateTone: Record<WorkState, StatusTone> = {
  open: "neutral",
  "in-progress": "info",
  blocked: "danger",
  "in-review": "warning",
  done: "success",
};

const allocationLabel: Record<WorkAllocation, string> = {
  human: "Human",
  twin: "Twin",
  agent: "Agent",
  system: "System",
  shared: "Human + AI",
};

const allocationCls: Record<WorkAllocation, string> = {
  human: "border-border bg-muted text-muted-foreground",
  twin: "border-primary/40 bg-primary/10 text-primary",
  agent: "border-info/40 bg-info/10 text-info",
  system: "border-border bg-muted text-muted-foreground",
  shared: "border-primary/40 bg-primary/10 text-primary",
};

export function WorkItem({
  title,
  state = "open",
  allocation,
  due,
  children,
  className,
}: {
  title: string;
  state?: WorkState;
  allocation?: WorkAllocation;
  due?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border px-3 py-2",
        className
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{title}</p>
        {children ? <div className="text-xs text-muted-foreground">{children}</div> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {due ? <span className="font-mono text-[11px] text-muted-foreground">{due}</span> : null}
        {allocation ? (
          <span
            className={cn(
              "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider",
              allocationCls[allocation]
            )}
          >
            {allocationLabel[allocation]}
          </span>
        ) : null}
        <StatusPill tone={stateTone[state]}>{state.replace(/-/g, " ")}</StatusPill>
      </div>
    </div>
  );
}

export function WorkList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)} role="list">
      {children}
    </div>
  );
}
