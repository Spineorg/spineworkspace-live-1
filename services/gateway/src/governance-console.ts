import { isGovernanceConsoleView, parseGovernanceConsoleEvidence } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

export interface GovernanceConsoleGatewayDeps {
  govern?: { fetch(request: Request): Promise<Response> }; serviceSecret?: string;
}
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
/** Gateway must resolve the product session and current membership before calling. */
export async function handleGovernanceConsoleGateway(request: Request, scope: ApprovalReviewScope, deps: GovernanceConsoleGatewayDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId) return reply({ error: "product_session_required" }, 401);
  const url = new URL(request.url), match = /^\/api\/v1\/governance-console\/([^/]+)$/.exec(url.pathname), view = match?.[1];
  if (!isGovernanceConsoleView(view) || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "PUT" && view === "policies")) return reply({ error: "method_not_allowed" }, 405);
  const role = scope.membershipRole.toLowerCase();
  if (view !== "activity" ? !["owner", "admin"].includes(role) : !["owner", "admin", "member", "manager", "analyst", "operator"].includes(role))
    return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId) return reply({ error: "workspace_scope_changed" }, 409);
  if (!deps.govern || !deps.serviceSecret) return reply({ error: "governance_console_unavailable" }, 503);
  try {
    const body = request.method === "PUT" ? await request.text() : undefined;
    if (body && body.length > 24_000) return reply({ error: "invalid_policy_change" }, 400);
    const response = await deps.govern.fetch(new Request(`https://govern/v1/console/${view}`, {
      method: request.method, body, headers: { "content-type": "application/json", "x-service-secret": deps.serviceSecret,
        "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId,
        "x-actor-type": "human", "x-actor-roles": role }, redirect: "manual", signal: AbortSignal.timeout(12_000),
    }));
    if (!response.ok) return reply({ error: response.status === 409 ? "policy_revision_conflict" : response.status === 400 ? "invalid_policy_change" :
      response.status === 401 || response.status === 403 ? "forbidden" : "governance_console_unavailable" },
      [400, 401, 403, 404, 409].includes(response.status) ? response.status : 503);
    const value: unknown = await response.json();
    if (request.method === "PUT") {
      if (!value || typeof value !== "object" || !("accepted" in value) || value.accepted !== true ||
        !("policyId" in value) || typeof value.policyId !== "string" || !/^pol_[\w-]{1,200}$/.test(value.policyId) ||
        !("version" in value) || typeof value.version !== "string" || !/^console-[1-9][0-9]*$/.test(value.version))
        return reply({ error: "governance_console_invalid_response" }, 503);
      return reply({ accepted: true, policyId: value.policyId, version: value.version });
    }
    const evidence = parseGovernanceConsoleEvidence(value, { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, view);
    return evidence ? reply(evidence) : reply({ error: "governance_console_invalid_response" }, 503);
  } catch { return reply({ error: "governance_console_unavailable" }, 503); }
}
