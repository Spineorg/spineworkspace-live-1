/**
 * Joins catalog-derived provider routes to the deployment's server-held
 * credential bindings.
 *
 * A models.dev catalog entry proves a model exists. It does not prove this
 * deployment may execute it. For a provider route the only execution evidence
 * that exists is the server-held credential that will sign the request, so that
 * binding supplies the route's evidence: `connection_id` and
 * `execution_binding_id` name the credential binding, and `host_adapter` names
 * the AI SDK driver that will execute the route.
 */

import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import type { ResolvedModelCredential } from "../ai-sdk-factory";

export interface ProviderCredentialBinding {
  /** Stable identity of the server-held credential, e.g. `provider-credential:openrouter:OPENROUTER_API_KEY`. */
  connectionId: string;
  /** Env var that supplies the credential. A name, never a value. */
  credentialEnvVar: string;
  apiKey: string;
  baseUrl?: string;
}

export interface ProviderRouteScope {
  tenantId: string;
  actorId: string;
  workspaceId?: string;
}

/** The AI SDK driver package is the adapter that executes a provider route. */
export function providerDriverAdapterId(
  driverType: ModelRoute["driver_type"]
): string | undefined {
  return driverType && driverType !== "unsupported" && driverType !== "custom"
    ? `ai-sdk:${driverType}`
    : undefined;
}

/**
 * Binds catalog routes to credential bindings and scopes them to one tenant and
 * principal. Routes without a binding or a supported driver are dropped: no
 * credential means no execution authority, so they must not enter inventory.
 */
export function bindProviderRoutes(
  routes: ModelRoute[],
  bindings: Record<string, ProviderCredentialBinding>,
  scope: ProviderRouteScope
): ModelRoute[] {
  const bound: ModelRoute[] = [];

  for (const route of routes) {
    const binding = bindings[route.provider_id];
    const hostAdapter = providerDriverAdapterId(route.driver_type);
    if (!binding || !hostAdapter) continue;

    bound.push({
      ...route,
      // Executed with this tenant's own server-held credential, so the route is
      // a tenant provider route regardless of the model's list price.
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      execution_transport: "ai_sdk",
      connection_id: binding.connectionId,
      execution_binding_id: binding.connectionId,
      host_adapter: hostAdapter,
      base_url: route.base_url || binding.baseUrl,
      tenant_id: scope.tenantId,
      actor_id: scope.actorId,
      workspace_id: scope.workspaceId,
    });
  }

  return bound;
}

/** Credentials are keyed by connection_id, never by provider name. */
export function createProviderCredentialResolver(
  bindings: Record<string, ProviderCredentialBinding>
): (route: ModelRoute) => ResolvedModelCredential | undefined {
  const byConnection = new Map<string, ResolvedModelCredential>();
  for (const binding of Object.values(bindings)) {
    byConnection.set(binding.connectionId, { apiKey: binding.apiKey });
  }
  return (route) =>
    route.connection_id ? byConnection.get(route.connection_id) : undefined;
}
