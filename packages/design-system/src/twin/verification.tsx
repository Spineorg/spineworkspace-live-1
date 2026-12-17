import type { ReactNode } from "react";
import { CheckCircle2, CircleDashed, FileCheck2, XCircle } from "lucide-react";
import { cn } from "../lib/utils";

/**
 * Twin layer — Verification receipt.
 * Execution success is not business completion. Every consequential action
 * exposes its receipt state: executed → verified → reconciled, with lineage.
 */

export type ReceiptState = "executed" | "verified" | "reconciled" | "failed";

const stateMeta: Record<
  ReceiptState,
  { label: string; icon: typeof CheckCircle2; cls: string; text: string }
> = {
  executed: {
    label: "Executed",
    icon: CircleDashed,
    cls: "border-info/40 bg-info/10 text-info",
    text: "text-info",
  },
  verified: {
    label: "Verified",
    icon: FileCheck2,
    cls: "border-primary/40 bg-primary/10 text-primary",
    text: "text-primary",
  },
  reconciled: {
    label: "Reconciled",
    icon: CheckCircle2,
    cls: "border-success/40 bg-success/10 text-success",
    text: "text-success",
  },
  failed: {
    label: "Failed",
    icon: XCircle,
    cls: "border-destructive/40 bg-destructive/10 text-destructive",
    text: "text-destructive",
  },
};

export function TwinVerificationReceipt({
  action,
  state,
  receiptId,
  sourceState,
  lineage,
  note,
  className,
}: {
  action: string;
  state: ReceiptState;
  receiptId?: string;
  /** What actually changed in the source system. */
  sourceState?: string;
  /** Lineage pointer back to Work / decision / context. */
  lineage?: string;
  note?: ReactNode;
  className?: string;
}) {
  const meta = stateMeta[state];
  const Icon = meta.icon;
  return (
    <div
      className={cn("rounded-lg border bg-card shadow-sm", className)}
      aria-label="Execution receipt"
    >
      <div className="flex items-center gap-2.5 px-4 py-3">
        <span
          className={cn(
            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
            meta.cls
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn("text-[10px] font-semibold uppercase tracking-wider", meta.text)}>
            {meta.label}
          </p>
          <p className="truncate text-sm font-medium text-foreground">{action}</p>
        </div>
        {receiptId ? (
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{receiptId}</span>
        ) : null}
      </div>
      {(sourceState || lineage || note) && (
        <dl className="space-y-1 border-t px-4 py-2.5 text-xs">
          {sourceState ? (
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">Source state</dt>
              <dd className="min-w-0 text-foreground">{sourceState}</dd>
            </div>
          ) : null}
          {lineage ? (
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">Lineage</dt>
              <dd className="truncate font-mono text-[11px] text-muted-foreground">{lineage}</dd>
            </div>
          ) : null}
          {note ? (
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">Note</dt>
              <dd className="min-w-0 text-muted-foreground">{note}</dd>
            </div>
          ) : null}
        </dl>
      )}
    </div>
  );
}
