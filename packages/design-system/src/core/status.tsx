import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";
export type StatusContrast = "standard" | "aa";

const dotTone: Record<StatusTone, string> = {
  success: "bg-success-muted-foreground",
  warning: "bg-warning-muted-foreground",
  danger: "bg-danger-muted-foreground",
  info: "bg-info-muted-foreground",
  neutral: "bg-muted-foreground",
};
const pillSurface: Record<StatusTone, string> = {
  success: "border-success/40 bg-success-muted", warning: "border-warning/40 bg-warning-muted",
  danger: "border-destructive/40 bg-danger-muted", info: "border-info/40 bg-info-muted",
  neutral: "border-border bg-muted",
};
const pillText: Record<StatusContrast, Record<StatusTone, string>> = {
  standard: { success: "text-success-muted-foreground", warning: "text-warning-muted-foreground", danger: "text-danger-muted-foreground", info: "text-info-muted-foreground", neutral: "text-muted-foreground" },
  aa: { success: "text-success-text", warning: "text-warning-text", danger: "text-danger-text", info: "text-info-text", neutral: "text-muted-foreground" },
};

export function StatusDot({ tone = "neutral", className }: { tone?: StatusTone; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-2 w-2 shrink-0 rounded-full", dotTone[tone], className)} />;
}

/** `aa` uses contrast-safe badge text; `standard` preserves the established default. */
export function StatusPill({ tone = "neutral", contrast = "standard", children, className }: {
  tone?: StatusTone; contrast?: StatusContrast; children: ReactNode; className?: string;
}) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-5",
      pillSurface[tone], pillText[contrast][tone], className
    )}>
      <StatusDot tone={tone} />{children}
    </span>
  );
}
