import { AGENT_RUNTIME_STATUS_VERSION, parseAgentRuntimeStatus } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

/**
 * GET /api/v1/runtime/status — the Agent Runtime's own health read.
 *
 * The `iw-agent-runtime` worker's /health lists its service bindings and data stores and answers 503
 * when any of them is degraded. The Gateway verifies the caller, workspace and role, relays that map
 * unchanged, and refuses when the runtime cannot answer. Nothing is synthesized from absence.
 */
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handleAgentRuntimeStatus(
  request: Request,
  scope: ApprovalReviewScope,
  deps: { runtime?: { fetch(request: Request): Promise<Response> } }
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role))
    return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/runtime/status" || url.search)
    return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!deps.runtime) return reply({ error: "agent_runtime_unavailable" }, 503);
  try {
    const response = await deps.runtime.fetch(
      new Request("https://runtime/health", {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      })
    );
    if (response.status !== 200 && response.status !== 503)
      return reply({ error: "agent_runtime_unavailable" }, 502);
    const raw: unknown = await response.json().catch(() => null);
    const record =
      raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    if (!record || typeof record.service !== "string")
      return reply({ error: "agent_runtime_invalid" }, 502);
    const checks = Object.entries(record)
      .filter(
        ([name, value]) =>
          typeof value === "string" &&
          !["service", "status", "environment", "note"].includes(name) && value.length > 0
      )
      .map(([name, value]) => ({ name, state: String(value) }));
    const evidence = parseAgentRuntimeStatus({
      version: AGENT_RUNTIME_STATUS_VERSION,
      service: record.service,
      environment: typeof record.environment === "string" && record.environment ? record.environment : "unknown",
      state: response.status === 200 ? "ok" : "degraded",
      observedAt: new Date().toISOString(),
      ...(typeof record.note === "string" && record.note ? { note: record.note } : {}),
      checks,
    });
    return evidence ? reply(evidence) : reply({ error: "agent_runtime_invalid" }, 502);
  } catch {
    return reply({ error: "agent_runtime_unavailable" }, 503);
  }
}
