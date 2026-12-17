"use client";

import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { cn } from "../lib/utils";
import { TwinMark } from "./invocation";

/**
 * Twin layer — Approval.
 * Governed gate for consequential actions. Governance is not approval, but
 * approval is its UI mechanism: this card is the only sanctioned path to
 * executing a consequential Twin-proposed action. It must never be styled
 * into an ordinary button row.
 */

export type ApprovalState = "awaiting" | "approved" | "rejected";

export interface ApprovalConstraint {
  label: string;
  detail?: string;
}

export function TwinApprovalCard({
  action,
  requestedBy = "Your Twin",
  authority,
  constraints,
  risk,
  evidence,
  state: stateProp,
  onApprove,
  onReject,
  className,
}: {
  action: ReactNode;
  requestedBy?: string;
  authority?: string;
  constraints?: ApprovalConstraint[];
  risk?: string;
  evidence?: ReactNode;
  state?: ApprovalState;
  onApprove?: () => void;
  onReject?: () => void;
  className?: string;
}) {
  const resolved = stateProp ?? "awaiting";
  return (
    <div
      className={cn(
        "rounded-lg border shadow-sm",
        resolved === "awaiting" && "border-warning/50 bg-warning/5",
        resolved === "approved" && "border-success/40 bg-card",
        resolved === "rejected" && "border-border bg-card opacity-70",
        className
      )}
      role="region"
      aria-label="Approval required"
    >
      <div className="flex items-start gap-2.5 px-4 pt-3">
        {resolved === "awaiting" ? (
          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning">
            <ShieldCheck className="h-3 w-3" aria-hidden />
          </span>
        ) : (
          <TwinMark />
        )}
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "text-[10px] font-semibold uppercase tracking-wider",
              resolved === "awaiting" ? "text-warning" : "text-muted-foreground"
            )}
          >
            {resolved === "awaiting"
              ? "Approval required"
              : resolved === "approved"
                ? "Approved"
                : "Rejected"}
          </p>
          <div className="mt-0.5 text-sm font-medium text-foreground">{action}</div>
        </div>
      </div>

      <dl className="space-y-1.5 px-4 py-2.5 pl-[42px] text-xs">
        {authority ? (
          <div className="flex gap-2">
            <dt className="shrink-0 text-muted-foreground">Authority</dt>
            <dd className="font-mono text-[11px] text-foreground">{authority}</dd>
          </div>
        ) : null}
        {risk ? (
          <div className="flex gap-2">
            <dt className="shrink-0 text-muted-foreground">Risk</dt>
            <dd className="text-foreground">{risk}</dd>
          </div>
        ) : null}
        {constraints?.length ? (
          <div className="flex gap-2">
            <dt className="shrink-0 text-muted-foreground">Constraints</dt>
            <dd className="min-w-0">
              <ul className="space-y-0.5">
                {constraints.map((c) => (
                  <li key={c.label} className="text-foreground">
                    {c.label}
                    {c.detail ? <span className="text-muted-foreground"> — {c.detail}</span> : null}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {evidence ? (
          <div className="flex gap-2">
            <dt className="shrink-0 text-muted-foreground">Evidence</dt>
            <dd className="min-w-0 text-foreground">{evidence}</dd>
          </div>
        ) : null}
        <div className="flex gap-2">
          <dt className="shrink-0 text-muted-foreground">Requested by</dt>
          <dd className="text-foreground">{requestedBy}</dd>
        </div>
      </dl>

      {resolved === "awaiting" ? (
        <div className="flex items-center justify-end gap-2 border-t border-warning/30 px-4 py-2.5">
          {onReject ? (
            <button
              type="button"
              onClick={onReject}
              className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium text-foreground hover:bg-accent"
            >
              Reject
            </button>
          ) : null}
          {onApprove ? (
            <button
              type="button"
              onClick={onApprove}
              className="inline-flex h-8 items-center rounded-md bg-warning px-3 text-xs font-semibold text-white hover:opacity-90"
            >
              Approve & execute
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
