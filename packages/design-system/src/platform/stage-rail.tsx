import { cn } from "../lib/utils";
import { StatusDot, type StatusTone } from "../core/status";

export type StageState = "healthy" | "degraded" | "failed" | "idle" | "unbound";

export interface RailStage {
  id: string;
  label: string;
  state: StageState;
  /** Short metric shown under the label, e.g. "12 runs · 2m ago". */
  detail?: string;
}

const stateTone: Record<StageState, StatusTone> = {
  healthy: "success",
  degraded: "warning",
  failed: "danger",
  idle: "neutral",
  unbound: "neutral",
};

/**
 * Horizontal pipeline stage rail. Stages are illustrative labels bound to the
 * established pipeline contracts; the rail shows health, freshness and
 * failures — it is not a flow builder.
 */
export function StageRail({ stages, className }: { stages: RailStage[]; className?: string }) {
  return (
    <ol
      className={cn("flex w-full items-stretch gap-1 overflow-x-auto", className)}
      aria-label="Pipeline stages"
    >
      {stages.map((stage, i) => (
        <li key={stage.id} className="flex min-w-[120px] flex-1 items-stretch">
          <div
            className={cn(
              "flex flex-1 flex-col gap-1 rounded-md border px-3 py-2",
              stage.state === "unbound"
                ? "border-dashed border-border bg-transparent"
                : "border-border bg-card"
            )}
          >
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
              <StatusDot tone={stateTone[stage.state]} />
              <span className="truncate text-xs font-medium text-foreground">{stage.label}</span>
            </div>
            <span className="truncate text-[11px] text-muted-foreground">
              {stage.state === "unbound" ? "not connected" : (stage.detail ?? stage.state)}
            </span>
          </div>
          {i < stages.length - 1 ? (
            <span aria-hidden className="flex items-center px-0.5 text-border">
              ›
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
