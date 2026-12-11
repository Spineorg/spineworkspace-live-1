import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isVerifiedModelRoute, resolveConnectedModelRoute } from "@spineworkspace/model-gateway";
import {
  buildIntelligenceModelInventory,
  generateWithGovernedModel,
  providerCredentialBindings,
  resetIntelligenceCatalogCache,
  resolveModelPrincipal,
} from "./model-inventory";

const catalog = {
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    npm: "@openrouter/ai-sdk-provider",
    api: "https://openrouter.ai/api/v1",
    models: {
      "vendor/model-a": {
        id: "vendor/model-a",
        name: "Model A",
        tool_call: true,
        limit: { context: 128000, output: 4096 },
        cost: { input: 1, output: 2 },
      },
    },
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    api: "https://api.anthropic.com/v1",
    models: {
      "claude-test": {
        id: "claude-test",
        name: "Claude Test",
        tool_call: true,
        limit: { context: 200000, output: 8192 },
        cost: { input: 3, output: 15 },
      },
    },
  },
};

const scope = { tenantId: "tenant-a", principalId: "service:intelligence" };

function stubCatalogFetch(payload: unknown = catalog) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => payload,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("intelligence model inventory", () => {
  beforeEach(() => {
    resetIntelligenceCatalogCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetIntelligenceCatalogCache();
  });

  it("binds only providers whose declared credential is present", () => {
    const bindings = providerCredentialBindings(catalog, {
      OPENROUTER_API_KEY: "sk-or-test",
    });

    expect(Object.keys(bindings)).toEqual(["openrouter"]);
    expect(bindings.openrouter.connectionId).toBe(
      "provider-credential:openrouter:OPENROUTER_API_KEY"
    );
    expect(bindings.openrouter.credentialEnvVar).toBe("OPENROUTER_API_KEY");
  });

  it("builds admitted routes from the catalog and the deployment credentials", async () => {
    stubCatalogFetch();

    const inventory = await buildIntelligenceModelInventory({
      env: { OPENROUTER_API_KEY: "sk-or-test" },
      ...scope,
    });

    expect(inventory.catalogState).toBe("loaded");
    expect(inventory.providerCount).toBe(1);
    expect(inventory.routes).toHaveLength(1);

    const [route] = inventory.routes;
    expect(route.route_id).toBe("openrouter:vendor/model-a");
    expect(route.tenant_id).toBe("tenant-a");
    expect(route.actor_id).toBe("service:intelligence");
    expect(isVerifiedModelRoute(route)).toBe(true);
    expect(
      resolveConnectedModelRoute(
        { tenantId: "tenant-a", principalId: "service:intelligence" },
        { intent: "summarization" },
        inventory.routes
      )
    ).toMatchObject({ state: "resolved_provider" });
    expect(inventory.resolveCredential(route)).toEqual({ apiKey: "sk-or-test" });
  });

  it("returns no routes when the catalog is unreachable and nothing is cached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const inventory = await buildIntelligenceModelInventory({
      env: { OPENROUTER_API_KEY: "sk-or-test" },
      ...scope,
    });

    expect(inventory.catalogState).toBe("unavailable");
    expect(inventory.routes).toEqual([]);
  });

  it("returns no routes when no provider credential is configured", async () => {
    stubCatalogFetch();

    const inventory = await buildIntelligenceModelInventory({ env: {}, ...scope });

    expect(inventory.catalogState).toBe("loaded");
    expect(inventory.providerCount).toBe(0);
    expect(inventory.routes).toEqual([]);
  });

  it("resolves the acting principal, falling back to the service identity", () => {
    const headers = (values: Record<string, string>) => (name: string) => values[name];

    expect(resolveModelPrincipal(headers({ "x-principal-id": "user-a" }))).toBe("user-a");
    expect(resolveModelPrincipal(headers({ "x-actor-id": "user-b" }))).toBe("user-b");
    expect(resolveModelPrincipal(headers({}))).toBe("service:intelligence");
  });

  it("reports a blocked route instead of producing heuristic output", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const outcome = await generateWithGovernedModel({
      env: {},
      ...scope,
      intent: "summarization",
      prompt: "summarize this",
    });

    expect(outcome).toMatchObject({ ok: false, state: "activation_required" });
  });
});
