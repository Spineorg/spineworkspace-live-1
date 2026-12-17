import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { StatusDot, type StatusTone } from "../core/status";

/**
 * Spine layer — Event primitives.
 * A dated business event. Event feeds make re-ingestion visible:
 * what changed, when, and from which source.
 */

export interface EventItemProps {
  title: string;
  timestamp: string;
  source?: string;
  tone?: StatusTone;
  children?: ReactNode;
  className?: string;
}

export function EventItem({
  title,
  timestamp,
  source,
  tone = "neutral",
  children,
  className,
}: EventItemProps) {
  return (
    <div className={cn("flex gap-3", className)}>
      <span className="mt-2 flex flex-col items-center">
        <StatusDot tone={tone} />
        <span className="mt-1 w-px flex-1 bg-border" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 pb-4">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <time className="font-mono text-[11px] text-muted-foreground">{timestamp}</time>
          {source ? (
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
              · {source}
            </span>
          ) : null}
        </div>
        {children ? <div className="mt-1 text-sm text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}

export function EventTimeline({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flow-root", className)} role="list">
      {children}
    </div>
  );
}
