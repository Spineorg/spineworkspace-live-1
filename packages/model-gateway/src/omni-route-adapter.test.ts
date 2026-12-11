/**
 * OmniRoute Adapter Tests
 *
 * Tests the route profile abstraction and local adapter implementation.
 */

import { describe, it, expect } from "vitest";
import { buildOmniRouteRequest, DEFAULT_ROUTE_PROFILES } from "./omni-route-adapter.js";
import { LocalOmniRouteAdapter } from "./local-omni-route.js";

describe("Route Profiles", () => {
  it("defines all7 route profiles", () => {
    const profiles = Object.keys(DEFAULT_ROUTE_PROFILES);
    expect(profiles).toContain("fast-interactive");
    expect(profiles).toContain("reasoning-standard");
    expect(profiles).toContain("reasoning-deep");
    expect(profiles).toContain("engineering-standard");
    expect(profiles).toContain("mcp-tool-use");
    expect(profiles).toContain("sentinel-economy");
    expect(profiles).toContain("research-cited");
    expect(profiles.length).toBe(7);
  });

  it("each profile has required configuration", () => {
    for (const [, config] of Object.entries(DEFAULT_ROUTE_PROFILES)) {
      expect(config.description).toBeTruthy();
      expect(config.typical_use_cases.length).toBeGreaterThan(0);
      expect(config.default_fallback_policy).toBeTruthy();
      expect(config.max_latency_ms).toBeGreaterThan(0);
    }
  });
});

describe("buildOmniRouteRequest", () => {
  it("builds a valid request with all required fields", () => {
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "renewal_risk_analysis",
      agent_id: "cs-twin",
      route_profile: "reasoning-standard",
      context_refs: ["spine://entities/accounts/acme"],
      data_classification: "confidential",
      execution_mode: "proposal",
      governance_status: "allowed",
      trace_id: "run-456",
    });

    expect(request.tenant_id).toBe("tenant-abc");
    expect(request.capability_id).toBe("renewal_risk_analysis");
    expect(request.route_profile).toBe("reasoning-standard");
    expect(request.governance_status).toBe("allowed");
    expect(request.execution_mode).toBe("proposal");
    expect(request.data_classification).toBe("confidential");
    expect(request.required_features).toContain("tool_calling");
    expect(request.max_latency_ms).toBe(10000);
  });

  it("uses profile defaults for fallback and latency", () => {
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "triage_classification",
      agent_id: "triage-bot",
      route_profile: "sentinel-economy",
      context_refs: [],
      data_classification: "internal",
      execution_mode: "read_only",
      governance_status: "allowed",
      trace_id: "run-789",
    });

    expect(request.fallback_policy).toBe("best_effort");
    expect(request.max_latency_ms).toBe(60000);
    expect(request.required_features).toBeUndefined(); // sentinel-economy doesn't support tools
  });
});

describe("LocalOmniRouteAdapter", () => {
  it("resolves a request successfully", async () => {
    const adapter = new LocalOmniRouteAdapter();
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "renewal_risk_analysis",
      agent_id: "cs-twin",
      route_profile: "reasoning-standard",
      context_refs: ["spine://entities/accounts/acme"],
      data_classification: "confidential",
      execution_mode: "proposal",
      governance_status: "allowed",
      trace_id: "run-456",
    });

    const response = await adapter.resolve(request);

    expect(response.success).toBe(true);
    expect(response.provider).toBe("openai");
    expect(response.model).toBe("gpt-4o");
    expect(response.route_profile).toBe("reasoning-standard");
    expect(response.telemetry.route_id).toBeTruthy();
    expect(response.telemetry.resolved_at).toBeTruthy();
  });

  it("blocks requests with governance_status=blocked", async () => {
    const adapter = new LocalOmniRouteAdapter();
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "dangerous_operation",
      agent_id: "cs-twin",
      route_profile: "reasoning-standard",
      context_refs: [],
      data_classification: "confidential",
      execution_mode: "live",
      governance_status: "blocked",
      trace_id: "run-blocked",
    });

    const response = await adapter.resolve(request);

    expect(response.success).toBe(false);
    expect(response.error).toContain("blocked");
  });

  it("fails closed on indeterminate governance", async () => {
    const adapter = new LocalOmniRouteAdapter();
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "unknown_capability",
      agent_id: "cs-twin",
      route_profile: "reasoning-standard",
      context_refs: [],
      data_classification: "confidential",
      execution_mode: "proposal",
      governance_status: "indeterminate",
      trace_id: "run-indeterminate",
    });

    const response = await adapter.resolve(request);

    expect(response.success).toBe(false);
    expect(response.error).toContain("indeterminate");
  });

  it("lists all profiles with health status", async () => {
    const adapter = new LocalOmniRouteAdapter();
    const profiles = await adapter.listProfiles();

    expect(profiles.length).toBe(7);
    for (const profile of profiles) {
      expect(profile.healthy).toBe(true);
      expect(profile.current_provider).toBeTruthy();
      expect(profile.current_model).toBeTruthy();
    }
  });

  it("records telemetry", async () => {
    const adapter = new LocalOmniRouteAdapter();
    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "test_capability",
      agent_id: "test-agent",
      route_profile: "fast-interactive",
      context_refs: [],
      data_classification: "internal",
      execution_mode: "read_only",
      governance_status: "allowed",
      trace_id: "run-telemetry",
    });

    await adapter.resolve(request);
    const telemetry = adapter.getTelemetry();

    expect(telemetry.length).toBe(1);
    expect(telemetry[0].request.capability_id).toBe("test_capability");
    expect(telemetry[0].response.success).toBe(true);
  });

  it("uses custom profile mappings when provided", async () => {
    const adapter = new LocalOmniRouteAdapter({
      "reasoning-standard": {
        provider: "anthropic",
        model: "claude-sonnet-4-20250514",
      },
    });

    const request = buildOmniRouteRequest({
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      principal_id: "user-123",
      capability_id: "test_capability",
      agent_id: "test-agent",
      route_profile: "reasoning-standard",
      context_refs: [],
      data_classification: "internal",
      execution_mode: "proposal",
      governance_status: "allowed",
      trace_id: "run-custom",
    });

    const response = await adapter.resolve(request);

    expect(response.success).toBe(true);
    expect(response.provider).toBe("anthropic");
    expect(response.model).toBe("claude-sonnet-4-20250514");
  });
});
