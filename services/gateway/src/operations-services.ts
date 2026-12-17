import inventory from "./operations/service-inventory.generated.json";

/**
 * `GET /api/v1/operations/services` — the Service Manager's inventory contract.
 *
 * It answers with what the repository deploys and says, in the payload, that it is repository configuration and
 * not a runtime observation: `runtimeVerification: "unverified"` and no health, version or uptime field exists.
 * A caller cannot mistake it for live telemetry, and adding live fields later is a contract version change.
 *
 * Platform administrators only: the inventory names internal Workers, accounts and bindings.
 */

export interface OperationsServicesScope {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
  /** True only when the request carried a verified product session for this actor (Gateway ingress). */
  productSessionVerified: boolean;
}

const ADMIN_ROLES = new Set(["owner", "admin"]);
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handleOperationsServicesGateway(
  request: Request,
  scope: OperationsServicesScope,
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  if (!ADMIN_ROLES.has(scope.membershipRole.toLowerCase())) return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);

  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/operations/services" || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);

  return reply({
    contract: "operations-services.v1",
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    source: inventory.source,
    runtimeVerification: inventory.runtimeVerification,
    services: inventory.services,
  });
}
