/**
 * Public Platform API discovery.
 *
 * This module is the HTTP surface only. Every payload it serves is derived from
 * `platform-contract.json` through `platform-contract.ts`, so the catalogue, the
 * OpenAPI document and the SDK bindings are three views of one registry and
 * cannot drift apart.
 *
 * What is published: operation identity, audience, stability, access, request
 * and response payloads, behavior (including the async command contract),
 * compatibility and the client-safe half of the evidence map.
 *
 * What is never published: Worker names, service bindings, direct service
 * addresses, database endpoints, credentials, tenant connection identifiers and
 * deployment topology. `PUBLIC_OPERATIONS` drops the handler path and the state
 * writer for exactly that reason.
 */

import {
  CONTRACT_VERSION,
  PLATFORM_CONTRACT,
  PLATFORM_EVENTS,
  PLATFORM_SERVICES,
  PUBLIC_OPERATIONS,
  PUBLIC_PACKAGES,
  MCP_TOOL_CONTRACTS,
  contractSummary,
  createOpenApi,
  filterPublicOperations,
} from "./platform-contract";

/** Envelope version of the discovery responses. Stable across contract revisions. */
const CATALOG_VERSION = "spineworkspace-platform-catalog.v1";

const DISCOVERY_PATHS = new Set([
  "/api/v1/platform",
  "/api/v1/platform/packages",
  "/api/v1/platform/services",
  "/api/v1/platform/endpoints",
  "/api/v1/platform/openapi.json",
  "/api/v1/openapi.json",
]);

export function isPlatformDiscoveryPath(path: string): boolean {
  return DISCOVERY_PATHS.has(path);
}

export function platformDiscoveryOptionsResponse(path: string): Response | null {
  if (!isPlatformDiscoveryPath(path)) return null;

  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

export function routePlatformDiscoveryRequest(request: Request): Response | null {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!isPlatformDiscoveryPath(path) || request.method !== "GET") return null;

  const origin = url.origin;

  if (path === "/api/v1/platform") {
    return publicJson({
      version: CATALOG_VERSION,
      gateway: {
        origin,
        directServiceAccess: "disabled",
        description:
          "All platform traffic enters through the Gateway; internal services are not public endpoints.",
      },
      resources: {
        packages: "/api/v1/platform/packages",
        services: "/api/v1/platform/services",
        endpoints: "/api/v1/platform/endpoints",
        openapi: "/api/v1/platform/openapi.json",
      },
      ...contractSummary(),
      events: PLATFORM_EVENTS.map((event) => event.id),
      mcpTools: MCP_TOOL_CONTRACTS.map((tool) => tool.name),
    });
  }

  if (path === "/api/v1/platform/packages") {
    return publicJson({
      version: CATALOG_VERSION,
      contractVersion: CONTRACT_VERSION,
      packages: PUBLIC_PACKAGES,
    });
  }

  if (path === "/api/v1/platform/services") {
    return publicJson({
      version: CATALOG_VERSION,
      contractVersion: CONTRACT_VERSION,
      services: PLATFORM_SERVICES,
      notice:
        "Services are reachable only through the Gateway. This response intentionally excludes Worker bindings, direct addresses, credentials, and tenant connection details.",
    });
  }

  if (path === "/api/v1/platform/endpoints") {
    const operationId = url.searchParams.get("operationId");
    const operations = filterPublicOperations({
      operationId,
      audience: url.searchParams.get("audience"),
      service: url.searchParams.get("service"),
      stability: url.searchParams.get("stability"),
    });

    if (operationId && operations.length === 0) {
      return publicJson(
        {
          error: "operation_not_found",
          message: `No published operation has operationId "${operationId}".`,
        },
        404
      );
    }

    return publicJson({
      version: CATALOG_VERSION,
      contractVersion: CONTRACT_VERSION,
      operationCount: operations.length,
      totalOperationCount: PUBLIC_OPERATIONS.length,
      operations,
      // Compact descriptor list, kept so callers written against the 1.1.0
      // shape keep working. Derived from `operations`, never maintained twice.
      endpoints: operations.map((operation) => ({
        id: operation.operationId,
        serviceId: operation.serviceId,
        methods: [operation.method],
        path: operation.path,
        authentication: operation.access.authentication,
        governance:
          operation.behavior.approval === "required"
            ? "approval_required"
            : operation.behavior.sideEffects === "none" || operation.behavior.sideEffects === "read"
              ? "read_only"
              : "gateway_enforced",
        summary: operation.summary,
      })),
    });
  }

  return publicJson(
    createOpenApi(origin),
    200,
    "application/vnd.oai.openapi+json;version=3.1"
  );
}

function publicJson(
  payload: unknown,
  status = 200,
  contentType = "application/json; charset=utf-8"
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": contentType,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
    },
  });
}
