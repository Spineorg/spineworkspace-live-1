import { parseAgentRegistry } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

/**
 * GET /api/v1/agent-registry — the runtime's registered agent definitions for the Console.
 *
 * The Gateway verifies the caller, workspace and role, then reads the intelligence runtime's
 * service-secret registry. Definitions only; live runs stay with Agent Executions and the runtime.
 */
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handleAgentRegistryGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: { intelligence?: { fetch(request: Request): Promise<Response> }; serviceSecret?: string }
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role))
    return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/agent-registry" || url.search)
    return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!deps.intelligence || !deps.serviceSecret)
    return reply({ error: "agent_registry_unavailable" }, 503);
  try {
    const response = await deps.intelligence.fetch(
      new Request("https://intelligence/internal/agents/registry", {
        headers: { "x-service-secret": deps.serviceSecret },
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      })
    );
    if (!response.ok) return reply({ error: "agent_registry_unavailable" }, 502);
    const data = parseAgentRegistry(await response.json().catch(() => null));
    return data ? reply(data) : reply({ error: "agent_registry_invalid" }, 502);
  } catch {
    return reply({ error: "agent_registry_unavailable" }, 503);
  }
}
