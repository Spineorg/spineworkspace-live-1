import { describe, it, expect } from "vitest";
import {
  parseModelsDevCatalog,
  npmToDriver,
  deriveProviderRoutes,
} from "./models-dev-catalog";

describe("models-dev-catalog", () => {
  const sampleCatalog = {
    openai: {
      id: "openai",
      name: "OpenAI",
      env: ["OPENAI_API_KEY"],
      npm: "@ai-sdk/openai",
      models: {
        "gpt-test-model": {
          id: "gpt-test-model",
          name: "GPT Test Model",
          reasoning: true,
          tool_call: true,
          structured_output: true,
          limit: { context: 128000, output: 4096 },
          cost: { input: 2.5, output: 10.0 },
          modalities: { input: ["text", "image"], output: ["text"] },
          canonical_model_id: "openai/gpt-test-model",
        },
      },
    },
    unsupported_provider: {
      id: "unsupported_provider",
      name: "Unsupported AI",
      env: ["UNSUPPORTED_KEY"],
      npm: "@unknown/custom-sdk",
      models: {
        "unknown-model-1": {
          id: "unknown-model-1",
          name: "Unknown Model 1",
          tool_call: false,
        },
      },
    },
  };

  it("safely parses valid catalog JSON and handles malformed inputs", () => {
    expect(parseModelsDevCatalog(null)).toEqual({});
    expect(parseModelsDevCatalog("invalid string")).toEqual({});
    expect(parseModelsDevCatalog([])).toEqual({});

    const parsed = parseModelsDevCatalog(sampleCatalog);
    expect(parsed.openai).toBeDefined();
    expect(parsed.openai.name).toBe("OpenAI");
    expect(parsed.openai.models?.["gpt-test-model"]?.reasoning).toBe(true);
    expect(parsed.openai.models?.["gpt-test-model"]?.cost?.input).toBe(2.5);
  });

  it("strictly maps known npm drivers and marks unknown ones as unsupported", () => {
    expect(npmToDriver("@ai-sdk/openai")).toBe("openai");
    expect(npmToDriver("@ai-sdk/anthropic")).toBe("anthropic");
    expect(npmToDriver("@ai-sdk/google")).toBe("google");
    expect(npmToDriver("@ai-sdk/perplexity")).toBe("openai-compatible");
    expect(npmToDriver("@ai-sdk/openai-compatible")).toBe("openai-compatible");
    expect(npmToDriver("@unknown/custom-sdk")).toBe("unsupported");
    expect(npmToDriver("")).toBe("unsupported");
    expect(npmToDriver(undefined)).toBe("unsupported");
  });

  it("derives routes only for credentialed providers", () => {
    const catalog = parseModelsDevCatalog(sampleCatalog);

    // No credentials present -> zero routes
    const routesNoCreds = deriveProviderRoutes(catalog, () => false);
    expect(routesNoCreds).toHaveLength(0);

    // OpenAI credential present
    const routes = deriveProviderRoutes(catalog, (envVars) =>
      envVars.includes("OPENAI_API_KEY")
    );
    expect(routes).toHaveLength(1);

    const r = routes[0];
    expect(r.route_id).toBe("openai:gpt-test-model");
    expect(r.model_id).toBe("gpt-test-model");
    expect(r.provider_id).toBe("openai");
    expect(r.driver_type).toBe("openai");
    expect(r.status).toBe("ready");
    expect(r.authorization_state).toBe("authorized");
    expect(r.capabilities).toContain("chat");
    expect(r.capabilities).toContain("tools");
    expect(r.capabilities).toContain("reasoning");
    expect(r.capabilities).toContain("vision");
    expect(r.cost_basis?.inputPerMillion).toBe(2.5);
    expect(r.metadata?.source).toBe("models.dev");
    expect(r.discovery?.source).toBe("provider_catalog");
  });

  it("marks routes with unsupported drivers as unavailable", () => {
    const catalog = parseModelsDevCatalog(sampleCatalog);

    // Credential present for unsupported provider
    const routes = deriveProviderRoutes(catalog, (envVars) =>
      envVars.includes("UNSUPPORTED_KEY")
    );
    expect(routes).toHaveLength(1);

    const r = routes[0];
    expect(r.driver_type).toBe("unsupported");
    expect(r.status).toBe("unavailable");
    expect(r.authorization_state).toBe("denied");
  });
});
