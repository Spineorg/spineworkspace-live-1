import { describe, it, expect, vi } from "vitest";
import {
  createAISDKLanguageModel,
  resolveProviderBaseUrl,
  DEFAULT_PROVIDER_BASE_URLS,
} from "./ai-sdk-factory";
import { UniversalAISDKGenerator } from "./universal-generator";
import { createTenantModelGateway } from "./tenant-model-gateway";
import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";

// Mock AI SDK generateText and streamText
vi.mock("ai", () => {
  return {
    generateText: vi.fn().mockResolvedValue({
      text: "Simulated response from model",
      usage: {
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      },
    }),
    streamText: vi.fn().mockReturnValue({
      textStream: (async function* () {
        yield "Hello ";
        yield "world";
      })(),
    }),
  };
});

describe("ai-sdk-factory", () => {
  it("resolves default provider base URLs correctly", () => {
    const deepseekRoute: ModelRoute = {
      route_id: "r-1",
      model_id: "deepseek-chat",
      provider_id: "deepseek",
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    expect(resolveProviderBaseUrl(deepseekRoute)).toBe(DEFAULT_PROVIDER_BASE_URLS.deepseek);

    // Overridden by route base_url
    const customRoute: ModelRoute = {
      ...deepseekRoute,
      base_url: "https://my-proxy.company.internal/v1",
    };
    expect(resolveProviderBaseUrl(customRoute)).toBe("https://my-proxy.company.internal/v1");

    // Overridden by credential baseUrl
    expect(
      resolveProviderBaseUrl(customRoute, { baseUrl: "https://credential-override.com/v1" })
    ).toBe("https://credential-override.com/v1");
  });

  it("instantiates language models for OpenAI-compatible providers", () => {
    const route: ModelRoute = {
      route_id: "openrouter:meta-llama/llama-3.3-70b-instruct:free",
      model_id: "meta-llama/llama-3.3-70b-instruct:free",
      provider_id: "openrouter",
      driver_type: "openai-compatible",
      source_kind: "platform_free",
      execution_mode: "direct_inference",
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    const model = createAISDKLanguageModel(route, { apiKey: "test-key" });
    expect(model).toMatchObject({
      modelId: "meta-llama/llama-3.3-70b-instruct:free",
      provider: expect.stringContaining("openrouter"),
    });
  });

  it("instantiates language models for Anthropic with verbatim model ID", () => {
    const route: ModelRoute = {
      route_id: "anthropic:claude-3-5-sonnet-20241022",
      model_id: "claude-3-5-sonnet-20241022",
      provider_id: "anthropic",
      driver_type: "anthropic",
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    const model = createAISDKLanguageModel(route, { apiKey: "sk-ant-test" });
    expect(model).toMatchObject({
      modelId: "claude-3-5-sonnet-20241022",
      provider: "anthropic.messages",
    });
  });

  it("instantiates language models for Google with cleaned model ID", () => {
    const route: ModelRoute = {
      route_id: "google:models/gemini-2.0-flash-exp",
      model_id: "models/gemini-2.0-flash-exp",
      provider_id: "google",
      driver_type: "google",
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    const model = createAISDKLanguageModel(route, { apiKey: "test-key" });
    expect(model).toMatchObject({ modelId: "gemini-2.0-flash-exp" });
  });
});

describe("UniversalAISDKGenerator", () => {
  it("generates text and accurately calculates cost basis", async () => {
    const route: ModelRoute = {
      route_id: "deepseek:deepseek-chat",
      model_id: "deepseek-chat",
      provider_id: "deepseek",
      driver_type: "openai-compatible",
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      cost_basis: {
        inputPerMillion: 2,
        outputPerMillion: 8,
        currency: "USD",
      },
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    const generator = new UniversalAISDKGenerator({
      route,
      credential: { apiKey: "test-key" },
    });

    const response = await generator.generate({
      prompt: "Explain quantum computing",
    });

    expect(response.content).toBe("Simulated response from model");
    expect(response.model).toBe("deepseek-chat");
    expect(response.provider).toBe("deepseek");

    // 100 prompt tokens * $2/M = 0.0002
    // 50 completion tokens * $8/M = 0.0004
    // total = 0.0006
    expect(response.cost).toBeCloseTo(0.0006, 6);
  });

  it("streams text chunks successfully", async () => {
    const route: ModelRoute = {
      route_id: "groq:llama-3.3-70b-versatile",
      model_id: "llama-3.3-70b-versatile",
      provider_id: "groq",
      driver_type: "openai-compatible",
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      observed_at: new Date().toISOString(),
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
    };

    const generator = new UniversalAISDKGenerator({ route, credential: { apiKey: "connection-key" } });
    const chunks: string[] = [];

    for await (const chunk of generator.stream({ prompt: "Hi" })) {
      if (chunk.content) chunks.push(chunk.content);
    }

    expect(chunks).toEqual(["Hello ", "world"]);
  });
});

describe("AI SDK transport boundaries", () => {
  const route: ModelRoute = { route_id: "gateway", model_id: "catalog-model", provider_id: "anthropic", driver_type: "openai-compatible", source_kind: "platform_managed", execution_mode: "platform_gateway", observed_at: new Date().toISOString(), discovered_via: "provider_catalog", attestation_level: "server_verified" };
  it("uses the explicitly admitted protocol and gateway endpoint", () => {
    const credential = { apiKey: "scoped", baseUrl: "https://gateway.ai.cloudflare.com/v1/account/gateway/compat" };
    expect(createAISDKLanguageModel(route, credential).provider).toBe("anthropic.chat");
    expect(resolveProviderBaseUrl(route, credential)).toBe(credential.baseUrl);
  });
  it("rejects gateway routes without an endpoint", () => expect(() => createAISDKLanguageModel(route, { apiKey: "key" })).toThrow(/endpoint/));
  it("rejects native binding routes at the SDK boundary", () => expect(() => createAISDKLanguageModel({ ...route, execution_transport: "workers_ai_binding" }, { apiKey: "key" })).toThrow(/binding transport/));
  it("rejects host execution at the SDK boundary", () => expect(() => createAISDKLanguageModel({ ...route, execution_mode: "host_execution" }, { apiKey: "key" })).toThrow(/HANDOFF/));
  it("does not use SDK environment credentials", () => expect(() => createAISDKLanguageModel(route)).toThrow(/credential/));
  it("does not send model requests to the Spine product gateway when inference configuration is missing", async () => {
    const gateway = createTenantModelGateway({
      tenantId: "tenant-a",
      principalId: "user-a",
      env: { CLOUDFLARE_GATEWAY_URL: "https://gateway.spineworkspace.com" },
      availableRoutes: [{
        ...route,
        tenant_id: "tenant-a",
        actor_id: "user-a",
        connection_id: "connection-a",
        execution_binding_id: "binding-a",
        policy_id: "policy-a",
        binding_policy_revision: "1",
        status: "ready",
        authorization_state: "authorized",
        health_status: "healthy",
      }],
      platformRouteAuthorization: {
        tenantId: "tenant-a",
        principalId: "user-a",
        policyId: "policy-a",
        policyRevision: "1",
        allowedRouteIds: [route.route_id],
        allowedIntents: ["reasoning"],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      resolveCredential: () => ({ apiKey: "scoped-key" }),
    });

    await expect(gateway.generate({ prompt: "hello" })).rejects.toThrow("Explicit AI Gateway endpoint required");
    await expect(gateway.stream!({ prompt: "hello" })[Symbol.asyncIterator]().next())
      .rejects.toThrow("Explicit AI Gateway endpoint required");
  });
});

it("does not send a Cloudflare HTTP route to OpenAI when its endpoint is missing", () => {
  const route: ModelRoute = { route_id: "cf-http", model_id: "catalog-cf-model", provider_id: "cloudflare-workers-ai", driver_type: "openai-compatible", source_kind: "platform_managed", execution_mode: "direct_inference", execution_transport: "ai_sdk", observed_at: new Date().toISOString(), discovered_via: "provider_catalog", attestation_level: "server_verified" };
  expect(() => createAISDKLanguageModel(route, { apiKey: "scoped" })).toThrow(/endpoint/);
});
