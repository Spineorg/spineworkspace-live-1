import { describe, expect, it } from "vitest";
import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import {
  bindProviderRoutes,
  createProviderCredentialResolver,
  providerDriverAdapterId,
  type ProviderCredentialBinding,
} from "./provider-route-bindings";
import { isVerifiedModelRoute, resolveConnectedModelRoute } from "../connected-model-routes";

const catalogRoute = (patch: Partial<ModelRoute> = {}): ModelRoute => ({
  route_id: "openrouter:model-a",
  model_id: "model-a",
  provider_id: "openrouter",
  driver_type: "openai-compatible",
  base_url: "https://openrouter.ai/api/v1",
  source_kind: "tenant_provider",
  execution_mode: "direct_inference",
  observed_at: new Date().toISOString(),
  discovered_via: "provider_catalog",
  attestation_level: "server_verified",
  authorization_state: "authorized",
  health_status: "healthy",
  status: "ready",
  capabilities: ["chat"],
  ...patch,
});

const bindings: Record<string, ProviderCredentialBinding> = {
  openrouter: {
    connectionId: "provider-credential:openrouter:OPENROUTER_API_KEY",
    credentialEnvVar: "OPENROUTER_API_KEY",
    apiKey: "sk-or-test",
    baseUrl: "https://openrouter.ai/api/v1",
  },
};

const scope = { tenantId: "tenant-a", actorId: "service:intelligence" };

describe("provider route bindings", () => {
  it("supplies the execution evidence a catalog route cannot carry", () => {
    const [bound] = bindProviderRoutes([catalogRoute()], bindings, scope);

    expect(bound.connection_id).toBe("provider-credential:openrouter:OPENROUTER_API_KEY");
    expect(bound.execution_binding_id).toBe("provider-credential:openrouter:OPENROUTER_API_KEY");
    expect(bound.host_adapter).toBe("ai-sdk:openai-compatible");
    expect(bound.execution_transport).toBe("ai_sdk");
    expect(bound.tenant_id).toBe("tenant-a");
    expect(bound.actor_id).toBe("service:intelligence");
  });

  it("drops routes with no credential binding or no executable driver", () => {
    expect(bindProviderRoutes([catalogRoute({ provider_id: "anthropic" })], bindings, scope)).toEqual([]);
    expect(bindProviderRoutes([catalogRoute({ driver_type: "unsupported" })], bindings, scope)).toEqual([]);
    expect(bindProviderRoutes([catalogRoute({ driver_type: "custom" })], bindings, scope)).toEqual([]);
  });

  it("keeps a free model as a tenant provider route because the tenant credential executes it", () => {
    const [bound] = bindProviderRoutes([catalogRoute({ source_kind: "platform_free" })], bindings, scope);
    expect(bound.source_kind).toBe("tenant_provider");
  });

  it("produces routes that pass the structural gate and resolve for the scoped principal", () => {
    const routes = bindProviderRoutes([catalogRoute()], bindings, scope);

    expect(isVerifiedModelRoute(routes[0])).toBe(true);
    expect(
      resolveConnectedModelRoute(
        { tenantId: "tenant-a", principalId: "service:intelligence" },
        { intent: "summarization" },
        routes
      )
    ).toMatchObject({ state: "resolved_provider" });
  });

  it("does not resolve for a different tenant or principal", () => {
    const routes = bindProviderRoutes([catalogRoute()], bindings, scope);

    expect(
      resolveConnectedModelRoute(
        { tenantId: "tenant-b", principalId: "service:intelligence" },
        { intent: "summarization" },
        routes
      ).state
    ).toBe("unavailable");
    expect(
      resolveConnectedModelRoute(
        { tenantId: "tenant-a", principalId: "someone-else" },
        { intent: "summarization" },
        routes
      ).state
    ).toBe("unavailable");
  });

  it("resolves credentials by connection id, never by provider name", () => {
    const resolveCredential = createProviderCredentialResolver(bindings);
    const [bound] = bindProviderRoutes([catalogRoute()], bindings, scope);

    expect(resolveCredential(bound)).toEqual({ apiKey: "sk-or-test" });
    expect(resolveCredential({ ...bound, connection_id: "provider-credential:other" })).toBeUndefined();
    expect(resolveCredential({ ...bound, connection_id: undefined })).toBeUndefined();
  });

  it("names the AI SDK driver as the adapter and refuses unknown drivers", () => {
    expect(providerDriverAdapterId("anthropic")).toBe("ai-sdk:anthropic");
    expect(providerDriverAdapterId("unsupported")).toBeUndefined();
    expect(providerDriverAdapterId("custom")).toBeUndefined();
    expect(providerDriverAdapterId(undefined)).toBeUndefined();
  });
});
