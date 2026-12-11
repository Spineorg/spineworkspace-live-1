/**
 * Supermemory helpers for the Intelligence Twin chat surface.
 *
 * Mirrors the reference integration in
 * services/iw-agent-runtime/src/ecosystem/supermemory.ts — kept local because
 * each Worker deploys independently.
 *
 * Memory is only active when both tenantId and userId are present: the
 * containerTag is the per-user isolation boundary, and writing tenant-level
 * chat into a shared tag would leak context across users.
 */
import Supermemory from "supermemory";

const CONTAINER_TAG_MAX = 100;

/** Per-user Twin memory scope: one containerTag per tenant + user pair. */
export function buildTwinContainerTag(tenantId: string, userId: string): string {
  const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
  const tag = `sw:tenant_${sanitize(tenantId)}:user_${sanitize(userId)}`;
  return tag.length <= CONTAINER_TAG_MAX ? tag : tag.slice(0, CONTAINER_TAG_MAX);
}

function createClient(apiKey?: string): Supermemory | null {
  if (!apiKey) return null;
  return new Supermemory({ apiKey });
}

/** POST /v4/search — recall extracted facts for this user before the LLM answers. */
export async function recallTwinMemories(
  apiKey: string | undefined,
  tenantId: string,
  userId: string,
  query: string,
  limit = 8
): Promise<string> {
  const client = createClient(apiKey);
  if (!client) return "";

  try {
    const response = await client.search({
      q: query,
      containerTag: buildTwinContainerTag(tenantId, userId),
      limit,
      searchMode: "memories",
      rerank: true,
    });

    const lines: string[] = [];
    for (const result of response.results ?? []) {
      const text = result.memory || result.chunk;
      if (text) lines.push(`- ${text.trim()}`);
    }
    if (!lines.length) return "";
    return `=== SUPERMEMORY (cross-session Twin recall) ===\n${lines.join("\n")}`;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[Supermemory] recall failed:", message);
    return "";
  }
}

/** POST /v3/documents (taskType memory) — persist one completed Twin exchange. */
export async function ingestTwinTurn(
  apiKey: string | undefined,
  tenantId: string,
  userId: string,
  params: { sessionId: string; userMessage: string; assistantReply: string }
): Promise<void> {
  const client = createClient(apiKey);
  if (!client || !params.assistantReply.trim()) return;

  try {
    await client.add({
      content: `User: ${params.userMessage}\n\nTwin: ${params.assistantReply}`,
      containerTag: buildTwinContainerTag(tenantId, userId),
      taskType: "memory",
      metadata: {
        session_id: params.sessionId,
        kind: "twin_chat",
        tenant_id: tenantId,
        user_id: userId,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[Supermemory] ingest failed:", message);
  }
}
