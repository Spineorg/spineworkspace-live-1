import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export interface DiffField {
  path: string;
  before?: string | number | boolean | null;
  after?: string | number | boolean | null;
}

function fmt(v: DiffField["before"]): string {
  if (v === undefined) return "—";
  if (v === null) return "null";
  return String(v);
}

function kindOf(f: DiffField): "added" | "removed" | "changed" | "same" {
  if (f.before === undefined && f.after !== undefined) return "added";
  if (f.before !== undefined && f.after === undefined) return "removed";
  return f.before === f.after ? "same" : "changed";
}

const rowCls = {
  added: "bg-success/5",
  removed: "bg-destructive/5",
  changed: "bg-info/5",
  same: "",
} as const;

/**
 * Side-by-side configuration change for approval. A proposed change renders as
 * a diff with approve / deny — never as applied state.
 */
export function ProposalDiff({
  fields,
  title,
  proposedBy,
  actions,
  showUnchanged = false,
  className,
}: {
  fields: DiffField[];
  title?: string;
  /** Who proposed — the Twin, with contributing agents as provenance. */
  proposedBy?: ReactNode;
  actions?: ReactNode;
  showUnchanged?: boolean;
  className?: string;
}) {
  const rows = showUnchanged ? fields : fields.filter((f) => kindOf(f) !== "same");
  const counts = fields.reduce(
    (acc, f) => {
      acc[kindOf(f)] += 1;
      return acc;
    },
    { added: 0, removed: 0, changed: 0, same: 0 }
  );

  return (
    <section className={cn("rounded-lg border border-border bg-card", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          {title ? <h3 className="text-sm font-semibold leading-6">{title}</h3> : null}
          <p className="text-[11px] text-muted-foreground">
            <span className="text-success-muted-foreground">+{counts.added}</span>
            <span className="mx-1.5 text-border">·</span>
            <span className="text-destructive">−{counts.removed}</span>
            <span className="mx-1.5 text-border">·</span>
            <span className="text-info">~{counts.changed}</span>
            {proposedBy ? (
              <>
                <span className="mx-1.5 text-border">·</span>
                {proposedBy}
              </>
            ) : null}
          </p>
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </header>
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-[11px]">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="h-8 px-4 font-medium">Path</th>
              <th className="h-8 px-4 font-medium">Current</th>
              <th className="h-8 px-4 font-medium">Proposed</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center font-sans text-xs text-muted-foreground">
                  No changes.
                </td>
              </tr>
            ) : (
              rows.map((f) => {
                const k = kindOf(f);
                return (
                  <tr key={f.path} className={cn("border-b border-border/60 last:border-0", rowCls[k])}>
                    <td className="px-4 py-1.5 text-foreground">{f.path}</td>
                    <td className={cn("px-4 py-1.5", k === "removed" || k === "changed" ? "text-danger-muted-foreground line-through" : "text-muted-foreground")}>
                      {fmt(f.before)}
                    </td>
                    <td className={cn("px-4 py-1.5", k === "added" || k === "changed" ? "text-success-muted-foreground" : "text-muted-foreground")}>
                      {fmt(f.after)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
