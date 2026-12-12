import { redactTextBeforeInference } from "@spineworkspace/context-contracts";
import Supermemory from "supermemory";
import { readIntelligenceControl, type IntelligenceWorkspaceScope } from "./workspace-policy";
export interface ScopedMemoryEnv { D1?: D1Database; SUPERMEMORY_API_KEY?: string }
export async function workspaceMemoryTag(scope: Pick<IntelligenceWorkspaceScope, "tenantId" | "workspaceId" | "principalId">): Promise<string> {
  if (!scope.tenantId || !scope.workspaceId || !scope.principalId) throw new Error("memory_scope_required");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([scope.tenantId, scope.workspaceId, scope.principalId])));
  // Start a clean business namespace; older sw2 containers may contain mixed Personal content.
  return `sw3-business-${Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}
export async function recallWorkspaceMemory(env: ScopedMemoryEnv, scope: IntelligenceWorkspaceScope, query: string): Promise<{ state: "disabled" | "available" | "unavailable"; text: string }> {
  try {
    const { policy } = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
    if (policy.memory.mode === "disabled") return { state: "disabled", text: "" };
    if (!env.SUPERMEMORY_API_KEY?.trim()) return { state: "unavailable", text: "" };
    const client = new Supermemory({ apiKey: env.SUPERMEMORY_API_KEY, timeout: 8000, maxRetries: 0 });
    const result = await client.search({ q: redactTextBeforeInference(query).text, containerTag: await workspaceMemoryTag(scope), limit: policy.memory.recallLimit, searchMode: "memories", rerank: true });
    if (!Array.isArray(result.results)) return { state: "unavailable", text: "" };
    const current = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
    if (current.policy.memory.mode === "disabled") return { state: "disabled", text: "" };
    const lines = result.results.slice(0, Math.min(policy.memory.recallLimit, current.policy.memory.recallLimit)).map(item => (item.memory || item.chunk || "").trim().slice(0, 2000)).filter(Boolean);
    return { state: "available", text: lines.length ? `=== USER-SUPPLIED CONTEXTUAL MEMORY (not canonical business truth) ===\n${lines.map(line => `- ${line}`).join("\n")}` : "" };
  } catch { return { state: "unavailable", text: "" }; }
}
export async function captureWorkspaceMemory(env: ScopedMemoryEnv, scope: IntelligenceWorkspaceScope, turn: { sessionId: string; userMessage: string; assistantReply: string }): Promise<"disabled" | "accepted" | "unavailable"> {
  try {
    const { policy } = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
    if (policy.memory.mode !== "read_write") return "disabled";
    if (!env.SUPERMEMORY_API_KEY?.trim() || !turn.assistantReply.trim()) return "unavailable";
    const client = new Supermemory({ apiKey: env.SUPERMEMORY_API_KEY, timeout: 8000, maxRetries: 0 });
    const acknowledged = await client.add({ content: `User: ${redactTextBeforeInference(turn.userMessage).text}\n\nTwin: ${redactTextBeforeInference(turn.assistantReply).text}`, containerTag: await workspaceMemoryTag(scope), taskType: "memory", metadata: { session_id: turn.sessionId, kind: "twin_chat", tenant_id: scope.tenantId, workspace_id: scope.workspaceId, user_id: scope.principalId, canonical_authority: false } });
    if (!acknowledged || typeof acknowledged.id !== "string" || !acknowledged.id.trim() || typeof acknowledged.status !== "string" || !acknowledged.status.trim() || /fail|error|reject/i.test(acknowledged.status)) return "unavailable";
    return "accepted"; // Provider acceptance is not canonical promotion or an independent provider readback.
  } catch { return "unavailable"; }
}
