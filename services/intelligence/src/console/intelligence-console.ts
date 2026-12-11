import { z } from "zod";
import { CONTRIBUTOR_IDS, IntelligencePreviewSchema, WorkspaceIntelligencePolicySchema, parseIntelligenceConsoleEvidence, type IntelligenceConsoleEvidence, type IntelligencePreview } from "@spineworkspace/contracts";
import { resolveConnectedModelRoute } from "@spineworkspace/cloudflare-adapters";
import { discoverIntelligenceModelInventory, type IntelligenceModelEnv } from "../lib/model-inventory";
import { changeIntelligenceControl, privateIntelligenceScope, readIntelligenceControl, restrictModelRoutes, type IntelligenceWorkspaceScope } from "./workspace-policy";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const ChangeSchema = z.object({ revision: z.number().int().nonnegative(), requestKey: z.string().trim().min(1).max(240), policy: WorkspaceIntelligencePolicySchema }).strict();
const PreviewInput = z.object({ requestKey: z.string().trim().min(1).max(240), revision: z.number().int().nonnegative(), prompt: z.string().trim().min(1).max(8000), context: z.string().max(16000), contributor: z.enum(CONTRIBUTOR_IDS).nullable() }).strict();
export type IntelligenceConsoleEnv = IntelligenceModelEnv & { SERVICE_SECRET?: string; SUPERMEMORY_API_KEY?: string };
export async function intelligenceDigest(value: string): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join(""); }
export async function readIntelligenceConsole(env: IntelligenceConsoleEnv, scope: IntelligenceWorkspaceScope): Promise<IntelligenceConsoleEvidence> {
  const control = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
  const inventory = await discoverIntelligenceModelInventory({ env, ...scope });
  const allowed = new Set(restrictModelRoutes(inventory.routes, control.policy).map(route => route.route_id));
  const previews = await env.D1!.prepare("SELECT result_json FROM workspace_intelligence_previews WHERE tenant_id = ? AND workspace_id = ? AND actor_id = ? ORDER BY created_at DESC, id LIMIT 20").bind(scope.tenantId, scope.workspaceId, scope.principalId).all<{ result_json: string }>();
  if (!previews.success) throw new Error("intelligence_preview_read_unavailable");
  const evidence = parseIntelligenceConsoleEvidence({ version: "intelligence-console.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.principalId }, observedAt: new Date().toISOString(), control, catalogState: inventory.catalogState,
    routes: inventory.routes.slice(0, 200).map(route => ({ id: route.route_id, provider: route.provider_id, model: route.model_id, contextWindow: route.context_window ?? null, admitted: allowed.has(route.route_id) })), routesTruncated: inventory.routes.length > 200,
    memoryProvider: { id: "supermemory", configured: Boolean(env.SUPERMEMORY_API_KEY?.trim()), scope: "tenant_workspace_user", canonicalAuthority: false },
    previews: previews.results.map(row => JSON.parse(row.result_json)),
  }, scope);
  if (!evidence) throw new Error("intelligence_console_evidence_invalid");
  return evidence;
}
async function preview(env: IntelligenceConsoleEnv, scope: IntelligenceWorkspaceScope, input: z.infer<typeof PreviewInput>): Promise<Response> {
  const control = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
  if (control.revision !== input.revision) return reply({ error: "intelligence_revision_conflict" }, 409);
  const id = `ipr_${await intelligenceDigest(JSON.stringify([scope.tenantId, scope.workspaceId, scope.principalId, input.requestKey]))}`;
  const requestHash = await intelligenceDigest(JSON.stringify(input));
  const old = await env.D1!.prepare("SELECT request_hash FROM workspace_intelligence_previews WHERE tenant_id = ? AND workspace_id = ? AND actor_id = ? AND id = ?").bind(scope.tenantId, scope.workspaceId, scope.principalId, id).first<{ request_hash: string }>();
  if (old) return old.request_hash === requestHash ? reply({ accepted: true, id }) : reply({ error: "preview_request_conflict" }, 409);
  const inventory = await discoverIntelligenceModelInventory({ env, ...scope });
  const current = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
  if (current.revision !== control.revision) return reply({ error: "intelligence_revision_conflict" }, 409);
  const routes = restrictModelRoutes(inventory.routes, current.policy), intent = input.contributor ? "agent-reasoning" : "chat";
  const enrolled = !input.contributor || control.policy.contributors.includes(input.contributor);
  const resolution = resolveConnectedModelRoute(scope, { intent, capabilityFloor: { requiredCapabilities: ["chat"] } }, routes);
  const eligible = enrolled && (resolution.state === "resolved_provider" || resolution.state === "resolved_host");
  const route = eligible && "route" in resolution ? resolution.route : null;
  const result: IntelligencePreview = { id, createdAt: new Date().toISOString(), policyRevision: control.revision, intent, contributor: input.contributor,
    promptHash: await intelligenceDigest(input.prompt), promptCharacters: input.prompt.length, contextCharacters: input.context.length, disposition: eligible ? "eligible" : "blocked",
    reason: !enrolled ? "Contributor is not enrolled for this workspace" : !control.policy.routing.enabled ? "Model routing is disabled for this workspace" : eligible ? "An admitted route meets the preview capability floor" : inventory.catalogState === "unavailable" ? "Model catalog is unavailable" : "No admitted route meets the preview capability floor",
    routeId: route?.route_id ?? null, providerId: route?.provider_id ?? null, modelId: route?.model_id ?? null, inferencePerformed: false };
  const written = await env.D1!.prepare("INSERT INTO workspace_intelligence_previews (tenant_id,workspace_id,actor_id,id,request_hash,result_json,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(tenant_id,workspace_id,actor_id,id) DO NOTHING")
    .bind(scope.tenantId, scope.workspaceId, scope.principalId, id, requestHash, JSON.stringify(result), result.createdAt).run();
  if (!written.success) throw new Error("preview_write_failed");
  const saved = await env.D1!.prepare("SELECT request_hash, result_json FROM workspace_intelligence_previews WHERE tenant_id = ? AND workspace_id = ? AND actor_id = ? AND id = ?").bind(scope.tenantId, scope.workspaceId, scope.principalId, id).first<{ request_hash: string; result_json: string }>();
  if (!saved || saved.request_hash !== requestHash) return reply({ error: "preview_request_conflict" }, 409);
  if (!IntelligencePreviewSchema.safeParse(JSON.parse(saved.result_json)).success) throw new Error("preview_readback_failed");
  return reply({ accepted: true, id });
}
export async function handleIntelligenceConsole(request: Request, env: IntelligenceConsoleEnv): Promise<Response> {
  const scope = privateIntelligenceScope(request, env.SERVICE_SECRET);
  if (!scope) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url), prefix = "/internal/console/intelligence", suffix = url.pathname.slice(prefix.length);
  if (!url.pathname.startsWith(prefix) || url.search || !["", "/policy", "/previews"].includes(suffix)) return reply({ error: "route_not_found" }, 404);
  if (request.method === "PUT" && suffix === "/policy" && !["owner", "admin"].includes(scope.role)) return reply({ error: "forbidden" }, 403);
  if (request.method !== "GET" && !(request.method === "PUT" && suffix === "/policy") && !(request.method === "POST" && suffix === "/previews")) return reply({ error: "method_not_allowed" }, 405);
  try {
    if (request.method === "GET") return reply(await readIntelligenceConsole(env, scope));
    const raw = await request.text(); if (raw.length > 32_000) return reply({ error: "invalid_intelligence_request" }, 400);
    let body: unknown; try { body = JSON.parse(raw); } catch { return reply({ error: "invalid_intelligence_request" }, 400); }
    if (request.method === "PUT") {
      const parsed = ChangeSchema.safeParse(body); if (!parsed.success) return reply({ error: "invalid_intelligence_policy" }, 400);
      await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
      if (parsed.data.policy.memory.mode !== "disabled" && !env.SUPERMEMORY_API_KEY?.trim()) return reply({ error: "memory_provider_not_configured" }, 409);
      const revision = await changeIntelligenceControl(env.D1!, scope, parsed.data);
      return revision === null ? reply({ error: "intelligence_revision_conflict" }, 409) : reply({ accepted: true, revision });
    }
    const parsed = PreviewInput.safeParse(body); return parsed.success ? await preview(env, scope, parsed.data) : reply({ error: "invalid_intelligence_preview" }, 400);
  } catch { return reply({ error: "intelligence_console_unavailable" }, 503); }
}
