import { describe, it, expect } from "vitest";
import type { ModelRoute, ModelRoutingAuthority } from "@spineworkspace/contracts/infrastructure";
import { resolveConnectedModelRoute } from "./connected-model-routes";

export const hostRoute = (patch: Partial<ModelRoute> = {}): ModelRoute => ({
  route_id: "host:model-a", model_id: "model-from-host", provider_id: "host-provider",
  source_kind: "host", execution_mode: "host_execution", host_adapter: "connected-host",
  tenant_id: "tenant-a", workspace_id: "ws-a", actor_id: "user-a",
  connection_id: "connection-a", execution_binding_id: "binding-a", driver_type: "openai-compatible",
  status: "ready", authorization_state: "authorized", health_status: "healthy",
  attestation_level: "server_verified", observed_at: new Date().toISOString(), discovered_via: "host_report",
  capabilities: ["chat"], ...patch,
});
const authority: ModelRoutingAuthority = { tenantId: "tenant-a", principalId: "user-a", workspaceId: "ws-a" };
const resolve = (routes: ModelRoute[], auth = authority, intent = "chat") =>
  resolveConnectedModelRoute(auth, { intent }, routes);

describe("verified model admission", () => {
  it("preserves host handoff even without an active host", () => {
    expect(resolve([hostRoute()])).toMatchObject({ state: "resolved_host", handoffRequired: true });
  });
  it("admits a verified host-connected provider", () => {
    expect(resolve([hostRoute({ source_kind: "tenant_provider", execution_mode: "direct_inference" })])).toMatchObject({ state: "resolved_provider" });
  });
  it.each([
    { tenant_id: "tenant-other" }, { workspace_id: "ws-other" }, { actor_id: "user-other" },
    { connection_id: undefined }, { execution_binding_id: undefined }, { host_adapter: undefined },
    { status: "discovered" }, { status: undefined }, { authorization_state: "pending_consent" },
    { authorization_state: "revoked" }, { authorization_state: undefined }, { attestation_level: "self_reported" },
    { health_status: "unhealthy" }, { observed_at: "invalid" }, { expires_at: "invalid" },
    { expires_at: "2020-01-01" }, { observed_at: "2020-01-01" },
  ] as Partial<ModelRoute>[])("rejects incomplete or stale evidence %j", patch => {
    expect(resolve([hostRoute(patch)]).state).toBe("unavailable");
  });
  it("does not let missing authority satisfy actor/workspace scope", () => {
    expect(resolve([hostRoute()], { ...authority, workspaceId: undefined }).state).toBe("unavailable");
    expect(resolve([hostRoute()], { ...authority, principalId: "" }).state).toBe("authorization_denied");
  });
  it("does not let a model preference bypass admission or capability requirements", () => {
    const route = hostRoute({ authorization_state: "revoked" });
    expect(resolveConnectedModelRoute(authority, { intent: "chat", preferredModelId: route.model_id }, [route]).state).toBe("unavailable");
    expect(resolveConnectedModelRoute(authority, { intent: "vision", capabilityFloor: { requiredCapabilities: ["vision"] } }, [hostRoute()]).state).toBe("activation_required");
  });
  it("empty inventory has no platform bootstrap", () => expect(resolve([]).state).toBe("activation_required"));

  const platform = () => hostRoute({ source_kind: "platform_managed", execution_mode: "direct_inference", provider_id: "cloudflare-workers-ai", host_adapter: undefined, policy_id: "memory-policy", binding_policy_revision: "3" });
  const grant = (): ModelRoutingAuthority => ({ ...authority, platformRouteAuthorization: {
    ...authority, policyId: "memory-policy", policyRevision: "3", allowedRouteIds: [platform().route_id],
    allowedIntents: ["memory-synthesis"], expiresAt: new Date(Date.now() + 60_000).toISOString(),
  } });
  it("admits explicitly configured Cloudflare intelligence for its designated intent", () => {
    expect(resolve([platform()], grant(), "memory-synthesis").state).toBe("resolved_provider");
    expect(resolve([platform()], grant(), "chat").state).toBe("unavailable");
    expect(resolve([platform()], authority, "memory-synthesis").state).toBe("unavailable");
  });
  it.each([
    { policyRevision: "old" }, { tenantId: "other" }, { principalId: "other" },
    { workspaceId: undefined }, { expiresAt: "invalid" }, { expiresAt: "2020-01-01" }, { allowedRouteIds: [] },
  ])("rejects mismatched or expired platform policy %j", patch => {
    const auth = grant(); Object.assign(auth.platformRouteAuthorization!, patch);
    expect(resolve([platform()], auth, "memory-synthesis").state).toBe("unavailable");
  });
  it("keeps host first when a platform route is also authorized", () => {
    expect(resolve([platform(), hostRoute()], grant(), "memory-synthesis").state).toBe("resolved_host");
  });
  it("admits a verified platform_free route only under an explicit policy grant", () => {
    const free = hostRoute({
      source_kind: "platform_free",
      execution_mode: "direct_inference",
      host_adapter: undefined,
      policy_id: "memory-policy",
      binding_policy_revision: "3",
    });
    expect(resolve([free], grant(), "memory-synthesis").state).toBe("resolved_provider");
    expect(resolve([free], authority, "memory-synthesis").state).toBe("unavailable");
  });
});
