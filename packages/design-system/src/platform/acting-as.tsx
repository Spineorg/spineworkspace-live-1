import { ShieldCheck } from "lucide-react";
import { cn } from "../lib/utils";
import type { Environment } from "./context";

/**
 * Header chip for a delegated principal: `principal · role · tenant · workspace · env`.
 * Shown on the Twin surface so the user sees exactly whose claims the Twin runs as.
 */
export function ActingAs({
  principal,
  role,
  tenant,
  workspace,
  environment,
  className,
}: {
  principal: string;
  role: string;
  tenant: string;
  workspace?: string;
  environment: Environment | string;
  className?: string;
}) {
  const parts = [principal, role, tenant, workspace, environment].filter(Boolean) as string[];
  return (
    <div
      className={cn(
        "inline-flex max-w-full items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs",
        className
      )}
    >
      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
      <span className="shrink-0 text-muted-foreground">Acting as</span>
      <span className="truncate font-mono text-foreground">
        {parts.map((p, i) => (
          <span key={`${p}-${i}`}>
            {i > 0 ? <span className="mx-1 text-border">·</span> : null}
            {p}
          </span>
        ))}
      </span>
    </div>
  );
}
