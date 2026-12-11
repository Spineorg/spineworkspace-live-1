import type { PlatformSurfaceBinding } from "@spineworkspace/contracts";

/** Declarative Platform surface ownership (runtime resolution in apps/web). */
export const PLATFORM_SURFACE_BY_ID: Record<string, PlatformSurfaceBinding> = {
  "integration-manager": {
    mode: "embedded",
    href: "/platform/integration-manager",
    readinessKey: "workbench-connectors",
  },
  "connector-marketplace": {
    mode: "embedded",
    href: "/platform/connector-marketplace",
    readinessKey: "connected-ecosystem",
  },
  "activation-hub": {
    mode: "embedded",
    href: "/platform/activation-hub",
    readinessKey: "activation-readiness",
  },
  "capability-manager": {
    mode: "embedded",
    href: "/platform/capability-manager",
    readinessKey: "workbench-capabilities",
  },
  "mcp-pool": {
    mode: "embedded",
    href: "/platform/mcp-pool",
    readinessKey: "workbench-mcp-pool",
  },
  "memory-continuity": {
    mode: "embedded",
    href: "/platform/memory-continuity",
    readinessKey: "continuity-runs",
  },
  "ai-models": {
    mode: "embedded",
    href: "/platform/ai-models",
    readinessKey: "platform-surface",
  },
  knowledge: {
    mode: "embedded",
    href: "/platform/knowledge",
    readinessKey: "platform-surface",
  },
  automation: {
    mode: "embedded",
    href: "/platform/automation",
    readinessKey: "platform-surface",
  },
  pipelines: {
    mode: "embedded",
    href: "/platform/pipelines",
    readinessKey: "platform-surface",
  },
  governance: {
    mode: "embedded",
    href: "/platform/governance",
    readinessKey: "platform-surface",
  },
  observability: {
    mode: "embedded",
    href: "/platform/observability",
    readinessKey: "platform-surface",
  },
};
