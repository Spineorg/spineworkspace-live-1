import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import {
  deriveProviderRoutes,
  parseModelsDevCatalog,
  type ModelsDevCatalog,
} from "../providers/models-dev-catalog";
import { deriveHostModelRoutes, type HostEstateReport } from "../providers/host-model-routes";
import type { IntelligenceActor } from "./contract";

export const MODELS_DEV_API_URL = "https://models.dev/api.json";

export type CatalogResult =
  | { ok: true; catalog: ModelsDevCatalog; source: string; fetchedAt: string }
  | { ok: false; message: string };

/** Fetch the Models.dev catalog. Failure is reported, never papered over with a built-in list. */
export async function fetchModelsDevCatalog(
  fetchImpl: typeof fetch = fetch,
  url: string = MODELS_DEV_API_URL
): Promise<CatalogResult> {
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) return { ok: false, message: `models.dev responded ${res.status}` };
    const catalog = parseModelsDevCatalog(await res.json());
    if (Object.keys(catalog).length === 0) {
      return { ok: false, message: "models.dev returned an empty or unparseable catalog" };
    }
    return { ok: true, catalog, source: url, fetchedAt: new Date().toISOString() };
  } catch (error) {
    return { ok: false, message: `models.dev unreachable: ${(error as Error).message}` };
  }
}

/**
 * A model connection the server has already verified for this tenant. The
 * credential itself never appears here; only whether a vaulted credential exists.
 */
export interface VerifiedModelConnection {
  connectionId: string;
  /** Models.dev provider id, e.g. "anthropic", "openai", "google". */
  providerId: string;
  baseUrl?: string;
  workspaceId?: string;
  hasCredential: boolean;
  /** When set, only these model ids are routable from this connection. */
  allowedModelIds?: string[];
}

export interface HostModelConnection {
  connectionId: string;
  report: HostEstateReport;
}

export interface RouteInventoryInput {
  actor: IntelligenceActor;
  catalog: ModelsDevCatalog;
  catalogSource: string;
  connections: VerifiedModelConnection[];
  hosts?: HostModelConnection[];
  policy: { policyId: string; policyRevision: string };
}

/**
 * Build the route inventory for one actor. Routes come only from connections
 * the tenant owns; the catalog supplies capabilities and limits, never access.
 * Host-reported models stay discovery-only: a host's self-report is not an
 * execution binding, so those routes are returned as `discovered`.
 */
export function buildRouteInventory(input: RouteInventoryInput): ModelRoute[] {
  const { actor, catalog, connections, hosts = [], policy } = input;
  const context = { tenantId: actor.tenantId, workspaceId: actor.workspaceId, actorId: actor.principalId };
  const routes: ModelRoute[] = [];

  for (const connection of connections) {
    const provider = catalog[connection.providerId];
    if (!provider || !connection.hasCredential) continue;

    const derived = deriveProviderRoutes(
      { [connection.providerId]: provider },
      () => true,
      { ...context, connectionId: connection.connectionId, baseUrl: connection.baseUrl }
    );

    for (const route of derived) {
      if (connection.allowedModelIds && !connection.allowedModelIds.includes(route.model_id)) continue;
      routes.push({
        ...route,
        source_kind: "tenant_provider",
        execution_mode: "direct_inference",
        execution_transport: "ai_sdk",
        tenant_id: actor.tenantId,
        workspace_id: actor.workspaceId ?? connection.workspaceId,
        connection_id: connection.connectionId,
        actor_id: actor.principalId,
        host_adapter: route.host_adapter ?? `ai_sdk:${connection.providerId}`,
        execution_binding_id: `${connection.connectionId}:${route.model_id}`,
        attestation_level: "server_verified",
        authorization_state: "authorized",
        binding_policy_revision: policy.policyRevision,
        policy_id: policy.policyId,
        metadata: { ...(route.metadata ?? {}), source: "models.dev", verified_at: new Date().toISOString() },
      });
    }
  }

  for (const host of hosts) {
    routes.push(
      ...deriveHostModelRoutes(host.report, catalog, {
        context: { ...context, connectionId: host.connectionId },
      })
    );
  }

  return routes;
}

export function summarizeInventory(routes: ModelRoute[]): {
  total: number;
  executable: number;
  discoveryOnly: number;
  providers: string[];
} {
  const executable = routes.filter((r) => r.status === "ready" || r.status === "eligible").length;
  return {
    total: routes.length,
    executable,
    discoveryOnly: routes.length - executable,
    providers: [...new Set(routes.map((r) => r.provider_id))].sort(),
  };
}
