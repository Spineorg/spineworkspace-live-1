import type { ReactNode } from "react";
import { BadgeCheck } from "lucide-react";
import { cn } from "../lib/utils";

/**
 * Spine layer — Evidence primitive.
 * Provenance pointer: where a fact came from, when, and how confident.
 * Evidence is how context earns trust; never render a claim without it
 * when the claim drives consequential work.
 */

export interface EvidenceProps {
  source: string;
  timestamp?: string;
  confidence?: number | string;
  children?: ReactNode;
  className?: string;
}

export function EvidenceRef({ source, timestamp, confidence, children, className }: EvidenceProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground",
        className
      )}
    >
      <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-info" aria-hidden />
      <span className="font-medium text-foreground">{source}</span>
      {timestamp ? <span className="font-mono text-[11px]">{timestamp}</span> : null}
      {confidence !== undefined ? (
        <span className="font-mono text-[11px] uppercase tracking-wide">
          {typeof confidence === "number" ? `${Math.round(confidence * 100)}%` : confidence}
        </span>
      ) : null}
      {children}
    </div>
  );
}

export function EvidenceList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)} role="list">
      {children}
    </div>
  );
}
