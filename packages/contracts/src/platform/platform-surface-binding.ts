/**
 * Platform shell surface ownership — declarative binding for Workbench Platform nav.
 * Runtime availability (control-plane origin, BFF health) is resolved in apps/web.
 */

export type PlatformReadinessKey =
  | "connected-ecosystem"
  | "activation-readiness"
  | "workbench-connectors"
  | "continuity-runs"
  | "workbench-mcp-pool"
  | "workbench-capabilities"
  | "platform-surface";

export type PlatformSurfaceBinding =
  | { mode: "embedded"; href: string; readinessKey: PlatformReadinessKey }
  | { mode: "control_plane"; controlPlanePath: string }
  | { mode: "planned"; reason: string };
