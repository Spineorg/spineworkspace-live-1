/**
 * Supermemory helpers for the Knowledge service.
 *
 * Reference/RAG material is dual-written with taskType "superrag"
 * (chunk + embed only — no fact extraction, ~5x cheaper) under a
 * tenant-scoped containerTag, and searched with searchMode "documents".
 *
 * This augments the pgvector pipeline; Neon/D1 remain the systems of record
 * and Supermemory failures never fail an ingest or search request.
 */
import Supermemory from "supermemory";

const CONTAINER_TAG_MAX = 100;

/** Tenant-scoped reference-material scope for Knowledge documents. */
export function buildKnowledgeTag(tenantId: string): string {
  const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
  const tag = `sw:tenant_${sanitize(tenantId)}:knowledge`;
  return tag.length <= CONTAINER_TAG_MAX ? tag : tag.slice(0, CONTAINER_TAG_MAX);
}

function createClient(apiKey?: string): Supermemory | null {
  if (!apiKey) return null;
  return new Supermemory({ apiKey });
}

export interface KnowledgeDocumentRef {
  tenant_id: string;
  canonical_id: string;
  name: string;
  content: string;
  doc_type?: string;
  entity_type?: string;
  entity_id?: string;
}

/**
 * POST /v3/documents (taskType superrag) — Supermemory chunks and embeds
 * server-side, so the full document goes in one call (no chunk loop here).
 */
export async function ingestDocumentToSupermemory(
  apiKey: string | undefined,
  doc: KnowledgeDocumentRef
): Promise<void> {
  const client = createClient(apiKey);
  if (!client) return;

  try {
    await client.add({
      content: `# ${doc.name}\n\n${doc.content}`,
      containerTag: buildKnowledgeTag(doc.tenant_id),
      taskType: "superrag",
      customId: `knowledge-doc-${doc.canonical_id}`,
      metadata: {
        tenant_id: doc.tenant_id,
        canonical_id: doc.canonical_id,
        kind: "knowledge_document",
        ...(doc.doc_type ? { doc_type: doc.doc_type } : {}),
        ...(doc.entity_type ? { entity_type: doc.entity_type } : {}),
        ...(doc.entity_id ? { entity_id: doc.entity_id } : {}),
      },
    });
  } catch (err: unknown) {
    console.warn(
      "[Supermemory] knowledge dual-write failed:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

export interface SupermemoryDocumentHit {
  id: string;
  content: string;
  score: number | null;
  metadata: Record<string, unknown>;
}

/** POST /v3/search equivalent via SDK — raw chunks for RAG grounding. */
export async function searchKnowledgeDocuments(
  apiKey: string | undefined,
  tenantId: string,
  query: string,
  limit = 10
): Promise<SupermemoryDocumentHit[]> {
  const client = createClient(apiKey);
  if (!client) return [];

  try {
    const response = await client.search({
      q: query,
      containerTag: buildKnowledgeTag(tenantId),
      limit,
      searchMode: "documents",
      rerank: true,
    });

    const hits: SupermemoryDocumentHit[] = [];
    for (const result of response.results ?? []) {
      const content = result.chunk || result.memory;
      if (!content) continue;
      hits.push({
        id: result.id,
        content: content.trim(),
        score: result.similarity ?? null,
        metadata: (result.metadata ?? {}) as Record<string, unknown>,
      });
    }
    return hits;
  } catch (err: unknown) {
    console.warn(
      "[Supermemory] document search failed:",
      err instanceof Error ? err.message : String(err)
    );
    return [];
  }
}
