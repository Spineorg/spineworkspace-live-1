import { describe, it, expect } from "vitest";
import { deriveHostModelRoutes } from "./host-model-routes";
import { parseModelsDevCatalog } from "./models-dev-catalog";

describe("host-model-routes", () => {
  const sampleCatalog = parseModelsDevCatalog({
    openai: {
      id: "openai",
      name: "OpenAI",
      npm: "@ai-sdk/openai",
      models: {
        "gpt-4o": {
          id: "gpt-4o",
          name: "GPT-4o",
          reasoning: false,
          tool_call: true,
          limit: { context: 128000, output: 4096 },
          cost: { input: 2.5, output: 10.0 },
          modalities: { input: ["text", "image"], output: ["text"] },
          canonical_model_id: "openai/gpt-4o",
        },
      },
    },
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      npm: "@ai-sdk/anthropic",
      models: {
        "claude-3-7-sonnet": {
          id: "claude-3-7-sonnet",
          name: "Claude 3.7 Sonnet",
          reasoning: true,
          tool_call: true,
          limit: { context: 200000, output: 8192 },
          cost: { input: 3.0, output: 15.0 },
          canonical_model_id: "anthropic/claude-3-7-sonnet",
        },
      },
    },
    google: {
      id: "google",
      name: "Google",
      npm: "@ai-sdk/google",
      models: {
        "gemini-2.5-pro": {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          reasoning: true,
          tool_call: true,
          limit: { context: 1000000, output: 8192 },
          canonical_model_id: "google/gemini-2.5-pro",
        },
      },
    },
  });

  it("handles empty or invalid host estate report safely", () => {
    expect(deriveHostModelRoutes(null)).toEqual([]);
    expect(deriveHostModelRoutes(undefined)).toEqual([]);
    expect(deriveHostModelRoutes({})).toEqual([]);
    expect(deriveHostModelRoutes({ hosts: [] })).toEqual([]);
  });

  it.each(["hosts", "estate", "root"])("skips malformed %s entries without losing valid models", (shape) => {
    const entries = {
      missing: null,
      list: [],
      numeric: { id: 12, models: [{ model_id: "gpt-4o" }] },
      empty: { id: " ", models: [{ model_id: "gpt-4o" }] },
      cursor: {
        id: "cursor",
        host_family: "cursor",
        models: [null, [], { model_id: 12 }, { model_id: " " }, { model_id: "gpt-4o" }],
      },
    };
    const report = shape === "root" ? entries : { [shape]: entries };

    expect(deriveHostModelRoutes(report, sampleCatalog)).toMatchObject([
      { route_id: "host:cursor:gpt-4o", provider_id: "openai", status: "discovered" },
    ]);
    expect(deriveHostModelRoutes({ hosts: Object.values(entries) }, sampleCatalog)).toHaveLength(1);
  });

  it("derives a discovered xAI route from a Grok host report", () => {
    const catalog = parseModelsDevCatalog({
      xai: {
        id: "xai",
        name: "xAI",
        npm: "@ai-sdk/xai",
        models: {
          "grok-4": {
            id: "grok-4",
            name: "Grok 4",
            reasoning: true,
            tool_call: true,
            canonical_model_id: "xai/grok-4",
          },
        },
      },
    });
    const routes = deriveHostModelRoutes(
      {
        hosts: [
          {
            id: "grok",
            host_family: "grok",
            models: [{ model_id: "grok-4", is_active_model: true, attestation_level: "self_reported" }],
          },
        ],
      },
      catalog,
    );
    expect(routes).toMatchObject([
      {
        route_id: "host:grok:grok-4",
        provider_id: "grok",
        host_family: "grok",
        status: "discovered",
        capabilities: ["chat", "tools", "reasoning"],
        metadata: { source: "models.dev" },
      },
    ]);
  });

  it("derives discovered route for host-reported model without execution adapter", () => {
    const hostEstate = {
      hosts: [
        {
          id: "claude-desktop",
          host_family: "claude",
          models: [
            {
              model_id: "claude-3-7-sonnet",
              is_active_model: true,
              attestation_level: "self_reported",
            },
          ],
        },
      ],
    };

    // No execution adapter configured
    const routes = deriveHostModelRoutes(hostEstate, sampleCatalog, {
      hasExecutionAdapter: () => false,
    });

    expect(routes).toHaveLength(1);
    const r = routes[0];
    expect(r.route_id).toBe("host:claude-desktop:claude-3-7-sonnet");
    expect(r.model_id).toBe("claude-3-7-sonnet");
    expect(r.source_kind).toBe("host");
    expect(r.host_adapter).toBe("claude-desktop");
    expect(r.host_family).toBe("claude");
    expect(r.status).toBe("discovered"); // Discovered, not ready!
    expect(r.authorization_state).toBe("pending_consent");
    expect(r.execution_binding_id).toBeUndefined();

    // Metadata enriched from models.dev
    expect(r.metadata?.source).toBe("models.dev");
    expect(r.capabilities).toContain("reasoning");
    expect(r.capabilities).toContain("tools");
    expect(r.context_window).toBe(200000);
  });

  it("does not manufacture execution authority from an adapter hint", () => {
    const hostEstate = {
      hosts: [
        {
          id: "opencode",
          host_family: "opencode",
          models: [
            {
              model_id: "gpt-4o",
              is_active_model: true,
              attestation_level: "server_verified",
            },
          ],
        },
      ],
    };

    const routes = deriveHostModelRoutes(hostEstate, sampleCatalog, {
      hasExecutionAdapter: (hostId) => hostId === "opencode",
    });

    expect(routes).toHaveLength(1);
    const r = routes[0];
    expect(r.route_id).toBe("host:opencode:gpt-4o");
    expect(r.status).toBe("discovered");
    expect(r.authorization_state).toBe("pending_consent");
    expect(r.health_status).toBe("degraded");
    expect(r.execution_binding_id).toBeUndefined();
  });

  it("retains Cursor model provenance without inventing a subscription", () => {
    const routes = deriveHostModelRoutes(
      {
        hosts: [
          {
            id: "cursor",
            host_family: "cursor",
            models: [{ model_id: "gpt-4o", attestation_level: "server_verified" }],
          },
        ],
      },
      sampleCatalog
    );

    expect(routes).toHaveLength(1);
    expect(routes[0].metadata).not.toHaveProperty("subscription_plan");
    expect(routes[0].metadata).not.toHaveProperty("subscription_source");
    expect(routes[0].host_family).toBe("cursor");
    expect(routes[0].canonical_model_id).toBe("openai/gpt-4o");
    expect(routes[0].status).toBe("discovered");
  });

  it("prefers Google metadata for reported Antigravity models without inferring a plan", () => {
    const routes = deriveHostModelRoutes(
      {
        hosts: [
          {
            id: "antigravity",
            host_family: "antigravity",
            models: [{ model_id: "gemini-2.5-pro" }],
          },
        ],
      },
      sampleCatalog
    );

    expect(routes).toHaveLength(1);
    expect(routes[0].metadata).not.toHaveProperty("subscription_plan");
    expect(routes[0].metadata).not.toHaveProperty("subscription_source");
    expect(routes[0].host_family).toBe("antigravity");
    expect(routes[0].canonical_model_id).toBe("google/gemini-2.5-pro");
    expect(routes[0].metadata?.source).toBe("models.dev");
    expect(routes[0].status).toBe("discovered");
  });

  it("resolves Cursor plan models from the catalog without granting execution", () => {
    const hostEstate = {
      hosts: [
        {
          id: "cursor",
          host_family: "cursor",
          models: [{ model_id: "gpt-4o", is_active_model: true, attestation_level: "self_reported" }],
        },
      ],
    };

    const routes = deriveHostModelRoutes(hostEstate, sampleCatalog, {
      hasExecutionAdapter: () => true,
    });

    expect(routes).toHaveLength(1);
    expect(routes[0]?.provider_id).toBe("openai");
    expect(routes[0]?.host_family).toBe("cursor");
    expect(routes[0]?.status).toBe("discovered");
    expect(routes[0]?.authorization_state).toBe("pending_consent");
    expect(routes[0]?.execution_binding_id).toBeUndefined();
  });

  it("prefers Google metadata for Antigravity plan models", () => {
    const catalog = parseModelsDevCatalog({
      openai: {
        id: "openai",
        name: "OpenAI",
        models: {
          "shared-model": { id: "shared-model", name: "OpenAI shared", canonical_model_id: "openai/shared-model" },
        },
      },
      google: {
        id: "google",
        name: "Google",
        models: {
          "shared-model": { id: "shared-model", name: "Gemini shared", canonical_model_id: "google/shared-model" },
        },
      },
    });
    const routes = deriveHostModelRoutes(
      {
        hosts: [
          {
            id: "antigravity",
            host_family: "antigravity",
            models: [{ model_id: "shared-model", attestation_level: "self_reported" }],
          },
        ],
      },
      catalog,
    );

    expect(routes[0]?.provider_id).toBe("google");
    expect(routes[0]?.canonical_model_id).toBe("google/shared-model");
    expect(routes[0]?.status).toBe("discovered");
    expect(routes[0]?.execution_binding_id).toBeUndefined();
  });

  it("preserves uncataloged host models without fabricating metadata", () => {
    const hostEstate = {
      hosts: [
        {
          id: "custom-local-host",
          host_family: "custom",
          models: [
            {
              model_id: "fine-tuned-llama-7b",
              is_active_model: true,
            },
          ],
        },
      ],
    };

    const routes = deriveHostModelRoutes(hostEstate, sampleCatalog, {
      hasExecutionAdapter: () => true,
    });

    expect(routes).toHaveLength(1);
    const r = routes[0];
    expect(r.model_id).toBe("fine-tuned-llama-7b");
    expect(r.metadata?.source).toBe("host_report");
    expect(r.metadata?.supports_reasoning).toBeUndefined();
    expect(r.capabilities).toEqual(["chat"]); // Base only, zero fabricated tools/vision/reasoning!
    expect(r.context_window).toBeUndefined();
  });
});
