/**
 * Read-only Monitor & Operator runtime aggregation helper for apps/admin.
 * Shares contract version `2026-11-28.platform-runtime.v1` with Platform and Agentic Home.
 */

import { getEffectiveConfigHealth, getReadiness, gatewayOrigin } from "./gateway";

export const PLATFORM_RUNTIME_CONTRACT_VERSION = "2026-11-28.platform-runtime.v1" as const;
export const SPINE_MARKETPLACE_REPO_URL =
  "https://github.com/NirmalPrinceJ/spine-marketplace" as const;
export const SPINE_MARKETPLACE_CATALOG_RAW_URL =
  "https://raw.githubusercontent.com/NirmalPrinceJ/spine-marketplace/main/marketplace/catalog.json" as const;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export const REGISTERED_INTERNAL_SERVICES = [
  "spine",
  "govern",
  "signals",
  "pipeline",
  "connector",
  "mcp-connector",
  "loader",
  "connector-sync",
  "knowledge",
  "continuity",
  "intelligence",
  "iw-agent-runtime",
  "hermes",
  "workflow",
  "mcp-pool",
  "context-fetch",
  "projection",
  "schema-ai",
  "agent-registry",
  "task-management",
  "webhook-ingress",
  "marketplace-installation",
  "integration-management-mcp",
  "provider-management-mcp",
  "twin-orchestrator",
  "mcp-gateway",
  "tenants",
  "gateway",
] as const;

export const BUNDLED_INTERNAL_SERVICES = [
  { id: "admin", bundledInto: "gateway" },
  { id: "billing", bundledInto: "gateway" },
  { id: "normalizer", bundledInto: "pipeline" },
  { id: "store", bundledInto: "connector" },
] as const;

export async function buildAdminMonitorRuntimeSnapshot(fetchImpl: typeof fetch = fetch) {
  const [readiness, configHealth, repoCatalogRes] = await Promise.all([
    getReadiness(),
    getEffectiveConfigHealth(),
    fetchImpl(SPINE_MARKETPLACE_CATALOG_RAW_URL, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    })
      .then(async (r) => ({
        ok: r.ok,
        data: (await r.json().catch(() => null)) as Record<string, unknown> | null,
      }))
      .catch(() => ({ ok: false, data: null })),
  ]);

  const repoCounts =
    repoCatalogRes.ok &&
    repoCatalogRes.data &&
    typeof repoCatalogRes.data.counts === "object" &&
    repoCatalogRes.data.counts
      ? (repoCatalogRes.data.counts as Record<string, number>)
      : {};
  const counts = {
    external: typeof repoCounts.external === "number" ? repoCounts.external : 224,
    internal: typeof repoCounts.internal === "number" ? repoCounts.internal : 157,
    distribution: typeof repoCounts.distribution === "number" ? repoCounts.distribution : 10,
    domainPacks: typeof repoCounts.domainPacks === "number" ? repoCounts.domainPacks : 13,
    domainSkills: typeof repoCounts.domainSkills === "number" ? repoCounts.domainSkills : 42,
    domainWorkflows: typeof repoCounts.domainWorkflows === "number" ? repoCounts.domainWorkflows : 28,
  };
  const catalogVersion =
    typeof repoCatalogRes.data?.version === "string"
      ? repoCatalogRes.data.version
      : "spine-marketplace-export.v1";
  const publishedAt =
    typeof repoCatalogRes.data?.publishedAt === "string"
      ? repoCatalogRes.data.publishedAt
      : "2026-11-25";
  const marketplaceSyncStatus = repoCatalogRes.ok ? "synchronized" : "snapshot";
  const repoProvenance =
    repoCatalogRes.ok &&
    repoCatalogRes.data &&
    typeof repoCatalogRes.data.provenance === "object" &&
    repoCatalogRes.data.provenance
      ? (repoCatalogRes.data.provenance as { catalogChecksum?: unknown })
      : null;
  const marketplaceChecksum =
    typeof repoProvenance?.catalogChecksum === "string" && repoProvenance.catalogChecksum.startsWith("sha256:")
      ? repoProvenance.catalogChecksum
      : `sha256:${catalogVersion}:${publishedAt}:${counts.external}:${counts.internal}:${counts.domainSkills}:${counts.domainWorkflows}`;
  const readyServices = readiness.services.filter((s) => s.healthy).length;
  const generatedAt = new Date().toISOString();
  const syncRevision = `sync:v1:${fnv1aHex(
    [
      PLATFORM_RUNTIME_CONTRACT_VERSION,
      "admin-monitor",
      configHealth.envConfigSha ?? "unconfigured",
      readiness.reachable ? "1" : "0",
      String(readyServices),
      String(readiness.services.length),
      marketplaceChecksum,
    ].join("|")
  )}`;

  return {
    ok: true,
    contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
    surface: "admin-monitor" as const,
    generatedAt,
    status: readiness.reachable ? ("connected" as const) : ("degraded" as const),
    provenance: {
      gateway: readiness.reachable ? "gateway-live" : readiness.configured ? "degraded" : "not-configured",
      config: configHealth.reachable ? "gateway-live" : configHealth.configured ? "degraded" : "not-configured",
      marketplace: repoCatalogRes.ok ? "marketplace-catalog-live" : "degraded",
    },
    gateway: {
      url: gatewayOrigin(),
      configured: readiness.configured,
      connected: readiness.reachable,
      status: readiness.status ?? (readiness.configured ? "degraded" : "not-configured"),
      readyServices,
      totalServices: readiness.services.length,
      services: readiness.services,
      error: readiness.error ?? null,
    },
    internalServices: {
      registeredCount: REGISTERED_INTERNAL_SERVICES.length,
      workersBuildsBindingsCount: (REGISTERED_INTERNAL_SERVICES.length + 2) * 2,
      registered: REGISTERED_INTERNAL_SERVICES.map((serviceId) => {
        const probe = readiness.services.find(
          (entry) => entry.name.toLowerCase() === serviceId || entry.name.toLowerCase() === `spineworkspace-${serviceId}`
        );
        return {
          id: serviceId,
          probed: Boolean(probe),
          healthy: probe ? probe.healthy : null,
          httpStatus: probe?.httpStatus ?? null,
          latencyMs: probe?.latencyMs ?? null,
        };
      }),
      bundled: BUNDLED_INTERNAL_SERVICES,
    },
    configHealth,
    marketplace: {
      sourceRepo: SPINE_MARKETPLACE_REPO_URL,
      catalogVersion,
      syncStatus: marketplaceSyncStatus,
      publishedAt,
      checksum: marketplaceChecksum,
      counts,
    },
    sync: {
      revision: syncRevision,
      syncedAt: generatedAt,
      backendCommit: configHealth.envConfigSha ?? null,
      marketplaceRevision: `${catalogVersion}:${marketplaceChecksum}`,
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      sources: {
        gateway: readiness.reachable ? "live" : "degraded",
        marketplace: marketplaceSyncStatus,
        workspace: "live",
      },
    },
  };
}
