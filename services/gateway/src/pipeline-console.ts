import { isPipelineRunId, parsePipelineConsoleEvidence } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

export interface PipelineConsoleGatewayDeps {
  pipeline?: { fetch(request: Request): Promise<Response> };
  serviceSecret?: string;
}
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
/** Called only after Gateway resolves current membership for the product session. */
export async function handlePipelineConsoleGateway(request: Request, scope: ApprovalReviewScope, deps: PipelineConsoleGatewayDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId) return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role)) return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId) return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url), prefix = "/api/v1/pipeline-console", suffix = url.pathname.slice(prefix.length);
  if (!url.pathname.startsWith(prefix) || url.search || !["", "/runs", "/workflow"].includes(suffix) && !isPipelineRunId(suffix.startsWith("/runs/") ? suffix.slice(6) : null))
    return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "PUT" && suffix === "/workflow")) return reply({ error: "method_not_allowed" }, 405);
  if (request.method === "PUT" && !["owner", "admin"].includes(role)) return reply({ error: "forbidden" }, 403);
  if (!deps.pipeline || !deps.serviceSecret) return reply({ error: "pipeline_console_unavailable" }, 503);
  try {
    const body = request.method === "PUT" ? await request.text() : undefined;
    if (body && body.length > 1500) return reply({ error: "invalid_workflow_change" }, 400);
    const response = await deps.pipeline.fetch(new Request(`https://pipeline/internal/console/pipelines${suffix}`, {
      method: request.method, body, headers: { "content-type": "application/json", "x-service-secret": deps.serviceSecret,
        "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId, "x-actor-role": role },
      redirect: "manual", signal: AbortSignal.timeout(12_000),
    }));
    if (!response.ok) return reply({ error: response.status === 409 ? "workflow_revision_conflict" : response.status === 404 ? "run_not_found" : "pipeline_console_unavailable" },
      [400, 403, 404, 409].includes(response.status) ? response.status : 503);
    const value: unknown = await response.json();
    if (request.method === "PUT") {
      if (!value || typeof value !== "object" || !("accepted" in value) || value.accepted !== true || !("revision" in value) ||
          typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 1) return reply({ error: "pipeline_console_invalid_response" }, 503);
      return reply({ accepted: true, revision: value.revision });
    }
    const evidence = parsePipelineConsoleEvidence(value, { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId });
    const runId = suffix.startsWith("/runs/") ? suffix.slice(6) : null;
    if (runId && (!evidence || evidence.runs.length !== 1 || evidence.runs[0].id !== runId || evidence.steps.some(step => step.runId !== runId)))
      return reply({ error: "pipeline_console_invalid_response" }, 503);
    return evidence ? reply(evidence) : reply({ error: "pipeline_console_invalid_response" }, 503);
  } catch { return reply({ error: "pipeline_console_unavailable" }, 503); }
}
