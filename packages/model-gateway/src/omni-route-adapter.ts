/**
 * OmniRoute Adapter — Route Profile Abstraction
 *
 * Replaces direct model/provider selection with stable route profiles.
 * OmniRoute resolves the actual model, provider, agent runtime, MCP runtime,
 * fallback, health, cost, quota, and latency.
 *
 * Architecture: SpineWorkspace sends a context-aware, capability-governed
 * runtime request. OmniRoute resolves the technical runtime.
 *
 * "Agents do not carry provider keys or hardcoded provider ownership.
 *  Tools use stable capability aliases while OmniRoute resolves the
 *  effective provider and model."
 */

// ─── Route Profiles ─────────────────────────────────────────────────────────

/**
 * Stable route profiles that agents and capabilities use.
 * OmniRoute resolves the actual model/provider behind each profile.
 *
 * The frozen vocabulary lives in `@spineworkspace/types` (`route-profile.ts`) so
 * every surface — agents, projection bindings, capabilities — shares one
 * contract and no parallel routing vocabulary can form (GATE-04).
 */
export type { RouteProfile } from "@spineworkspace/types";
import type { RouteProfile } from "@spineworkspace/types";

/**
 * Execution modes that control how the runtime request is handled.
 */
export type ExecutionMode =
  | "read_only" // No side effects, context retrieval only
  | "dry_run" // Simulate execution without actual writes
  | "proposal" // Generate proposal for human approval
  | "live"; // Execute with real-world effects

/**
 * Governance status resolved before the request reaches OmniRoute.
 */
export type GovernanceStatus =
  | "allowed" // Pre-authorized under explicit policy
  | "approval_required" // Needs human approval before execution
  | "blocked" // Denied by policy
  | "indeterminate"; // Cannot determine — fails closed

// ─── OmniRoute Request ──────────────────────────────────────────────────────

/**
 * The context-aware, capability-governed runtime request sent to OmniRoute.
 * This is what SpineWorkspace sends. OmniRoute resolves the actual runtime.
 */
export interface OmniRouteRequest {
  /** Tenant boundary */
  tenant_id: string;
  /** Workspace boundary */
  workspace_id: string;
  /** Requesting principal (human, agent, or system) */
  principal_id: string;

  /** Business capability being requested (e.g. "renewal_risk_analysis") */
  capability_id: string;
  /** Agent making the request (e.g. "cs-twin", "research-subagent") */
  agent_id: string;

  /** Stable route profile — OmniRoute resolves actual model/provider */
  route_profile: RouteProfile;

  /** Spine context references (not raw data) */
  context_refs: string[];

  /** Data classification of the context being processed */
  data_classification: "public" | "internal" | "confidential" | "restricted";

  /** Execution mode */
  execution_mode: ExecutionMode;

  /** Governance status (resolved before reaching OmniRoute) */
  governance_status: GovernanceStatus;

  /** Continuity reference for session/handoff resumption */
  continuity_ref?: string;

  /** Trace ID for distributed tracing */
  trace_id: string;

  /** Correlation ID for linking related requests */
  correlation_id?: string;

  /** Required features (e.g. ["structured_output", "tool_calling"]) */
  required_features?: string[];

  /** Fallback policy */
  fallback_policy?: "approved_only" | "best_effort" | "none";

  /** Maximum latency budget in ms */
  max_latency_ms?: number;

  /** Maximum cost budget in USD */
  max_cost_usd?: number;

  /** Additional metadata */
  metadata?: Record<string, unknown>;
}

// ─── OmniRoute Response ─────────────────────────────────────────────────────

/**
 * OmniRoute's response after resolving the runtime.
 */
export interface OmniRouteResponse {
  /** Whether the route was successfully resolved */
  success: boolean;

  /** Resolved provider (e.g. "openai", "anthropic", "workers-ai") */
  provider?: string;

  /** Resolved model (e.g. "gpt-4o", "claude-sonnet-4-20250514") */
  model?: string;

  /** Resolved agent runtime (if agent dispatch) */
  agent_runtime?: string;

  /** Resolved MCP runtime (if MCP tool use) */
  mcp_runtime?: string;

  /** Route profile used */
  route_profile: RouteProfile;

  /** Actual latency of the resolution */
  resolution_latency_ms?: number;

  /** Cost estimate for this request */
  estimated_cost_usd?: number;

  /** Fallback used (if primary route failed) */
  fallback_used?: boolean;

  /** Error if resolution failed */
  error?: string;

  /** Telemetry data for SpineWorkspace to record */
  telemetry: {
    route_id: string;
    resolved_at: string;
    provider_latency_ms?: number;
    model_latency_ms?: number;
    tokens_input?: number;
    tokens_output?: number;
    cost_actual_usd?: number;
  };
}

// ─── Route Profile Registry ─────────────────────────────────────────────────

/**
 * Default route profile configuration.
 * OmniRoute may override these with tenant-specific policies.
 */
export const DEFAULT_ROUTE_PROFILES: Record<
  RouteProfile,
  {
    description: string;
    typical_use_cases: string[];
    default_fallback_policy: "approved_only" | "best_effort" | "none";
    max_latency_ms: number;
    supports_streaming: boolean;
    supports_tools: boolean;
  }
> = {
  "fast-interactive": {
    description: "Low latency conversational responses",
    typical_use_cases: ["chat", "quick_questions", "status_updates"],
    default_fallback_policy: "best_effort",
    max_latency_ms: 2000,
    supports_streaming: true,
    supports_tools: false,
  },
  "reasoning-standard": {
    description: "Balanced reasoning with tool calling and structured output",
    typical_use_cases: ["analysis", "proposals", "summaries", "planning"],
    default_fallback_policy: "approved_only",
    max_latency_ms: 10000,
    supports_streaming: true,
    supports_tools: true,
  },
  "reasoning-deep": {
    description: "Deep analysis with chain-of-thought reasoning",
    typical_use_cases: ["complex_analysis", "multi_step_reasoning", "research"],
    default_fallback_policy: "approved_only",
    max_latency_ms: 30000,
    supports_streaming: true,
    supports_tools: true,
  },
  "engineering-standard": {
    description: "Code generation and technical analysis",
    typical_use_cases: ["code_generation", "debugging", "technical_review"],
    default_fallback_policy: "approved_only",
    max_latency_ms: 15000,
    supports_streaming: true,
    supports_tools: true,
  },
  "mcp-tool-use": {
    description: "MCP tool orchestration and multi-step tool chains",
    typical_use_cases: ["tool_chains", "mcp_operations", "integration_workflows"],
    default_fallback_policy: "approved_only",
    max_latency_ms: 20000,
    supports_streaming: false,
    supports_tools: true,
  },
  "sentinel-economy": {
    description: "Background monitoring with low cost",
    typical_use_cases: ["monitoring", "triage", "classification", "batch_processing"],
    default_fallback_policy: "best_effort",
    max_latency_ms: 60000,
    supports_streaming: false,
    supports_tools: false,
  },
  "research-cited": {
    description: "Research synthesis with citations",
    typical_use_cases: ["research", "fact_checking", "multi_source_analysis"],
    default_fallback_policy: "approved_only",
    max_latency_ms: 45000,
    supports_streaming: true,
    supports_tools: true,
  },
};

// ─── OmniRoute Adapter Interface ────────────────────────────────────────────

/**
 * The OmniRoute adapter interface.
 * Implementations may be:
 * - Local (wraps existing model-gateway for degraded fallback)
 * - Remote (calls actual OmniRoute service)
 * - Mock (for testing)
 */
export interface OmniRouteAdapter {
  /**
   * Resolve a runtime for the given request.
   * OmniRoute selects the model, provider, agent runtime, or MCP runtime.
   */
  resolve(request: OmniRouteRequest): Promise<OmniRouteResponse>;

  /**
   * List available route profiles and their current health.
   */
  listProfiles(): Promise<
    Array<{
      profile: RouteProfile;
      healthy: boolean;
      current_provider?: string;
      current_model?: string;
      latency_p50_ms?: number;
      latency_p99_ms?: number;
    }>
  >;

  /**
   * Record telemetry feedback after a request completes.
   * Helps OmniRoute optimize future routing decisions.
   */
  recordOutcome(outcome: {
    route_id: string;
    success: boolean;
    latency_ms: number;
    tokens_used?: number;
    cost_usd?: number;
    error?: string;
  }): Promise<void>;
}

// ─── Helper: Build OmniRoute Request ────────────────────────────────────────

/**
 * Build an OmniRouteRequest from capability context.
 * This is the standard way SpineWorkspace requests a runtime.
 */
export function buildOmniRouteRequest(params: {
  tenant_id: string;
  workspace_id: string;
  principal_id: string;
  capability_id: string;
  agent_id: string;
  route_profile: RouteProfile;
  context_refs: string[];
  data_classification: OmniRouteRequest["data_classification"];
  execution_mode: ExecutionMode;
  governance_status: GovernanceStatus;
  continuity_ref?: string;
  trace_id: string;
}): OmniRouteRequest {
  const profileConfig = DEFAULT_ROUTE_PROFILES[params.route_profile];

  return {
    ...params,
    required_features: profileConfig.supports_tools ? ["tool_calling"] : undefined,
    fallback_policy: profileConfig.default_fallback_policy,
    max_latency_ms: profileConfig.max_latency_ms,
  };
}
