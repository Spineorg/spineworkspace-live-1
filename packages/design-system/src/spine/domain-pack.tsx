import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { PlatformBadge } from "../platform/badges";

/**
 * The 13 canonical domains (docs/canonical/DOMAIN-SHELL-IA-FULL-PARITY-V2.md).
 * Use these names exactly. One Twin binds the packs the user's role permits.
 */
export const CANONICAL_DOMAINS = [
  { id: "account-success", label: "Account Success" },
  { id: "technical-account-success", label: "Technical Account Success" },
  { id: "sales", label: "Sales" },
  { id: "revops", label: "RevOps" },
  { id: "marketing", label: "Marketing" },
  { id: "content", label: "Content" },
  { id: "services", label: "Services" },
  { id: "support", label: "Support" },
  { id: "product-engineering", label: "Product & Engineering" },
  { id: "finance", label: "Finance" },
  { id: "human-resources", label: "Human Resources" },
  { id: "legal-compliance", label: "Legal & Compliance" },
  { id: "founder-business-ops", label: "Founder & Business Ops" },
] as const;

export type CanonicalDomainId = (typeof CANONICAL_DOMAINS)[number]["id"];

export type DomainPackState = "permitted" | "not-permitted" | "not-configured";

const stateMap: Record<DomainPackState, { label: string; variant: "success" | "neutral" | "unbound" }> = {
  permitted: { label: "Permitted", variant: "success" },
  "not-permitted": { label: "Not permitted", variant: "neutral" },
  "not-configured": { label: "Not configured", variant: "unbound" },
};

/**
 * One row per canonical domain pack: state, the user's role in that domain, and
 * what the pack binds (agents, workflows, capabilities) at that role.
 */
export function DomainPackRow({
  domainId,
  state,
  role,
  binds,
  onClick,
  className,
}: {
  domainId: CanonicalDomainId;
  state: DomainPackState;
  role?: string;
  binds?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const domain = CANONICAL_DOMAINS.find((d) => d.id === domainId);
  const s = stateMap[state];
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 border-b border-border px-3 py-2 text-left text-xs last:border-0",
        onClick && "hover:bg-muted/50 focus:outline-none focus-visible:bg-accent",
        className
      )}
    >
      <span className="w-48 shrink-0 font-medium text-foreground">{domain?.label ?? domainId}</span>
      <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>
      <span className="w-28 shrink-0 font-mono text-[11px] text-muted-foreground">
        {role ?? <span className="italic">no role</span>}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{binds}</span>
    </Tag>
  );
}
