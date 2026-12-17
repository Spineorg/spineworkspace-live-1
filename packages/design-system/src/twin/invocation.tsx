"use client";

import { Sparkles, UserCheck } from "lucide-react";
import { cn } from "../lib/utils";

/**
 * Twin layer — Invocation.
 * The ONLY sanctioned way Twin enters a surface: contextual "Ask your Twin"
 * / "Assign your Twin" controls placed inside the work context.
 * Per ARCHITECTURE_LOCK Twin Law, Twin is never a standing panel or column.
 */

export function TwinInvocation({
  onAsk,
  onAssign,
  contextLabel,
  className,
}: {
  onAsk?: () => void;
  onAssign?: () => void;
  contextLabel?: string;
  className?: string;
}) {
  const label = contextLabel ? ` about ${contextLabel}` : "";
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {onAsk ? (
        <button
          type="button"
          onClick={onAsk}
          aria-label={`Ask your Twin${label}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/50 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          Ask your Twin
        </button>
      ) : null}
      {onAssign ? (
        <button
          type="button"
          onClick={onAssign}
          aria-label={`Assign your Twin${label}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UserCheck className="h-3.5 w-3.5" aria-hidden />
          Assign your Twin
        </button>
      ) : null}
    </div>
  );
}

export function TwinMark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Twin"
      title="Your Twin"
      className={cn(
        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary",
        className
      )}
    >
      <Sparkles className="h-3 w-3" aria-hidden />
    </span>
  );
}
