import { NextResponse } from "next/server";
import {
  agenticGatewayOrigin,
  computeAgenticSyncRevision,
  PLATFORM_RUNTIME_CONTRACT_VERSION,
  SPINE_MARKETPLACE_CATALOG_RAW_URL,
  SPINE_MARKETPLACE_REPO_URL,
} from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function bearerFromRequest(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return null;
}

export async function GET(request: Request) {
  const bearer = bearerFromRequest(request);
  if (!bearer) {
    return NextResponse.json(
      { error: "sign_in_required", message: "A verified Gateway session bearer is required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const base = agenticGatewayOrigin();
  const authHeaders: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${bearer}`,
  };

  // Verify the caller against Gateway actor authority before reading any runtime section.
  const actorRes = await fetch(`${base}/api/v1/workbench/actor`, {
    headers: authHeaders,
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  })
    .then(async (r) => ({
      ok: r.ok,
      status: r.status,
      data: (await r.json().catch(() => null)) as Record<string, unknown> | null,
    }))
    .catch(() => ({ ok: false, status: 503, data: null }));

  if (!actorRes.ok) {
    return NextResponse.json(
      {
        error: actorRes.status === 401 ? "sign_in_required" : actorRes.status === 403 ? "access_denied" : "gateway_unavailable",
        message: "Gateway actor verification failed.",
      },
      { status: actorRes.status === 401 || actorRes.status === 403 ? actorRes.status : 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const [healthRes, readyRes, repoCatalogRes, capabilitiesRes, approvalsRes, continuityRes] =
    await Promise.all([
      fetch(`${base}/health`, { cache: "no-store", signal: AbortSignal.timeout(3000) })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
      fetch(`${base}/health/ready`, { cache: "no-store", signal: AbortSignal.timeout(3000) })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
      fetch(SPINE_MARKETPLACE_CATALOG_RAW_URL, {
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(2500),
      })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
      fetch(`${base}/api/v1/capabilities`, {
        headers: authHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
      fetch(`${base}/api/v1/govern/approvals`, {
        headers: authHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
      fetch(`${base}/api/v1/continuity-console`, {
        headers: authHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => null)) as Record<string, unknown> | null }))
        .catch(() => ({ ok: false, data: null })),
    ]);

  const servicesMap =
    readyRes.data && typeof readyRes.data.services === "object" && readyRes.data.services
      ? (readyRes.data.services as Record<string, { status?: string; latencyMs?: number }>)
      : {};
  const services = Object.entries(servicesMap).map(([name, info]) => ({
    name,
    status: info?.status ?? "unknown",
    latencyMs: typeof info?.latencyMs === "number" ? info.latencyMs : undefined,
  }));
  const readyServices = services.filter((s) => s.status === "healthy" || s.status === "ok" || s.status === "ready").length;
  const connected = Boolean(healthRes.ok || readyRes.ok);
  const gatewayCommit = typeof healthRes.data?.commit === "string" ? healthRes.data.commit : null;

  const repoCounts =
    repoCatalogRes.ok && repoCatalogRes.data && typeof repoCatalogRes.data.counts === "object" && repoCatalogRes.data.counts
      ? (repoCatalogRes.data.counts as Record<string, number>)
      : {};
  const counts = {
    external: typeof repoCounts.external === "number" ? repoCounts.external : 224,
    internal: typeof repoCounts.internal === "number" ? repoCounts.internal : 157,
    apps: 191,
    available: 128,
    aiHosts: 9,
    mcpServers: 15,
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

  const capabilities = Array.isArray(capabilitiesRes.data?.capabilities)
    ? capabilitiesRes.data.capabilities
    : [];
  const proposals = Array.isArray(approvalsRes.data?.proposals) ? approvalsRes.data.proposals : [];
  const generatedAt = new Date().toISOString();
  const syncRevision = computeAgenticSyncRevision([
    PLATFORM_RUNTIME_CONTRACT_VERSION,
    "agentic-home",
    gatewayCommit ?? "local",
    connected ? "1" : "0",
    String(readyServices),
    catalogVersion,
    marketplaceChecksum,
    String(capabilities.length),
    String(proposals.length),
  ]);

  return NextResponse.json(
    {
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      surface: "agentic-home",
      generatedAt,
      status: connected ? "connected" : "degraded",
      provenance: {
        gateway: connected ? "gateway-live" : "degraded",
        marketplace: repoCatalogRes.ok ? "marketplace-catalog-live" : "degraded",
        capabilities: capabilitiesRes.ok ? "gateway-live" : "degraded",
        approvals: approvalsRes.ok ? "gateway-live" : "degraded",
        continuity: continuityRes.ok ? "gateway-live" : "degraded",
      },
      gateway: {
        url: base,
        connected,
        status: String(readyRes.data?.status ?? healthRes.data?.status ?? (connected ? "ready" : "offline")),
        commit: gatewayCommit,
        readyServices,
        totalServices: services.length,
        services,
      },
      identity: {
        userId: typeof actorRes.data?.actor_id === "string" ? actorRes.data.actor_id : null,
        tenantId: typeof actorRes.data?.tenant_id === "string" ? actorRes.data.tenant_id : null,
        workspaceId: typeof actorRes.data?.workspace_id === "string" ? actorRes.data.workspace_id : null,
        roles: Array.isArray(actorRes.data?.roles) ? actorRes.data.roles : [],
      },
      agentic: {
        availableCapabilities: capabilities.length,
        pendingProposals: proposals.length,
        continuityAvailable: continuityRes.ok,
        domainPacks: counts.domainPacks,
        domainSkills: counts.domainSkills,
        domainWorkflows: counts.domainWorkflows,
      },
      marketplace: {
        sourceRepo: SPINE_MARKETPLACE_REPO_URL,
        catalogVersion,
        syncStatus: marketplaceSyncStatus,
        publishedAt,
        checksum: marketplaceChecksum,
        authorityRule:
          "Catalog visibility never implies execution permission; Integration Manager owns bindings and Capability Fabric owns resolution.",
        npmPublication: {
          internalConnectorsPublished: false,
          externalConnectorsPublished: false,
          publishedPackages: [
            "iw-spine-network@1.1.0",
            "@integratewise/contracts@1.1.0",
            "@integratewise/gateway-sdk@0.2.0",
            "@integratewise/connector-contracts@1.0.0",
            "@integratewise/sdk@1.2.0",
          ],
        },
        counts,
      },
      sync: {
        revision: syncRevision,
        syncedAt: generatedAt,
        backendCommit: gatewayCommit,
        marketplaceRevision: `${catalogVersion}:${marketplaceChecksum}`,
        contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
        sources: {
          gateway: connected ? "live" : "degraded",
          marketplace: marketplaceSyncStatus,
          workspace: "live",
        },
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
