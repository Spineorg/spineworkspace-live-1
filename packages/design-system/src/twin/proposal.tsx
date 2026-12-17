"use client";

import type { ReactNode } from "react";
import { ThumbsDown, ThumbsUp, Undo2 } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/utils";
import { TwinMark } from "./invocation";

/**
 * Twin layer — Proposal.
 * A Twin recommendation with rationale and proposed work. A proposal is
 * NOT authority: accepting it routes through Governance (approval card)
 * before any consequential execution.
 */

export type ProposalState = "proposed" | "accepted" | "dismissed";

export function TwinProposalCard({
  title,
  rationale,
  proposedWork,
  onAccept,
  onDismiss,
  state: stateProp,
  footer,
  className,
}: {
  title: string;
  rationale: ReactNode;
  proposedWork?: ReactNode;
  onAccept?: () => void;
  onDismiss?: () => void;
  state?: ProposalState;
  footer?: ReactNode;
  className?: string;
}) {
  const [state, setState] = useState<ProposalState>(stateProp ?? "proposed");
  const resolved = stateProp ?? state;

  return (
    <div
      className={cn(
        "rounded-lg border bg-card shadow-sm",
        resolved === "accepted" && "border-success/40",
        resolved === "dismissed" && "opacity-70",
        className
      )}
      aria-label="Twin proposal"
    >
      <div className="flex items-start gap-2.5 px-4 pt-3">
        <TwinMark />
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">
            Twin proposal
          </p>
          <p className="mt-0.5 text-sm font-medium text-foreground">{title}</p>
        </div>
      </div>
      <div className="px-4 py-2.5 pl-[42px] text-sm text-muted-foreground">{rationale}</div>
      {proposedWork ? (
        <div className="mx-4 mb-2.5 rounded-md border bg-muted/50 px-3 py-2 text-sm">
          {proposedWork}
        </div>
      ) : null}
      {resolved === "proposed" ? (
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
          {onDismiss ? (
            <button
              type="button"
              onClick={() => {
                setState("dismissed");
                onDismiss();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ThumbsDown className="h-3.5 w-3.5" aria-hidden />
              Dismiss
            </button>
          ) : null}
          {onAccept ? (
            <button
              type="button"
              onClick={() => {
                setState("accepted");
                onAccept();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              <ThumbsUp className="h-3.5 w-3.5" aria-hidden />
              Accept
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <Undo2 className="h-3.5 w-3.5" aria-hidden />
          {resolved === "accepted" ? "Accepted — routed for approval" : "Dismissed"}
          {footer}
        </div>
      )}
    </div>
  );
}
