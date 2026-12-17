/**
 * SpineWorkspace Capability Fabric
 * Central export point for all capability framework modules
 */

// Registry
export { CapabilityRegistryImpl, createDefaultRegistry } from "./capability-registry/registry";
export type {
  CapabilityDefinition,
  CapabilityDomain,
  CapabilityInvocation,
  CapabilityOutput,
  CapabilityPermission,
  CapabilityRegistry,
  CapabilitySignalRequirement,
  CapabilityState,
  CapabilityStep,
  HandlerType,
} from "./capability-registry/types";

// Context
export { ContextBuilder } from "./capability-context/context-builder";
export type {
  AssembledContext,
  ContextQuery,
  HistoricalContext,
  SignalContext,
} from "./capability-context/context-builder";

// Engine
export { CapabilityEngine } from "./capability-engine/engine";
export type { CapabilityEngineConfig, StepExecutionResult } from "./capability-engine/engine";

// Workflow Router
export { WorkflowRouter, DEFAULT_ROUTING_POLICY } from "./workflow-router/router";
export type { RoutingDecision, RoutingPolicy } from "./workflow-router/router";

// Execution Orchestrator
export { ExecutionOrchestrator } from "./execution-orchestrator/orchestrator";
export type {
  OrchestrationStep,
  OrchestrationPlan,
  StepResult,
} from "./execution-orchestrator/orchestrator";

// Capability Metrics
export { CapabilityMetrics } from "./capability-metrics/metrics";
export type {
  CapabilityStats,
  ExecutionMetrics,
  InsightPattern,
} from "./capability-metrics/metrics";

// Workbench compatibility types — migrate callers to execution-plan contracts
// rather than coupling UI components to Capability Fabric internals.
export type { Capability, ExecutionContext, ExecutionResult } from "./web-compat";
