/**
 * Capability Fabric - Core Export
 *
 * Doctrine-free, unified capability execution system.
 */

// Core types
export * from "./types";

// Registry & engine
export { CapabilityRegistry, globalRegistry } from "./registry";
export { CapabilityEngine } from "./engine";

// React context
export { CapabilityProvider, useCapabilities, useExecuteCapability } from "./context";

// Orchestration
export { ExecutionOrchestrator } from "./orchestrator";
export type { ChainExecutionResult, RoutingResult } from "./orchestrator";

// Capabilities
export {
  coreCapabilities,
  workspaceSetupCapability,
  userOnboardingCapability,
  dataSyncCapability,
  intelligentRoutingCapability,
  performanceAnalyticsCapability,
  governanceCapability,
} from "./capabilities";

// Bootstrap
export {
  bootstrapCapabilityFabric,
  initializeCapabilityHandlers,
  initCapabilityFabric,
} from "./bootstrap";

// Metrics & Learning
export { MetricsCollector, globalMetricsCollector } from "./metrics";
export type { PerformanceSummary, MetricsExport } from "./metrics";
