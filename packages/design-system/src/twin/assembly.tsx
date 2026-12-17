"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../lib/utils";
import { TwinMark } from "./invocation";

/**
 * Twin layer — Context assembly.
 * Makes the Twin's bounded context inspectable: what the Twin looked at
 * before reasoning. Bounded context is a governance requirement — the
 * assembly is never hidden behind a black box.
 */

export interface AssemblySource {
  id: string;
  label: string;
  detail?: string;
}

export function TwinContextAssembly({
  sources,
  summary,
  defaultOpen = false,
  className,
}: {
  sources: AssemblySource[];
  summary?: string;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={cn("rounded-md border bg-muted/50", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <TwinMark />
        <span className="flex-1 text-xs text-muted-foreground">
          {summary ?? `Based on ${sources.length} source${sources.length === 1 ? "" : "s"}`}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
          aria-hidden
        />
      </button>
      {open ? (
        <ul className="space-y-1 border-t px-3 py-2" aria-label="Context assembly sources">
          {sources.map((s) => (
            <li key={s.id} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="truncate text-foreground">{s.label}</span>
              {s.detail ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {s.detail}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
