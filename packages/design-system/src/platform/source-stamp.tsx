import { Clock3, Database } from "lucide-react";
import { cn } from "../lib/utils";
import type { SourceRef } from "./operational-state";

function formatVerified(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/**
 * `source · verified HH:MM` — stamped on every operational value.
 * Clicking the stamp leads to the contract that produced the value.
 */
export function SourceStamp({
  source,
  stale = false,
  className,
}: {
  source: SourceRef;
  stale?: boolean;
  className?: string;
}) {
  const verifiedTime = formatVerified(source.verifiedAt);
  const body = (
    <>
      <Database className="h-3 w-3 shrink-0" aria-hidden />
      <span className="truncate font-mono">{source.name}</span>
      <span aria-hidden className="text-border">
        ·
      </span>
      <Clock3 className="h-3 w-3 shrink-0" aria-hidden />
      <span className={cn("shrink-0", stale && "text-warning-muted-foreground")}>
        {verifiedTime ? (
          <>
            {stale ? "stale · " : "verified "}
            <time dateTime={source.verifiedAt}>{verifiedTime}</time>
          </>
        ) : "Verification time unavailable"}
      </span>
    </>
  );

  const cls = cn(
    "inline-flex max-w-full items-center gap-1 text-[11px] leading-4 text-muted-foreground",
    className
  );

  if (source.href) {
    return (
      <a
        href={source.href}
        className={cn(cls, "hover:text-foreground hover:underline")}
        title={source.contract ?? source.name}
      >
        {body}
      </a>
    );
  }

  return (
    <span className={cls} title={source.contract ?? source.name}>
      {body}
    </span>
  );
}
