import { readTwinCommand, TWIN_DOMAIN_CONTEXT_HEADER, twinDomainContextHeader, sameTwinDomainContext, WorkspaceTwinAnswerSchema, WorkspaceTwinPlanSchema, WorkspaceTwinSignalsSchema, parseIntelligenceConsoleEvidence } from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
import { resolveTwinDomainContext } from "./twin-domain-context";
export interface IntelligenceConsoleGatewayDeps { DB?: D1Database; intelligence?: { fetch(request: Request): Promise<Response> }; serviceSecret?: string }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function handleIntelligenceConsoleGateway(request: Request, scope: ApprovalReviewScope, deps: IntelligenceConsoleGatewayDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId) return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role)) return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId) return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url), prefix = "/api/v1/intelligence-console", suffix = url.pathname.slice(prefix.length);
  if (!url.pathname.startsWith(prefix) || url.search || !["", "/policy", "/previews"].includes(suffix)) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "PUT" && suffix === "/policy") && !(request.method === "POST" && suffix === "/previews")) return reply({ error: "method_not_allowed" }, 405);
  if (request.method === "PUT" && !["owner", "admin"].includes(role)) return reply({ error: "forbidden" }, 403);
  if (!deps.intelligence || !deps.serviceSecret) return reply({ error: "intelligence_console_unavailable" }, 503);
  try {
    const body = request.method === "GET" ? undefined : await request.text(); if (body && body.length > 32_000) return reply({ error: "invalid_intelligence_request" }, 400);
    const response = await deps.intelligence.fetch(new Request(`https://intelligence/internal/console/intelligence${suffix}`, { method: request.method, body,
      headers: { "content-type": "application/json", "x-service-secret": deps.serviceSecret, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId, "x-actor-role": role }, redirect: "manual", signal: AbortSignal.timeout(12_000) }));
    if (!response.ok) return reply({ error: response.status === 409 ? "intelligence_revision_or_setup_conflict" : "intelligence_console_unavailable" }, [400, 403, 409].includes(response.status) ? response.status : 503);
    const value: unknown = await response.json();
    if (request.method === "GET") { const data = parseIntelligenceConsoleEvidence(value, { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }); return data ? reply(data) : reply({ error: "intelligence_console_invalid_response" }, 503); }
    if (!value || typeof value !== "object" || !("accepted" in value) || value.accepted !== true) return reply({ error: "intelligence_console_invalid_response" }, 503);
    if (request.method === "PUT" && "revision" in value && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision > 0) return reply({ accepted: true, revision: value.revision });
    if (request.method === "POST" && "id" in value && typeof value.id === "string" && /^ipr_[a-f0-9]{64}$/.test(value.id)) return reply({ accepted: true, id: value.id });
    return reply({ error: "intelligence_console_invalid_response" }, 503);
  } catch { return reply({ error: "intelligence_console_unavailable" }, 503); }
}
/** Fresh Gateway membership is the only authority for the workspace Twin lane. */
export async function handleWorkspaceTwinChat(request: Request, scope: ApprovalReviewScope, deps: IntelligenceConsoleGatewayDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId) return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(scope.membershipRole.toLowerCase())) return reply({ error: "forbidden" }, 403);
  const expected = request.headers.get("x-expected-workspace-id");
  if (expected && expected !== scope.workspaceId) return reply({ error: "workspace_scope_changed" }, 409);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  if (!deps.intelligence || !deps.serviceSecret) return reply({ error: "workspace_twin_unavailable" }, 503);
  try {
    const body = JSON.stringify(await readTwinCommand(request)); if (body.length > 32_000) return reply({ error: "invalid_twin_request" }, 400);
    const domainContext = await resolveTwinDomainContext(deps.DB, scope);
    const input = JSON.parse(body);
    if (domainContext.mode === "restricted" && input?.entity_id !== undefined) return reply({ error: "twin_domain_evidence_not_supported" }, 409);
    const upstream = await deps.intelligence.fetch(new Request("https://intelligence/internal/workspace-twin/chat", { method: "POST", body,
      headers: { "content-type": "application/json", "x-service-secret": deps.serviceSecret, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId, "x-actor-role": scope.membershipRole.toLowerCase(), [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(domainContext) }, signal: request.signal, redirect: "manual" }));
    let contextUnchanged = false;
    try {
      contextUnchanged = sameTwinDomainContext(domainContext, await resolveTwinDomainContext(deps.DB, scope));
    } finally {
      // No body has been delivered yet. Do not wait on a provider's cancellation promise.
      if (!contextUnchanged) void upstream.body?.cancel().catch(() => {});
    }
    if (!contextUnchanged) return reply({ error: "twin_domain_context_changed" }, 409);
    const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Type": upstream.headers.get("content-type") || "application/json" });
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch { return reply({ error: "workspace_twin_unavailable" }, 503); }
}

/** SDK operations use the same private workspace owner as chat, never tenant-only DO state. */
export async function handleWorkspaceTwinOperation(request: Request, scope: ApprovalReviewScope, deps: IntelligenceConsoleGatewayDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId) return reply({ error: "product_session_required" }, 401);
  const role = scope.membershipRole.toLowerCase();
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(role)) return reply({ error: "forbidden" }, 403);
  const expected = request.headers.get("x-expected-workspace-id"); if (expected !== scope.workspaceId) return reply({ error: "workspace_scope_changed" }, 409);
  const url = new URL(request.url), match = url.pathname.match(/^\/api\/v1\/cognitive\/twin\/(ask|assign|signals|plans\/tpl_[a-f0-9]{64})$/);
  if (!match || url.search || request.method !== (match[1].startsWith("plans/") ? "GET" : "POST")) return reply({ error: "route_not_found" }, 404);
  if (!deps.intelligence || !deps.serviceSecret) return reply({ error: "workspace_twin_unavailable" }, 503);
  try {
    const body = request.method === "GET" ? undefined : JSON.stringify(await readTwinCommand(request)); if (body && body.length > 32_000) return reply({ error: "invalid_twin_request" }, 400);
    const domainContext = await resolveTwinDomainContext(deps.DB, scope);
    const input = body ? JSON.parse(body) : null;
    if (domainContext.mode === "restricted" && (match[1] === "signals" || input?.entity_id !== undefined || input?.account_id !== undefined || input?.entity !== undefined || input?.context?.focus?.entityId !== undefined)) return reply({ error: "twin_domain_evidence_not_supported" }, 409);
    const response = await deps.intelligence.fetch(new Request(`https://intelligence/internal/workspace-twin/${match[1]}`, { method: request.method, body,
      headers: { "content-type": "application/json", "x-service-secret": deps.serviceSecret, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId, "x-actor-role": role, [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(domainContext) }, redirect: "manual", signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]) }));
    if (!sameTwinDomainContext(domainContext, await resolveTwinDomainContext(deps.DB, scope))) return reply({ error: "twin_domain_context_changed" }, 409);
    if (!response.ok) return reply({ error: response.status === 409 ? "workspace_twin_activation_or_request_conflict" : "workspace_twin_unavailable" }, [400, 403, 404, 409].includes(response.status) ? response.status : 503);
    const schema = match[1] === "ask" ? WorkspaceTwinAnswerSchema : match[1] === "signals" ? WorkspaceTwinSignalsSchema : WorkspaceTwinPlanSchema;
    const parsed = schema.safeParse(await response.json()); if (!parsed.success) return reply({ error: "workspace_twin_invalid_response" }, 503);
    const actual = parsed.data.scope;
    if (actual.tenantId !== scope.tenantId || actual.workspaceId !== scope.workspaceId || actual.principalId !== scope.actorId) return reply({ error: "workspace_twin_invalid_scope" }, 503);
    if (match[1].startsWith("plans/") && (!("planId" in parsed.data) || parsed.data.planId !== match[1].slice(6))) return reply({ error: "workspace_twin_invalid_plan" }, 503);
    return reply(parsed.data);
  } catch { return reply({ error: "workspace_twin_unavailable" }, 503); }
}
