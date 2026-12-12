import { z } from "zod";
import { readTwinCommand, readTwinDomainContext, PersonalMemoryIdSchema, parseTwinDomainContext, sameTwinDomainContext, type TwinDomainContext, parseContextGraphEvidence, WorkspaceTwinAnswerSchema, WorkspaceTwinPlanSchema, WorkspaceTwinSignalsSchema, type WorkspaceTwinPlan } from "@spineworkspace/contracts";
import { handleWorkspaceTwinChat, workspaceTwinContext, type WorkspaceTwinEnv } from "./workspace-twin-chat";
import { intelligenceDigest } from "./intelligence-console";
import { privateIntelligenceScope, readIntelligenceControl, type IntelligenceWorkspaceScope } from "./workspace-policy";
import { runWorkspaceContributor } from "./contributor-runtime";
const ref = z.string().trim().min(1).max(240);
const focus = z.object({ entityId: ref.optional(), entityType: ref.optional(), workId: ref.optional(), domain: ref.optional() }).passthrough();
const askInput = z.object({ query: z.string().trim().min(1).max(8000), personal_memory_id: PersonalMemoryIdSchema.optional(), entity_id: ref.optional(), account_id: ref.optional(), entity: ref.optional(), context: z.object({ focus }).strict().optional() }).strict();
const planInput = z.object({ objective: z.string().trim().min(1).max(8000), request_key: ref, context: z.object({ focus }).strict().optional() }).strict();
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const scopeValue = (scope: IntelligenceWorkspaceScope) => ({ tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.principalId });
async function readPlan(env: WorkspaceTwinEnv, scope: IntelligenceWorkspaceScope, id: string, access: TwinDomainContext): Promise<WorkspaceTwinPlan | null> {
  const row = await env.DB.prepare("SELECT status,result_json FROM workspace_twin_plans WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND id=?").bind(scope.tenantId, scope.workspaceId, scope.principalId, id).first<{ status: string; result_json: string | null }>();
  if (!row || row.status !== "complete" || !row.result_json) return null;
  const stored: unknown = JSON.parse(row.result_json);
  let value: unknown = stored;
  if (stored && typeof stored === "object" && "version" in stored && stored.version === "workspace-twin-plan-storage.v2" && "access" in stored && "plan" in stored) {
    const original = parseTwinDomainContext(stored.access);
    if (!original || !sameTwinDomainContext(original, access)) return null;
    value = stored.plan;
  } else if (access.mode === "restricted") return null;
  const parsed = WorkspaceTwinPlanSchema.safeParse(value);
  if (!parsed.success || parsed.data.planId !== id || parsed.data.scope.tenantId !== scope.tenantId || parsed.data.scope.workspaceId !== scope.workspaceId || parsed.data.scope.principalId !== scope.principalId) throw new Error("plan_readback_invalid");
  return parsed.data;
}
async function ask(request: Request, env: WorkspaceTwinEnv, scope: IntelligenceWorkspaceScope, input: z.infer<typeof askInput>) {
  const references = [input.entity_id, input.account_id, input.context?.focus.entityId].filter((value): value is string => value !== undefined);
  if (new Set(references).size > 1) return reply({ error: "conflicting_entity_references" }, 400);
  const response = await handleWorkspaceTwinChat(new Request(request.url, { method: "POST", headers: request.headers, body: JSON.stringify({ message: input.query, ...(input.personal_memory_id ? { personal_memory_id: input.personal_memory_id } : {}), ...(references[0] ? { entity_id: references[0] } : {}) }), signal: request.signal }), env);
  if (!response.ok) return response;
  // Consume only the bounded, typed owner stream. A partial answer is never
  // converted into a successful JSON answer after an error or missing completion.
  const events = (await response.text()).split("\n\n").filter(line => line.startsWith("data: ") && line !== "data: [DONE]");
  let text = "", complete = false, failed = false; const citations: string[] = [];
  for (const event of events) {
    const value: unknown = JSON.parse(event.slice(6)); if (!value || typeof value !== "object" || !("type" in value)) throw new Error("invalid_chat_event");
    if (value.type === "error") failed = true;
    if (value.type === "twin_complete") complete = true;
    if (value.type === "twin_chunk" && "content" in value && typeof value.content === "string") text += value.content;
    if (value.type === "personal_context" && "record" in value && value.record && typeof value.record === "object" && "id" in value.record && typeof value.record.id === "string") citations.push(`personal-continuity:${value.record.id}`);
    if (value.type === "context" && "entity" in value && value.entity && typeof value.entity === "object" && "evidence_ref" in value.entity && typeof value.entity.evidence_ref === "string") citations.push(value.entity.evidence_ref);
  }
  if (failed || !complete || !text.trim()) return reply({ error: "workspace_twin_answer_unavailable" }, 503);
  return reply(WorkspaceTwinAnswerSchema.parse({ version: "workspace-twin-answer.v1", scope: scopeValue(scope), response: text, citations, canonicalAuthority: false }));
}
async function plan(env: WorkspaceTwinEnv, scope: IntelligenceWorkspaceScope, input: z.infer<typeof planInput>, access: TwinDomainContext) {
  const id = `tpl_${await intelligenceDigest(JSON.stringify([scope.tenantId, scope.workspaceId, scope.principalId, input.request_key]))}`, hash = await intelligenceDigest(JSON.stringify([access, input]));
  const old = await env.DB.prepare("SELECT request_hash,status FROM workspace_twin_plans WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND id=?").bind(scope.tenantId, scope.workspaceId, scope.principalId, id).first<{ request_hash: string; status: string }>();
  if (old) {
    if (old.request_hash !== hash) return reply({ error: "plan_request_conflict" }, 409);
    const saved = await readPlan(env, scope, id, access); return saved ? reply(saved) : reply({ error: old.status === "generating" ? "plan_generation_unconfirmed" : "plan_generation_failed", planId: id }, 409);
  }
  const control = await readIntelligenceControl(env.DB, scope.tenantId, scope.workspaceId);
  if (!control.policy.routing.enabled || !control.policy.contributors.includes("planner")) return reply({ error: "planner_activation_required" }, 409);
  const context = await workspaceTwinContext(env, scope, input.context?.focus.entityId);
  const claim = crypto.randomUUID(), createdAt = new Date().toISOString();
  const inserted = await env.DB.prepare("INSERT INTO workspace_twin_plans (tenant_id,workspace_id,actor_id,id,request_hash,claim_id,status,created_at,policy_revision) VALUES (?,?,?,?,?,?,'generating',?,?) ON CONFLICT(tenant_id,workspace_id,actor_id,id) DO NOTHING").bind(scope.tenantId, scope.workspaceId, scope.principalId, id, hash, claim, createdAt, control.revision).run();
  if (!inserted.success) throw new Error("plan_claim_failed");
  const admitted = await env.DB.prepare("SELECT claim_id FROM workspace_twin_plans WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND id=?").bind(scope.tenantId, scope.workspaceId, scope.principalId, id).first<{ claim_id: string }>();
  if (admitted?.claim_id !== claim) return reply({ error: "plan_generation_unconfirmed", planId: id }, 409);
  try {
    const result = await runWorkspaceContributor({ ...env, D1: env.DB }, scope, { contributor: "planner", objective: input.objective, context: context.text, taskId: id });
    const actual = await readIntelligenceControl(env.DB, scope.tenantId, scope.workspaceId);
    if (actual.revision !== control.revision) throw new Error("plan_policy_changed");
    const value = WorkspaceTwinPlanSchema.parse({ version: "workspace-twin-plan.v1", scope: scopeValue(scope), planId: id, createdAt, policyRevision: control.revision, proposal: { type: "read_only_plan", text: result.content, executionAuthorized: false, canonicalAuthority: false } });
    const written = await env.DB.prepare("UPDATE workspace_twin_plans SET status='complete',result_json=? WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND id=? AND claim_id=? AND status='generating'").bind(JSON.stringify({ version: "workspace-twin-plan-storage.v2", access, plan: value }), scope.tenantId, scope.workspaceId, scope.principalId, id, claim).run();
    if (!written.success) throw new Error("plan_write_failed");
    const saved = await readPlan(env, scope, id, access); if (!saved) throw new Error("plan_readback_unavailable"); return reply(saved);
  } catch {
    await env.DB.prepare("UPDATE workspace_twin_plans SET status='failed' WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND id=? AND claim_id=? AND status='generating'").bind(scope.tenantId, scope.workspaceId, scope.principalId, id, claim).run();
    return reply({ error: "workspace_twin_plan_unavailable", planId: id }, 503);
  }
}
async function signals(env: WorkspaceTwinEnv, scope: IntelligenceWorkspaceScope) {
  if (!env.PIPELINE || !env.SERVICE_SECRET) throw new Error("workspace_admissions_unavailable");
  const response = await env.PIPELINE.fetch(new Request("https://pipeline/internal/console/context-graph", { headers: { "x-service-secret": env.SERVICE_SECRET, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": scope.role }, signal: AbortSignal.timeout(8000), redirect: "manual" }));
  if (!response.ok) throw new Error("workspace_admissions_unavailable");
  const graph = parseContextGraphEvidence(await response.json(), scope); if (!graph) throw new Error("workspace_admissions_invalid");
  return reply(WorkspaceTwinSignalsSchema.parse({ version: "workspace-twin-signals.v1", scope: scopeValue(scope), source: "canonical_admission", observedAt: graph.observedAt, inferencePerformed: false, truncated: graph.truncated,
    signals: graph.nodes.map(node => ({ id: node.evidenceRef, entityId: node.id, label: node.label, entityType: node.type, version: node.version, admittedAt: node.admittedAt, evidenceRef: node.evidenceRef })) }));
}
export async function handleWorkspaceTwinOperation(request: Request, env: WorkspaceTwinEnv): Promise<Response> {
  const scope = privateIntelligenceScope(request, env.SERVICE_SECRET); if (!scope) return reply({ error: "verified_workspace_required" }, 403);
  const access = readTwinDomainContext(request); if (!access) return reply({ error: "verified_domain_context_required" }, 403);
  const url = new URL(request.url), suffix = url.pathname.replace(/^\/internal\/workspace-twin\//, "");
  if (url.search) return reply({ error: "invalid_twin_request" }, 400);
  try {
    if (request.method === "GET" && /^plans\/tpl_[a-f0-9]{64}$/.test(suffix)) { const saved = await readPlan(env, scope, suffix.slice(6), access); return saved ? reply(saved) : reply({ error: "plan_not_completed_or_visible" }, 404); }
    if (request.method !== "POST" || !["ask", "assign", "signals"].includes(suffix)) return reply({ error: "route_not_found" }, 404);
    let body: unknown; try { body = await readTwinCommand(request); } catch { return reply({ error: "invalid_twin_request" }, 400); }
    if ((access.mode === "restricted" || access.domainId === "personal") && suffix === "signals") return reply({ error: "twin_domain_evidence_not_supported" }, 409);
    if ((access.mode === "restricted" || access.domainId === "personal") && body && typeof body === "object" && ("entity_id" in body || "account_id" in body || "entity" in body || ("context" in body && body.context && typeof body.context === "object" && "focus" in body.context && body.context.focus && typeof body.context.focus === "object" && "entityId" in body.context.focus))) return reply({ error: "twin_domain_evidence_not_supported" }, 409);
    if (suffix === "signals") return z.object({}).strict().safeParse(body).success ? await signals(env, scope) : reply({ error: "invalid_twin_request" }, 400);
    if (suffix === "ask") { const parsed = askInput.safeParse(body); return parsed.success ? await ask(request, env, scope, parsed.data) : reply({ error: "invalid_twin_request" }, 400); }
    const parsed = planInput.safeParse(body); return parsed.success ? await plan(env, scope, parsed.data, access) : reply({ error: "invalid_twin_request" }, 400);
  } catch { return reply({ error: "workspace_twin_unavailable" }, 503); }
}
