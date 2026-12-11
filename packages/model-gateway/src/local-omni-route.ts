/**
 * Local OmniRoute Adapter — Degraded Fallback Implementation
 *
 * This adapter wraps the existing model-gateway for use when the actual
 * OmniRoute service is unavailable. It maps route profiles to local
 * model/provider selections.
 *
 * Migration path: existing code replaces direct model selection with
 * this adapter. When OmniRoute is available, swap this implementation
 * for the remote one.
 */

import type {
  OmniRouteAdapter,
  OmniRouteRequest,
  OmniRouteResponse,
  RouteProfile,
} from "./omni-route-adapter.js";

// ─── Profile → Local Model Mapping ──────────────────────────────────────────

/**
 * Maps route profiles to local model/provider selections.
 * This is the degraded fallback when OmniRoute is not available.
 */
interface ProfileMapping {
  provider: string;
  model: string;
  fallback_provider?: string;
  fallback_model?: string;
}

const DEFAULT_PROFILE_MAPPINGS: Record<RouteProfile, ProfileMapping> = {
  "fast-interactive": {
    provider: "workers-ai",
    model: "@cf/meta/llama-3.1-8b-instruct",
    fallback_provider: "openai",
    fallback_model: "gpt-4o-mini",
  },
  "reasoning-standard": {
    provider: "openai",
    model: "gpt-4o",
    fallback_provider: "workers-ai",
    fallback_model: "@cf/meta/llama-3.1-70b-instruct",
  },
  "reasoning-deep": {
    provider: "openai",
    model: "gpt-4o",
    fallback_provider: "anthropic",
    fallback_model: "claude-sonnet-4-20250514",
  },
  "engineering-standard": {
    provider: "openai",
    model: "gpt-4o",
    fallback_provider: "workers-ai",
    fallback_model: "@cf/meta/llama-3.1-70b-instruct",
  },
  "mcp-tool-use": {
    provider: "openai",
    model: "gpt-4o",
    fallback_provider: "anthropic",
    fallback_model: "claude-sonnet-4-20250514",
  },
  "sentinel-economy": {
    provider: "workers-ai",
    model: "@cf/meta/llama-3.1-8b-instruct",
    fallback_provider: "openai",
    fallback_model: "gpt-4o-mini",
  },
  "research-cited": {
    provider: "openai",
    model: "gpt-4o",
    fallback_provider: "anthropic",
    fallback_model: "claude-sonnet-4-20250514",
  },
};

// ─── Local OmniRoute Adapter ────────────────────────────────────────────────

export class LocalOmniRouteAdapter implements OmniRouteAdapter {
  private profileMappings: Record<RouteProfile, ProfileMapping>;
  private telemetry: Array<{
    route_id: string;
    request: OmniRouteRequest;
    response: OmniRouteResponse;
    timestamp: string;
  }> = [];

  constructor(profileMappings?: Partial<Record<RouteProfile, ProfileMapping>>) {
    this.profileMappings = {
      ...DEFAULT_PROFILE_MAPPINGS,
      ...profileMappings,
    };
  }

  async resolve(request: OmniRouteRequest): Promise<OmniRouteResponse> {
    const startTime = Date.now();
    const routeId = `route_${crypto.randomUUID()}`;
    const mapping = this.profileMappings[request.route_profile];

    // Check governance status
    if (request.governance_status === "blocked") {
      return {
        success: false,
        route_profile: request.route_profile,
        error: "Request blocked by governance policy",
        telemetry: {
          route_id: routeId,
          resolved_at: new Date().toISOString(),
        },
      };
    }

    if (request.governance_status === "indeterminate") {
      return {
        success: false,
        route_profile: request.route_profile,
        error: "Governance status indeterminate — failing closed",
        telemetry: {
          route_id: routeId,
          resolved_at: new Date().toISOString(),
        },
      };
    }

    // Build response with local model selection
    const response: OmniRouteResponse = {
      success: true,
      provider: mapping.provider,
      model: mapping.model,
      route_profile: request.route_profile,
      resolution_latency_ms: Date.now() - startTime,
      fallback_used: false,
      telemetry: {
        route_id: routeId,
        resolved_at: new Date().toISOString(),
      },
    };

    // Record telemetry
    this.telemetry.push({
      route_id: routeId,
      request,
      response,
      timestamp: new Date().toISOString(),
    });

    return response;
  }

  async listProfiles(): Promise<
    Array<{
      profile: RouteProfile;
      healthy: boolean;
      current_provider?: string;
      current_model?: string;
      latency_p50_ms?: number;
      latency_p99_ms?: number;
    }>
  > {
    return Object.entries(this.profileMappings).map(([profile, mapping]) => ({
      profile: profile as RouteProfile,
      healthy: true, // Local adapter is always "healthy"
      current_provider: mapping.provider,
      current_model: mapping.model,
      latency_p50_ms: 50, // Local resolution is fast
      latency_p99_ms: 100,
    }));
  }

  async recordOutcome(outcome: {
    route_id: string;
    success: boolean;
    latency_ms: number;
    tokens_used?: number;
    cost_usd?: number;
    error?: string;
  }): Promise<void> {
    // Local adapter just logs — real OmniRoute would use this for optimization
    console.log("[LocalOmniRoute] Outcome recorded:", outcome);
  }

  /**
   * Get telemetry for debugging/observability.
   */
  getTelemetry() {
    return [...this.telemetry];
  }

  /**
   * Clear telemetry buffer.
   */
  clearTelemetry() {
    this.telemetry = [];
  }
}
