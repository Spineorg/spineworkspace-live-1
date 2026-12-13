import { parseOperatorReconciliation } from "@spineworkspace/contracts";
import { digestContextRequestBody, signContextGatewayAssertion } from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function handleOperatorReconciliationGateway(request: Request, scope: ApprovalReviewScope, deps: { pipeline?: { fetch(request: Request): Promise<Response> }; serviceSecret?: string; assertionSecret?: string }): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId) return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase())) return reply({ error: "platform_operator_required" }, 403);
  const url = new URL(request.url); if (url.pathname !== "/api/v1/control-reconciliation" || url.search || request.method !== "GET") return reply({ error: "route_not_found" }, 404);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId) return reply({ error: "workspace_changed" }, 409);
  if (!deps.pipeline || !deps.serviceSecret || !deps.assertionSecret) return reply({ error: "operator_reconciliation_unavailable" }, 503);
  try {
    const now = Math.floor(Date.now() / 1000), assertion = await signContextGatewayAssertion(deps.assertionSecret, { version: "context-gateway.v1", nonce: crypto.randomUUID(), issuedAt: now, expiresAt: now + 30, method: "GET", path: "/internal/control-console/access", bodyDigest: await digestContextRequestBody(""), tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId, sessionId: `verified-product:${crypto.randomUUID()}`, roles: [scope.membershipRole], permissions: [] });
    const response = await deps.pipeline.fetch(new Request("https://pipeline/internal/operator/reconciliation", { headers: { "x-service-secret": deps.serviceSecret, "x-iw-gateway-assertion": assertion, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId }, signal: AbortSignal.timeout(20_000), redirect: "manual" }));
    if (!response.ok) return reply({ error: response.status === 403 ? "platform_operator_required" : "operator_reconciliation_unavailable" }, response.status === 403 ? 403 : 503);
    const evidence = parseOperatorReconciliation(await response.json(), { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId });
    return evidence ? reply(evidence) : reply({ error: "operator_reconciliation_invalid" }, 503);
  } catch { return reply({ error: "operator_reconciliation_unavailable" }, 503); }
}
