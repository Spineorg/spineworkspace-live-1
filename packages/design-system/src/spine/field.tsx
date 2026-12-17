import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/**
 * Spine layer — Field primitive.
 * A labeled factual field: label (muted) + value (primary, mono for data).
 */

export function Field({
  label,
  value,
  mono = false,
  className,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", className)}>
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span
        className={cn(
          "truncate text-sm font-medium text-foreground",
          mono && "font-mono text-[13px]"
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function FieldGroup({
  children,
  columns = 1,
  className,
}: {
  children: ReactNode;
  columns?: 1 | 2 | 3;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "gap-x-6 gap-y-2.5",
        columns === 1 && "grid grid-cols-1",
        columns === 2 && "grid sm:grid-cols-2",
        columns === 3 && "grid sm:grid-cols-3",
        className
      )}
    >
      {children}
    </div>
  );
}
