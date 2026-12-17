import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { StatusDot, type StatusTone } from "../core/status";

/**
 * Spine layer — KPI primitive.
 * A named business measurement with value, delta and target.
 */

export function KPI({
  label,
  value,
  delta,
  target,
  tone = "neutral",
  hint,
  className,
}: {
  label: string;
  value: string;
  delta?: string;
  target?: string;
  tone?: StatusTone;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border bg-card px-4 py-3 shadow-sm", className)}>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <StatusDot tone={tone} />
        {label}
      </p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-xl font-semibold tracking-tight text-foreground">{value}</span>
        {delta ? (
          <span
            className={cn(
              "font-mono text-xs",
              tone === "success" && "text-success",
              tone === "danger" && "text-destructive",
              tone === "warning" && "text-warning",
              (tone === "info" || tone === "neutral") && "text-muted-foreground"
            )}
          >
            {delta}
          </span>
        ) : null}
      </div>
      {target ? (
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">target {target}</p>
      ) : null}
      {hint ? <div className="mt-1 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export function KPIGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-4", className)}>{children}</div>
  );
}
