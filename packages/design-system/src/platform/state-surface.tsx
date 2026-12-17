import type { ReactNode } from "react";
import { Link2Off, LockKeyhole, AlertOctagon, Inbox } from "lucide-react";
import { cn } from "../lib/utils";
import type { OperationalState } from "./operational-state";
import { SourceStamp } from "./source-stamp";

/**
 * Renders the correct UI for each operational state. `ok` and `stale` call
 * `children(data, stale)`; every other state renders its own truthful, actionable
 * message. Never renders a number for `unbound`, `denied` or `error`.
 */
export function StateSurface<T>({
  state,
  children,
  compact = false,
  bindAction,
  retryAction,
  className,
}: {
  state: OperationalState<T>;
  children: (data: T, stale: boolean) => ReactNode;
  compact?: boolean;
  /** Rendered for `unbound` — the one action that binds a source. */
  bindAction?: ReactNode;
  /** Rendered for `error`. */
  retryAction?: ReactNode;
  className?: string;
}) {
  switch (state.kind) {
    case "ok":
      return <>{children(state.data, false)}</>;
    case "stale":
      return <>{children(state.data, true)}</>;
    case "zero":
      return (
        <StateMessage
          compact={compact}
          icon={Inbox}
          tone="neutral"
          title="No records yet"
          description="The source is bound and the query ran. Nothing has been recorded."
          footer={<SourceStamp source={state.source} />}
          className={className}
        />
      );
    case "unbound":
      return (
        <StateMessage
          compact={compact}
          icon={Link2Off}
          tone="dashed"
          title="Not connected"
          description={
            state.bindHint ?? `No live source is bound to ${state.surface}. No value is shown.`
          }
          action={bindAction}
          className={className}
        />
      );
    case "denied":
      return (
        <StateMessage
          compact={compact}
          icon={LockKeyhole}
          tone="warning"
          title="No access"
          description={
            state.requiredPermission
              ? `Requires ${state.requiredPermission}.`
              : "The authorized contract denied this request."
          }
          footer={<SourceStamp source={state.source} />}
          className={className}
        />
      );
    case "error":
      return (
        <StateMessage
          compact={compact}
          icon={AlertOctagon}
          tone="destructive"
          title={`${state.dependency} failed`}
          description={state.message}
          action={retryAction}
          footer={<SourceStamp source={state.source} />}
          className={className}
        />
      );
  }
}

const toneCls = {
  neutral: "border-border bg-card text-foreground",
  dashed: "border-dashed border-border bg-transparent text-muted-foreground",
  warning: "border-warning/40 bg-warning/5 text-foreground",
  destructive: "border-destructive/40 bg-destructive/5 text-foreground",
} as const;

function StateMessage({
  icon: Icon,
  tone,
  title,
  description,
  action,
  footer,
  compact,
  className,
}: {
  icon: typeof Inbox;
  tone: keyof typeof toneCls;
  title: string;
  description: string;
  action?: ReactNode;
  footer?: ReactNode;
  compact: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border",
        compact ? "px-3 py-2.5" : "px-4 py-4",
        toneCls[tone],
        className
      )}
    >
      <div className="flex items-center gap-2">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <p className={cn("font-medium", compact ? "text-xs" : "text-sm leading-6")}>{title}</p>
      </div>
      <p className={cn("text-muted-foreground", compact ? "text-[11px] leading-4" : "text-sm leading-6")}>
        {description}
      </p>
      {action ? <div className="mt-1">{action}</div> : null}
      {footer ? <div className="mt-0.5">{footer}</div> : null}
    </div>
  );
}
