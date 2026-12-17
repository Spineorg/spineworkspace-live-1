import type { ReactNode } from "react";
import type { GrantStatus, HealthStatus, LifecycleStatus, MatrixCellState } from "./context";

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

const base =
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-5";

const tone: Record<string, string> = {
  success: "border-success/40 bg-success-muted text-success-muted-foreground",
  warning: "border-warning/40 bg-warning-muted text-warning-muted-foreground",
  destructive: "border-destructive/40 bg-danger-muted text-danger-muted-foreground",
  danger: "border-destructive/40 bg-danger-muted text-danger-muted-foreground",
  info: "border-info/40 bg-info-muted text-info-muted-foreground",
  neutral: "border-border bg-muted text-muted-foreground",
  primary: "border-primary/40 bg-primary/10 text-foreground",
  /** No live source bound — dashed, never shows a value. */
  unbound: "border-dashed border-border bg-transparent text-muted-foreground",
  /** Data older than threshold — muted with a warning accent. */
  stale: "border-warning/30 bg-muted text-muted-foreground",
  /** Service-principal actor — never a user delegate. */
  machine: "border-border bg-muted/60 font-mono text-muted-foreground",
};

export type PlatformBadgeTone = keyof typeof tone;

export const ASSET_TYPES = [
  "connector",
  "plugin",
  "mcp-server",
  "tool",
  "skill",
  "capability",
  "agent",
  "memory-provider",
] as const;

export type AssetType = (typeof ASSET_TYPES)[number];

const assetTypeMap: Record<AssetType, { label: string; variant: PlatformBadgeTone }> = {
  connector: { label: "Connector", variant: "info" },
  plugin: { label: "Plugin", variant: "neutral" },
  "mcp-server": { label: "MCP server", variant: "primary" },
  tool: { label: "Tool", variant: "neutral" },
  skill: { label: "Skill", variant: "neutral" },
  capability: { label: "Capability", variant: "success" },
  agent: { label: "Agent", variant: "primary" },
  "memory-provider": { label: "Memory provider", variant: "info" },
};

/** One capability system, eight asset types. */
export function AssetTypeBadge({ type }: { type: AssetType }) {
  const s = assetTypeMap[type];
  return <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>;
}

export function PlatformBadge({
  children,
  variant,
  tone: toneProp,
  className,
}: {
  children: ReactNode;
  variant?: PlatformBadgeTone;
  tone?: PlatformBadgeTone;
  className?: string;
}) {
  const resolved = variant ?? toneProp ?? "neutral";
  return <span className={cx(base, tone[resolved], className)}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const s = statusMap[status] ?? { variant: "neutral" as PlatformBadgeTone };
  const label = status.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return <PlatformBadge variant={s.variant}>{label}</PlatformBadge>;
}

export function HealthBadge({ status }: { status: HealthStatus }) {
  const s = healthMap[status];
  return <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>;
}

export function LifecycleBadge({ status }: { status: LifecycleStatus }) {
  const s = lifecycleMap[status];
  return <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>;
}

export function GrantBadge({ status }: { status: GrantStatus }) {
  const s = grantMap[status];
  return <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>;
}

export function MatrixStateBadge({ state }: { state: MatrixCellState }) {
  const s = matrixMap[state];
  return <PlatformBadge variant={s.variant}>{s.label}</PlatformBadge>;
}

const statusMap: Record<string, { variant: PlatformBadgeTone }> = {
  healthy: { variant: "success" },
  active: { variant: "success" },
  connected: { variant: "success" },
  published: { variant: "success" },
  approved: { variant: "primary" },
  degraded: { variant: "warning" },
  expired: { variant: "warning" },
  restricted: { variant: "warning" },
  draft: { variant: "neutral" },
  "in-review": { variant: "info" },
  "pending-approval": { variant: "info" },
  "configuration-required": { variant: "info" },
  available: { variant: "neutral" },
  installed: { variant: "success" },
  revoked: { variant: "danger" },
  denied: { variant: "danger" },
  rejected: { variant: "danger" },
  suspended: { variant: "danger" },
  deprecated: { variant: "warning" },
  unknown: { variant: "neutral" },
  unbound: { variant: "unbound" },
  stale: { variant: "stale" },
  error: { variant: "danger" },
  machine: { variant: "machine" },
  zero: { variant: "neutral" },
  ok: { variant: "success" },
  "propose-only": { variant: "info" },
  allow: { variant: "success" },
  deny: { variant: "danger" },
};

const healthMap: Record<HealthStatus, { label: string; variant: PlatformBadgeTone }> = {
  healthy: { label: "Healthy", variant: "success" },
  degraded: { label: "Degraded", variant: "warning" },
  expired: { label: "Expired", variant: "destructive" },
  suspended: { label: "Suspended", variant: "destructive" },
  "configuration-required": { label: "Config required", variant: "info" },
  unknown: { label: "Unknown", variant: "neutral" },
};

const lifecycleMap: Record<LifecycleStatus, { label: string; variant: PlatformBadgeTone }> = {
  available: { label: "Available", variant: "neutral" },
  connected: { label: "Connected", variant: "success" },
  installed: { label: "Installed", variant: "success" },
  draft: { label: "Draft", variant: "neutral" },
  "in-review": { label: "In review", variant: "info" },
  approved: { label: "Approved", variant: "primary" },
  published: { label: "Published", variant: "success" },
  deprecated: { label: "Deprecated", variant: "warning" },
  rejected: { label: "Rejected", variant: "destructive" },
};

const grantMap: Record<GrantStatus, { label: string; variant: PlatformBadgeTone }> = {
  active: { label: "Active", variant: "success" },
  "pending-approval": { label: "Pending approval", variant: "info" },
  denied: { label: "Denied", variant: "destructive" },
  revoked: { label: "Revoked", variant: "destructive" },
  expired: { label: "Expired", variant: "warning" },
  restricted: { label: "Restricted", variant: "warning" },
};

const matrixMap: Record<MatrixCellState, { label: string; variant: PlatformBadgeTone }> = {
  available: { label: "Available", variant: "neutral" },
  connected: { label: "Connected", variant: "success" },
  "missing-auth": { label: "Missing auth", variant: "warning" },
  "approval-required": { label: "Approval", variant: "info" },
  denied: { label: "Denied", variant: "destructive" },
  degraded: { label: "Degraded", variant: "warning" },
  "not-installed": { label: "Not installed", variant: "neutral" },
  "unsupported-host": { label: "Unsupported", variant: "neutral" },
  "configuration-required": { label: "Config", variant: "info" },
  shared: { label: "Shared", variant: "primary" },
  expired: { label: "Expired", variant: "warning" },
  revoked: { label: "Revoked", variant: "destructive" },
  restricted: { label: "Restricted", variant: "warning" },
};
