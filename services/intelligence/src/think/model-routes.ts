/**
 * Route inventory for the intelligence service's own model callers.
 *
 * These callers previously passed only `tenantId`, `env` and `intent` to the
 * gateway, which defaults `availableRoutes` to an empty list and `principalId` to
 * an empty string — so every call resolved to "activation required" and the
 * caller swallowed the error and returned a heuristic answer.
 *
 * This module supplies the two missing inputs from server-held facts:
 *   - the principal, asserted by the Gateway for the calling service;
 *   - the route inventory, derived from provider credentials present in the
 *     Worker environment and validated against the models.dev catalogue.
 *
 * A catalogue entry is not a route. A route exists only when a provider
 * credential is actually configured and the operator has named the model ids
 * this service may use.
 */

import {
  buildRouteInventory,
  fetchModelsDevCatalog,
  type ModelRoute,
  type VerifiedModelConnection,
} from "@spineworkspace/cloudflare-adapters";

export interface CallerScope {
  principalId: string;
  tenantId: string;
}

export type RouteInventoryOutcome =
  | {
      ok: true;
      routes: ModelRoute[];
      catalogSource: string;
      /** Resolves the server-held credential for a route. Never returned to a caller. */
      resolveCredential: (route: ModelRoute) => { apiKey: string; baseUrl?: string } | undefined;
    }
  | { ok: false; reason: "authorization_denied" | "catalog_unavailable" | "activation_required"; message: string };

/**
 * Reads the caller scope the Gateway asserts for this service.
 *
 * The Worker is bound behind the Gateway, so these headers are the service's
 * only identity input. They are still not a substitute for verified service
 * identity: full service-principal attestation remains an open gap, and this
 * function fails closed rather than defaulting to a tenant.
 */
export function resolveCallerScope(headers: Headers): CallerScope | null {
  const principalId = (headers.get("x-spine-principal-id") ?? "").trim();
  const tenantId = (headers.get("x-tenant-id") ?? "").trim();
  if (!principalId || !tenantId) return null;
  return { principalId, tenantId };
}

function configuredModelIds(env: Record<string, unknown>): string[] {
  const raw = typeof env.INTELLIGENCE_MODEL_IDS === "string" ? env.INTELLIGENCE_MODEL_IDS : "";
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export async function buildServiceRouteInventory(
  scope: CallerScope,
  env: Record<string, unknown>
): Promise<RouteInventoryOutcome> {
  const modelIds = configuredModelIds(env);
  if (modelIds.length === 0) {
    return {
      ok: false,
      reason: "activation_required",
      message:
        "No model is configured for this service. Set INTELLIGENCE_MODEL_IDS to the model ids this service may use.",
    };
  }

  const catalog = await fetchModelsDevCatalog();
  if (!catalog.ok) {
    return { ok: false, reason: "catalog_unavailable", message: catalog.message };
  }

  const connections: VerifiedModelConnection[] = [];
  for (const [providerId, provider] of Object.entries(catalog.catalog)) {
    const hasCredential = (provider.env ?? []).some((key) => Boolean(env[key]));
    if (!hasCredential) continue;
    connections.push({
      connectionId: providerId,
      providerId,
      hasCredential: true,
      allowedModelIds: modelIds,
    });
  }

  if (connections.length === 0) {
    return {
      ok: false,
      reason: "activation_required",
      message: "No provider credential is configured in this environment, so no model route can be admitted.",
    };
  }

  const routes = buildRouteInventory({
    actor: {
      principalId: scope.principalId,
      tenantId: scope.tenantId,
      profile: "service",
      roles: ["service"],
      via: "service",
    },
    catalog: catalog.catalog,
    catalogSource: catalog.source,
    connections,
    policy: { policyId: "intelligence-service-default", policyRevision: "1" },
  });

  if (routes.length === 0) {
    return {
      ok: false,
      reason: "activation_required",
      message: `None of the configured model ids (${modelIds.join(", ")}) are available on a credentialed provider.`,
    };
  }

  const resolveCredential = (route: ModelRoute) => {
    const provider = catalog.catalog[route.provider_id];
    for (const key of provider?.env ?? []) {
      const value = env[key];
      if (typeof value === "string" && value.trim()) {
        return { apiKey: value.trim(), ...(provider?.api ? { baseUrl: provider.api } : {}) };
      }
    }
    return undefined;
  };

  return { ok: true, routes, catalogSource: catalog.source, resolveCredential };
}
