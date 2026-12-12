import {
  REGISTRY_CATEGORIES,
  UnifiedMcpRegistry,
  UNIFIED_MCP_REGISTRY_CATALOG,
  type RegistryCategory,
  type RegistryDiscoveryQuery,
  type RegistryProfile,
  type UnifiedRegistryEntry,
} from "@spineworkspace/capability";
import { z } from "zod";

export interface UnifiedRegistryGatewayScope {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
}

const registry = new UnifiedMcpRegistry(UNIFIED_MCP_REGISTRY_CATALOG);

const discoverBodySchema = z
  .object({
    profile: z.enum(["dev", "runtime"]).optional(),
    category: z.enum(REGISTRY_CATEGORIES).optional(),
    domain: z.string().min(1).max(120).optional(),
    role: z.string().min(1).max(80).optional(),
    activeEntityTypes: z.array(z.string().min(1).max(120)).max(200).optional(),
    activatedConnectors: z.array(z.string().min(1).max(120)).max(200).optional(),
    includeBaselineOnly: z.boolean().optional(),
  })
  .strict();

function normalizeMembershipRole(role: string): string {
  const normalized = role.trim().toLowerCase();
  if (normalized === "owner" || normalized === "admin") return "admin";
  if (normalized === "operator") return "operator";
  if (normalized === "member" || normalized === "viewer") return normalized;
  return "member";
}

function publicDescriptor(entry: UnifiedRegistryEntry) {
  return {
    id: entry.id,
    title: entry.title,
    description: entry.description,
    profile: entry.profile,
    category: entry.category,
    requiresApproval: entry.requiresApproval,
    riskClass: entry.riskClass,
    domains: entry.domains,
    baselineEnabled: entry.baselineEnabled,
    runtimeTarget: entry.runtimeTarget,
    route: entry.route,
  };
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export async function handleUnifiedRegistryGateway(
  request: Request,
  scope: UnifiedRegistryGatewayScope
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const role = normalizeMembershipRole(scope.membershipRole);

  const invokeMatch = /^\/api\/v1\/registry\/([^/]+)\/invoke$/.exec(path);
  if (invokeMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const capabilityId = decodeURIComponent(invokeMatch[1]!);
    const resolution = registry.resolve(capabilityId, { profile: "runtime", role });
    if (!resolution.found || !resolution.entry) {
      return json({ error: "capability_not_found", capabilityId }, 404);
    }
    if (!resolution.authorized) {
      return json(
        { error: "capability_not_authorized", capabilityId, reason: resolution.reason },
        403
      );
    }
    const entry = resolution.entry;
    if (entry.requiresApproval || entry.riskClass !== "read") {
      return json(
        {
          error: "governed_prepare_required",
          capabilityId,
          preparePath: `/api/v1/workbench/capabilities/${encodeURIComponent(capabilityId)}/invoke`,
        },
        409
      );
    }
    return json({
      registry: "unified-mcp-registry",
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      capabilityId,
      route: entry.route,
      runtimeTarget: entry.runtimeTarget,
      mode: "client_invoke",
    });
  }

  if (path !== "/api/v1/registry/discover") return null;
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const body = await request.json().catch(() => ({}));
  const parsed = discoverBodySchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
  }
  const query: RegistryDiscoveryQuery = {
    ...parsed.data,
    profile: parsed.data.profile as RegistryProfile | undefined,
    category: parsed.data.category as RegistryCategory | undefined,
    role: parsed.data.role ?? role,
  };
  const capabilities = registry.discover(query).map(publicDescriptor);
  return json({
    registry: "unified-mcp-registry",
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    role: query.role,
    capabilities,
  });
}