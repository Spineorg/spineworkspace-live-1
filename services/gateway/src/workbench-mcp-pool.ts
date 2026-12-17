/**
 * Read-only MCP Pool evidence for the human Workbench.
 * GET /api/v1/workbench/mcp-pool — frontend-safe; no invoke, no pool API keys.
 */

import type {
  WorkbenchMcpPoolEvidence,
  WorkbenchMcpRegistryEntrySummary,
  SpineNetworkMcpConfigSummary,
} from "@spineworkspace/contracts";
import { SPINE_NETWORK_RATIFIED_TOOLS } from "@spineworkspace/contracts";

export interface WorkbenchMcpPoolEnv {
  MCP_POOL?: Fetcher;
  MCP_POOL_API_KEY?: string;
  IW_MCP_URL?: string;
}

export interface WorkbenchMcpPoolScope {
  tenantId?: string;
  organizationId?: string;
  clientId?: string;
  accountId?: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function fetchPoolJson(
  env: WorkbenchMcpPoolEnv,
  path: string,
  scope?: WorkbenchMcpPoolScope
): Promise<Record<string, unknown> | null> {
  if (!env.MCP_POOL) return null;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (env.MCP_POOL_API_KEY) {
    headers.Authorization = `Bearer ${env.MCP_POOL_API_KEY}`;
  }
  if (scope?.tenantId) {
    headers["x-tenant-id"] = scope.tenantId;
  }
  try {
    const res = await env.MCP_POOL.fetch(`https://mcp-pool.internal${path}`, { headers });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function resolveWorkbenchMcpPoolEvidence(
  env: WorkbenchMcpPoolEnv,
  scope?: WorkbenchMcpPoolScope
): Promise<WorkbenchMcpPoolEvidence> {
  if (!scope?.tenantId) throw new Error("mcp_pool_scope_required");
  const [healthPayload, capabilitiesPayload] = await Promise.all([
    fetchPoolJson(env, "/health", scope),
    fetchPoolJson(env, "/capabilities", scope),
  ]);

  if (!healthPayload || !capabilitiesPayload) throw new Error("mcp_pool_read_failed");

  const healthData = (healthPayload?.data ?? healthPayload) as Record<string, unknown> | undefined;
  const poolHealthy =
    (typeof healthData?.healthy === "number" && healthData.healthy > 0) ||
    healthData?.status === "ok";

  const capData = (capabilitiesPayload?.data ?? capabilitiesPayload) as
    | {
        capabilities?: Array<{ capability?: string; serviceId?: string } | string>;
        services?: Array<
          { id?: string; name?: string; healthy?: boolean } | Record<string, unknown>
        >;
        entries?: WorkbenchMcpRegistryEntrySummary[];
      }
    | undefined;

  const rawCaps = Array.isArray(capData?.capabilities) ? capData.capabilities : [];
  const capabilities = rawCaps.map((entry) => {
    if (typeof entry === "string") return { capability: entry };
    return {
      capability: entry.capability ?? "unknown",
      serviceId: entry.serviceId,
    };
  });

  const rawServices = Array.isArray(capData?.services) ? capData.services : [];
  const services = rawServices.map((entry) => {
    if (typeof entry === "object" && entry && "id" in entry) {
      const s = entry as { id?: string; name?: string; healthy?: boolean };
      return { id: s.id ?? "unknown", name: s.name, healthy: s.healthy };
    }
    const manifest = entry as { id?: string; name?: string };
    return { id: manifest.id ?? "unknown", name: manifest.name };
  });

  let endpoint: string | undefined;
  try {
    const configured = new URL(env.IW_MCP_URL ?? "");
    if (
      configured.protocol === "https:" &&
      !configured.username &&
      !configured.password &&
      !configured.search &&
      !configured.hash
    )
      endpoint = configured.toString();
  } catch {
    /* An unset or invalid endpoint is not a connection claim. */
  }
  const spineNetworkMcp: SpineNetworkMcpConfigSummary | undefined = endpoint
    ? {
        key: "spinenetworkMCP",
        endpoint,
        requiredEnv: [
          "SPINEWORKSPACE_MCP_URL",
          "SPINEWORKSPACE_TENANT_ID",
          "SPINEWORKSPACE_ORGANIZATION_ID",
          "SPINEWORKSPACE_CLIENT_ID",
        ],
        optionalEnv: ["SPINEWORKSPACE_ACCOUNT_ID"],
        tenantId: scope.tenantId,
        organizationId: scope.organizationId,
        clientId: scope.clientId,
        accountId: scope.accountId ?? null,
        ratifiedToolCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
      }
    : undefined;

  const registryEntries = Array.isArray(capData?.entries) ? capData.entries : undefined;

  return {
    version: "workbench-mcp-pool-evidence.v1",
    controlPlane: "mcp-registry",
    generatedAt: new Date().toISOString(),
    poolHealthy: Boolean(poolHealthy),
    services,
    capabilities,
    ...(registryEntries ? { registryEntries } : {}),
    spineNetworkMcp,
    ratifiedTools: SPINE_NETWORK_RATIFIED_TOOLS,
    // Pool health is not evidence of an authenticated host installation.
    discoveredEnvironments: [],
  };
}

export async function routeWorkbenchMcpPoolRequest(
  request: Request,
  env: WorkbenchMcpPoolEnv,
  context?: WorkbenchMcpPoolScope
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== "/api/v1/workbench/mcp-pool") return null;
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  if (!env.MCP_POOL) {
    return json({ error: "mcp_pool_unavailable" }, 503);
  }

  if (!context?.tenantId) return json({ error: "mcp_pool_scope_required" }, 403);

  try {
    return json(await resolveWorkbenchMcpPoolEvidence(env, context));
  } catch {
    return json({ error: "mcp_pool_read_failed" }, 502);
  }
}
