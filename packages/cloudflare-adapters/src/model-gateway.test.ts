import { describe, it, expect, vi } from "vitest";
import { createCloudflareModelGateway } from "./model-gateway";
import type { ModelRoute, ModelRoutingAuthority } from "@spineworkspace/contracts/infrastructure";
const route: ModelRoute = {
  route_id: "memory-route", model_id: "catalog-selected-worker-model", provider_id: "cloudflare-workers-ai",
  source_kind: "platform_managed", execution_mode: "direct_inference", execution_transport: "workers_ai_binding", tenant_id: "t", actor_id: "u",
  connection_id: "cf-connection", execution_binding_id: "cf-binding", policy_id: "memory", binding_policy_revision: "2",
  status: "ready", authorization_state: "authorized", attestation_level: "server_verified", health_status: "healthy",
  observed_at: new Date().toISOString(), discovered_via: "provider_catalog",
};
const authority: ModelRoutingAuthority = { tenantId: "t", principalId: "u", platformRouteAuthorization: {
  tenantId: "t", principalId: "u", policyId: "memory", policyRevision: "2", allowedRouteIds: [route.route_id],
  allowedIntents: ["memory-synthesis"], expiresAt: new Date(Date.now() + 60_000).toISOString(),
} };
describe("Cloudflare explicit intelligence admission", () => {
  it("does not infer a model from Workers binding, gateway ID or API keys", async () => {
    const run = vi.fn();
    const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", openaiApiKey: "key", aiGatewayId: "gateway", authority });
    await expect(gateway.generate({ prompt: "hello" })).rejects.toThrow(/Route inventory not supplied/);
    expect(run).not.toHaveBeenCalled();
  });
  it("executes the explicitly admitted Workers model and server intent", async () => {
    const run = vi.fn().mockResolvedValue({ response: "synthesis" });
    const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", availableRoutes: [route], authority, intent: "memory-synthesis" });
    expect(await gateway.generate({ prompt: "memory", maxTokens: 80, metadata: { intent: "chat" } })).toMatchObject({ content: "synthesis", model: route.model_id });
    expect(run).toHaveBeenCalledWith(route.model_id, { messages: [{ role: "user", content: "memory" }], max_tokens: 80 });
  });
  it("rejects platform execution outside its designated intent", async () => {
    const run = vi.fn();
    const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", availableRoutes: [route], authority, intent: "chat" });
    await expect(gateway.generate({ prompt: "hello", metadata: { intent: "memory-synthesis" } })).rejects.toThrow(/unavailable/);
    expect(run).not.toHaveBeenCalled();
  });
  it("does not infer authority from request metadata", async () => {
    const run = vi.fn();
    const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", availableRoutes: [route], intent: "memory-synthesis" });
    await expect(gateway.generate({ prompt: "hello", metadata: { tenantId: "t", userId: "u" } })).rejects.toThrow(/Authorization denied/);
    expect(run).not.toHaveBeenCalled();
  });
});

it("does not substitute SDK credentials when an admitted native binding is absent", async () => {
  const gateway = createCloudflareModelGateway({ authority, availableRoutes: [route], intent: "memory-synthesis", credentialsByProvider: { "cf-connection": { apiKey: "key" } } });
  await expect(gateway.generate({ prompt: "memory" })).rejects.toThrow(/binding unavailable/);
});
it("rejects a mismatched native execution binding", async () => {
  const run = vi.fn();
  const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "another-binding", authority, availableRoutes: [route], intent: "memory-synthesis" });
  await expect(gateway.generate({ prompt: "memory" })).rejects.toThrow(/transport/);
  expect(run).not.toHaveBeenCalled();
});
it("retains prompt with system-only messages and reports unknown cost honestly", async () => {
  const run = vi.fn().mockResolvedValue({ response: "synthesis" });
  const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", authority, availableRoutes: [route], intent: "memory-synthesis" });
  const result = await gateway.generate({ prompt: "memory", messages: [{ role: "system", content: "rules" }] });
  expect(run).toHaveBeenCalledWith(route.model_id, { messages: [{ role: "system", content: "rules" }, { role: "user", content: "memory" }] });
  expect(result.cost).toBeUndefined();
});

it("keeps an explicitly admitted AI Gateway route on AI SDK even with a Workers binding", async () => {
  const run = vi.fn();
  const gatewayRoute: ModelRoute = { ...route, provider_id: "anthropic", execution_mode: "platform_gateway", execution_transport: "ai_sdk", driver_type: "openai-compatible", base_url: "https://gateway.ai.cloudflare.com/v1/account/gateway/compat" };
  const resolveCredential = vi.fn().mockResolvedValue({ apiKey: "scoped-key", baseUrl: gatewayRoute.base_url });
  const gateway = createCloudflareModelGateway({ ai: { run }, workersAiBindingId: "cf-binding", authority, availableRoutes: [gatewayRoute], intent: "memory-synthesis", resolveCredential });
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    id: "test-response", object: "chat.completion", created: 1, model: route.model_id,
    choices: [{ index: 0, message: { role: "assistant", content: "gateway response" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
  }), { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await gateway.generate({ prompt: "memory" })).toMatchObject({ content: "gateway response", model: route.model_id });
    expect(resolveCredential).toHaveBeenCalledWith(gatewayRoute);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0][0])).toBe(`${gatewayRoute.base_url}/chat/completions`);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).model).toBe(route.model_id);
    expect(run).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
