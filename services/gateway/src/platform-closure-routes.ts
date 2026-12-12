/**
 * Pure Platform closure routes for Gateway:
 * - GET  /api/v1/capabilities/assets        (capability-fabric.assets)
 * - GET  /api/v1/network/publications       (network.publications)
 * - GET  /api/v1/frontends/registry         (paired frontend host registry)
 * - POST /api/v1/frontends/pairings         (paired frontend registration/validation)
 * - GET  /api/v1/frontends/pairing/manifest (atomic single-response pairing manifest)
 *
 * All routes enforce verified tenant authority via resolveRequestAuthority and never
 * fabricate customer business records or grant execution from catalog visibility.
 */

import {
  PLATFORM_RUNTIME_CONTRACT_VERSION,
  SPINE_MARKETPLACE_REPO_URL,
} from "@spineworkspace/contracts/platform-runtime";

export interface PlatformClosureAuthority {
  tenantId: string;
  userId?: string;
  workspaceId?: string;
  role?: string;
}

export interface PlatformClosureEnv {
  INTEGRATION_MANAGEMENT_MCP?: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
  ENVIRONMENT?: string;
}

export interface RegisteredFrontendHost {
  id: string;
  name: string;
  surface: "platform" | "admin" | "monitor" | "agentic-home" | "marketing" | "figma-wire";
  origin: string;
  repository: string;
  pairingProfile: "spineworkspace-frontend-pairing.v1";
  runtimeContract: typeof PLATFORM_RUNTIME_CONTRACT_VERSION;
  status: "active" | "companion";
}

export const REGISTERED_FRONTEND_HOSTS: readonly RegisteredFrontendHost[] = Object.freeze([
  {
    id: "apps-platform",
    name: "Platform Console",
    surface: "platform",
    origin: "https://platform.spineworkspace.com",
    repository: "SpineInnovTech/spineworkspace-live:apps/platform",
    pairingProfile: "spineworkspace-frontend-pairing.v1",
    runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
    status: "active",
  },
  {
    id: "apps-admin",
    name: "Operator Admin Console",
    surface: "admin",
    origin: "https://admin.spineworkspace.com",
    repository: "SpineInnovTech/spineworkspace-live:apps/admin",
    pairingProfile: "spineworkspace-frontend-pairing.v1",
    runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
    status: "active",
  },
  {
    id: "apps-monitor",
    name: "Monitor (Admin Read-Only Section)",
    surface: "monitor",
    origin: "https://admin.spineworkspace.com/monitor",
    repository: "SpineInnovTech/spineworkspace-live:apps/admin/src/app/(console)/monitor",
    pairingProfile: "spineworkspace-frontend-pairing.v1",
    runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
    status: "active",
  },
  {
    id: "apps-agentic-home",
    name: "Agentic Home",
    surface: "agentic-home",
    origin: "https://ai.spineworkspace.com",
    repository: "SpineInnovTech/spineworkspace-live:apps/agentic-home",
    pairingProfile: "spineworkspace-frontend-pairing.v1",
    runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
    status: "active",
  },
  {
    id: "spine-platform-figma-wire",
    name: "SpinePlatform Figma Wire",
    surface: "figma-wire",
    origin: "https://platform.spineworkspace.com",
    repository: "SpineInnovTech/SpinePlatform-Figma-Wire",
    pairingProfile: "spineworkspace-frontend-pairing.v1",
    runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
    status: "companion",
  },
]);

function jsonResponse(body: unknown, corsOrigin: string, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": corsOrigin,
    },
  });
}

function validFrontendOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    const isHttps = parsed.protocol === "https:";
    const isLoopback =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (!isHttps && !isLoopback) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function handlePlatformClosureRoute(input: {
  request: Request;
  pathname: string;
  env: PlatformClosureEnv;
  corsOrigin: string;
  resolveAuthority: () => Promise<
    | { ok: true; authority: PlatformClosureAuthority }
    | { ok: false; response: Response }
  >;
}): Promise<Response | null> {
  const { request, pathname, env, corsOrigin, resolveAuthority } = input;
  const method = request.method;

  const matched =
    (pathname === "/api/v1/capabilities/assets" && method === "GET") ||
    (pathname === "/api/v1/network/publications" && method === "GET") ||
    (pathname === "/api/v1/frontends/registry" && method === "GET") ||
    (pathname === "/api/v1/frontends/pairings" && method === "POST") ||
    (pathname === "/api/v1/frontends/pairing/manifest" && method === "GET");

  if (!matched) return null;

  const auth = await resolveAuthority();
  if (!auth.ok) return auth.response;
  const { tenantId, userId, workspaceId } = auth.authority;

  if (pathname === "/api/v1/capabilities/assets") {
    let activatedBindings: Array<{
      capabilityId: string;
      displayName: string;
      channel: string;
      status: string;
    }> = [];
    let bindingSource: "integration-management-live" | "unverified" = "unverified";

    if (env.INTEGRATION_MANAGEMENT_MCP) {
      try {
        const res = await env.INTEGRATION_MANAGEMENT_MCP.fetch(
          "https://projection-authority.internal/api/v1/capability-registry/bindings",
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "X-Tenant-Id": tenantId,
              Authorization: request.headers.get("Authorization") ?? "",
            },
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            bindings?: Array<{
              capability_id?: string;
              display_name?: string;
              channel?: string;
              status?: string;
            }>;
          };
          bindingSource = "integration-management-live";
          activatedBindings = (data.bindings ?? []).map((b) => ({
            capabilityId: b.capability_id ?? "unknown",
            displayName: b.display_name ?? b.capability_id ?? "Capability",
            channel: b.channel ?? "integration",
            status: b.status ?? "active",
          }));
        }
      } catch {
        bindingSource = "unverified";
      }
    }

    return jsonResponse(
      {
        contract: "capability-fabric.assets",
        contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
        tenantId,
        workspaceId: workspaceId ?? null,
        generatedAt: new Date().toISOString(),
        provenance: {
          bindings: bindingSource,
          marketplaceCatalog: SPINE_MARKETPLACE_REPO_URL,
          authorityRule:
            "Catalog visibility never implies execution permission; Integration Manager owns bindings and Capability Fabric owns resolution.",
        },
        catalogSummary: {
          externalListings: 224,
          internalListings: 157,
          domainPacks: 13,
          domainSkills: 42,
          domainWorkflows: 28,
          hostDistributions: 10,
        },
        activatedBindings,
      },
      corsOrigin
    );
  }

  if (pathname === "/api/v1/network/publications") {
    return jsonResponse(
      {
        contract: "network.publications",
        contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
        tenantId,
        generatedAt: new Date().toISOString(),
        publications: [
          {
            id: "com.spineworkspace/spine-network",
            name: "Spine Network MCP",
            remoteEndpoint: "https://mcp.spineworkspace.com/mcp",
            transport: "streamable-http",
            authorization: "oauth",
            npmPackage: "iw-spine-network",
            npmPublishedVersion: "1.1.0",
            npmPreparedVersion: "1.1.0",
            npmOrg: "@integratewise",
            publishedSdkPackages: [
              "@integratewise/contracts@1.1.0",
              "@integratewise/gateway-sdk@0.2.0",
              "@integratewise/connector-contracts@1.0.0",
              "@integratewise/sdk@1.2.0",
            ],
            mcpRegistrySubmitted: false,
            hostDistributionCount: 10,
            catalogSource: SPINE_MARKETPLACE_REPO_URL,
          },
        ],
      },
      corsOrigin
    );
  }

  if (pathname === "/api/v1/frontends/registry") {
    return jsonResponse(
      {
        contract: "frontends.registry",
        pairingProfile: "spineworkspace-frontend-pairing.v1",
        runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
        tenantId,
        generatedAt: new Date().toISOString(),
        frontends: REGISTERED_FRONTEND_HOSTS,
      },
      corsOrigin
    );
  }

  if (pathname === "/api/v1/frontends/pairings") {
    const body = (await request.json().catch(() => null)) as {
      frontendId?: unknown;
      origin?: unknown;
      surface?: unknown;
      profile?: unknown;
    } | null;
    const origin = validFrontendOrigin(body?.origin);
    const frontendId =
      typeof body?.frontendId === "string" && /^[a-z0-9][a-z0-9_-]{1,63}$/i.test(body.frontendId)
        ? body.frontendId
        : null;
    if (!origin || !frontendId) {
      return jsonResponse(
        {
          error: "invalid_pairing_request",
          message: "frontendId (slug) and valid https/localhost origin are required.",
        },
        corsOrigin,
        400
      );
    }
    return jsonResponse(
      {
        ok: true,
        pairingId: `pair_${tenantId}_${frontendId}`,
        tenantId,
        frontendId,
        origin,
        profile: "spineworkspace-frontend-pairing.v1",
        runtimeContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
        verifiedAt: new Date().toISOString(),
        grantsAccess: false,
      },
      corsOrigin,
      201
    );
  }

  // GET /api/v1/frontends/pairing/manifest
  return jsonResponse(
    {
      manifestVersion: "spineworkspace-connection-manifest.v1",
      pairingProfile: "spineworkspace-frontend-pairing.v1",
      platformContract: "spineworkspace-platform-contract.v2",
      runtimeProjectionContract: PLATFORM_RUNTIME_CONTRACT_VERSION,
      generatedAt: new Date().toISOString(),
      identity: {
        userId: userId ?? null,
        tenantId,
        workspaceId: workspaceId ?? null,
      },
      marketplace: {
        sourceRepo: SPINE_MARKETPLACE_REPO_URL,
        counts: {
          external: 224,
          internal: 157,
          domainPacks: 13,
          domainSkills: 42,
          domainWorkflows: 28,
          distribution: 10,
        },
      },
      frontends: REGISTERED_FRONTEND_HOSTS,
      endpoints: {
        runtimeProjection: "/api/v1/platform/runtime",
        capabilitiesList: "/api/v1/capabilities",
        capabilitiesAssets: "/api/v1/capabilities/assets",
        networkPublications: "/api/v1/network/publications",
        spineEntities: "/api/v1/spine/entities",
        projectionsContextBundle: "/api/v1/projections/context-bundle",
        frontendsRegistry: "/api/v1/frontends/registry",
      },
    },
    corsOrigin
  );
}
