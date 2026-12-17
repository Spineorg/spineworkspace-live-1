import { Check, Minus, ShieldQuestion, X } from "lucide-react";
import { cn } from "../lib/utils";

export type RoleDecision = "allow" | "propose-only" | "deny" | "not-configured";

export interface RoleMatrixRow {
  id: string;
  label: string;
  /** The user's role in this row's domain, if resolved. */
  role?: string;
  cells: Record<string, RoleDecision>;
}

const cellCls: Record<RoleDecision, string> = {
  allow: "bg-success/10 text-success",
  "propose-only": "bg-info/10 text-info",
  deny: "bg-destructive/10 text-destructive",
  "not-configured": "bg-muted/40 text-muted-foreground",
};

const cellIcon: Record<RoleDecision, typeof Check> = {
  allow: Check,
  "propose-only": ShieldQuestion,
  deny: X,
  "not-configured": Minus,
};

const cellLabel: Record<RoleDecision, string> = {
  allow: "Allow",
  "propose-only": "Propose only",
  deny: "Deny",
  "not-configured": "Not configured",
};

/**
 * Domains × actions grid. Shows where the Twin's authority equals the user's
 * and where policy narrows it. Read-only: roles are edited only in One Access.
 */
export function RoleMatrix({
  rows,
  actions,
  className,
}: {
  rows: RoleMatrixRow[];
  actions: Array<{ id: string; label: string }>;
  className?: string;
}) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border border-border bg-card", className)}>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            <th className="h-9 px-3 text-left font-medium text-muted-foreground">Domain</th>
            <th className="h-9 px-3 text-left font-medium text-muted-foreground">Your role</th>
            {actions.map((a) => (
              <th key={a.id} className="h-9 px-3 text-center font-medium text-muted-foreground">
                {a.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-border last:border-0">
              <td className="px-3 py-1.5 font-medium text-foreground">{row.label}</td>
              <td className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
                {row.role ?? <span className="italic">not resolved</span>}
              </td>
              {actions.map((a) => {
                const d = row.cells[a.id] ?? "not-configured";
                const Icon = cellIcon[d];
                return (
                  <td key={a.id} className="px-2 py-1.5 text-center">
                    <span
                      className={cn(
                        "inline-flex h-6 min-w-6 items-center justify-center rounded px-1.5",
                        cellCls[d]
                      )}
                      title={cellLabel[d]}
                      aria-label={`${row.label} ${a.label}: ${cellLabel[d]}`}
                    >
                      <Icon className="h-3 w-3" aria-hidden />
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
