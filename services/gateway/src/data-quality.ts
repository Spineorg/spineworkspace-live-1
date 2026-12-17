import { parseDataQualityEvidence } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
import type { PipelineConsoleGatewayDeps } from "./pipeline-console";

/**
 * GET /api/v1/data-quality — the canonical workspace data-quality projection.
 *
 * The Pipeline computes every count from canonical intake receipts and admitted entities for the
 * Gateway-verified tenant and workspace. The Gateway relays the projection and refuses anything
 * that does not match the verified scope; absence is never reported as zero.
 */
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handleDataQualityGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: PipelineConsoleGatewayDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role))
    return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/data-quality" || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!deps.pipeline || !deps.serviceSecret) return reply({ error: "data_quality_unavailable" }, 503);
  try {
    const response = await deps.pipeline.fetch(
      new Request("https://pipeline/internal/console/data-quality", {
        headers: {
          "x-service-secret": deps.serviceSecret,
          "x-tenant-id": scope.tenantId,
          "x-workspace-id": scope.workspaceId,
          "x-actor-id": scope.actorId,
          "x-actor-role": role,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      })
    );
    if (!response.ok)
      return reply({ error: "data_quality_unavailable" }, response.status === 403 ? 403 : 503);
    const data = parseDataQualityEvidence(await response.json(), {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
    });
    return data ? reply(data) : reply({ error: "data_quality_invalid_evidence" }, 503);
  } catch {
    return reply({ error: "data_quality_unavailable" }, 503);
  }
}
