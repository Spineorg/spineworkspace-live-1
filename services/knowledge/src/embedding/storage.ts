/**
 * Embedding Storage
 *
 * Handles persistence of embeddings to the database via Pipeline db-proxy.
 * Also performs dual-writes to Cloudflare Vectorize and Cloudflare AI Search.
 */

import type { Chunk } from "../chunking";
import { formatForPgVector } from "./service";

// ============================================================================
// Types
// ============================================================================

export interface StoredChunk {
  id: string;
  tenantId: string;
  content: string;
  contentHash: string;
  chunkIndex: number;
  chunkType: string;
  charStart?: number;
  charEnd?: number;
  tokenCount?: number;
  sourceType: string;
  sourceName?: string;
  entityType?: string;
  entityId?: string;
  fileId?: string;
  sessionId?: string;
}

export interface StoredEmbedding {
  id: string;
  chunkId: string;
  embedding: number[];
  model: string;
  dimensions: number;
}

export interface StoreChunkOptions {
  tenantId: string;
  sourceType: string;
  sourceName?: string;
  entityType?: string;
  entityId?: string;
  fileId?: string;
  sessionId?: string;
  versionId?: string;
}

// ============================================================================
// DB Proxy Helper
// ============================================================================

// ============================================================================
// Chunk Storage (CF D1 Native)
// ============================================================================

/**
 * Store chunks directly in Cloudflare D1
 */
export async function storeChunks(
  env: any,
  chunks: Chunk[],
  options: StoreChunkOptions
): Promise<string[]> {
  if (chunks.length === 0) return [];
  if (!env.DB) {
    throw new Error("D1 database binding not configured");
  }

  const ids: string[] = [];
  const stmt = env.DB.prepare(
    `INSERT INTO document_chunks (
      id, tenant_id, chunk_index, chunk_type, content, content_hash, char_start, char_end, token_count, source_type, source_name, entity_type, entity_id, file_id, session_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const batch = chunks.map((chunk) => {
    const id = crypto.randomUUID();
    ids.push(id);
    return stmt.bind(
      id,
      options.tenantId,
      chunk.metadata.chunkIndex,
      chunk.metadata.chunkType,
      chunk.content,
      chunk.contentHash,
      chunk.metadata.charStart || null,
      chunk.metadata.charEnd || null,
      chunk.metadata.tokenCount || null,
      options.sourceType,
      options.sourceName || null,
      options.entityType || null,
      options.entityId || null,
      options.fileId || null,
      options.sessionId || null
    );
  });

  try {
    await env.DB.batch(batch);
    return ids;
  } catch (error: any) {
    console.error("Failed to store chunks in D1:", error.message);
    throw error;
  }
}

/**
 * Get chunks by IDs directly from Cloudflare D1
 */
export async function getChunksByIds(env: any, chunkIds: string[]): Promise<StoredChunk[]> {
  if (chunkIds.length === 0) return [];
  if (!env.DB) {
    throw new Error("D1 database binding not configured");
  }

  try {
    const placeholders = chunkIds.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id, tenant_id, content, content_hash, chunk_index, chunk_type, char_start, char_end, token_count, source_type, source_name, entity_type, entity_id, file_id, session_id
       FROM document_chunks
       WHERE id IN (${placeholders})`
    )
      .bind(...chunkIds)
      .all();

    return results.map((r: any) => ({
      id: r.id,
      tenantId: r.tenant_id,
      content: r.content,
      contentHash: r.content_hash,
      chunkIndex: r.chunk_index,
      chunkType: r.chunk_type,
      charStart: r.char_start,
      charEnd: r.char_end,
      tokenCount: r.token_count,
      sourceType: r.source_type,
      sourceName: r.source_name,
      entityType: r.entity_type,
      entityId: r.entity_id,
      fileId: r.file_id,
      sessionId: r.session_id,
    }));
  } catch (error: any) {
    console.error("Failed to get chunks by ids from D1:", error.message);
    throw error;
  }
}

/**
 * Get chunks without embeddings directly from D1
 */
export async function getChunksWithoutEmbeddings(
  env: any,
  tenantId: string,
  limit: number = 100
): Promise<StoredChunk[]> {
  if (!env.DB) {
    throw new Error("D1 database binding not configured");
  }

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, tenant_id, content, content_hash, chunk_index, chunk_type, char_start, char_end, token_count, source_type, source_name, entity_type, entity_id, file_id, session_id
       FROM document_chunks
       WHERE tenant_id = ?
       LIMIT ?`
    )
      .bind(tenantId, limit)
      .all();

    return results.map((r: any) => ({
      id: r.id,
      tenantId: r.tenant_id,
      content: r.content,
      contentHash: r.content_hash,
      chunkIndex: r.chunk_index,
      chunkType: r.chunk_type,
      charStart: r.char_start,
      charEnd: r.char_end,
      tokenCount: r.token_count,
      sourceType: r.source_type,
      sourceName: r.source_name,
      entityType: r.entity_type,
      entityId: r.entity_id,
      fileId: r.file_id,
      sessionId: r.session_id,
    }));
  } catch (error: any) {
    console.error("Failed to get chunks without embeddings from D1:", error.message);
    throw error;
  }
}

// ============================================================================
// Embedding Storage (CF Vectorize & AI Search Native)
// ============================================================================

/**
 * Store embeddings directly in Cloudflare Vectorize
 */
export async function storeEmbeddings(
  env: any,
  tenantId: string,
  embeddings: Array<{
    chunkId: string;
    embedding: number[];
    model: string;
  }>
): Promise<string[]> {
  if (embeddings.length === 0) return [];

  // Write to CF Vectorize if bound in the environment
  if (env?.VECTORIZE_INDEX) {
    try {
      const vectors = embeddings.map((emb) => ({
        id: emb.chunkId,
        values: emb.embedding,
        metadata: {
          tenant_id: tenantId,
          model: emb.model,
        },
      }));
      await env.VECTORIZE_INDEX.upsert(vectors);
      console.log(`[Vectorize] Upserted ${vectors.length} vectors directly to CF Vectorize`);
    } catch (vecErr: any) {
      console.error(`[Vectorize] Failed to upsert directly to CF Vectorize: ${vecErr.message}`);
      throw vecErr;
    }
  }

  return embeddings.map((e) => e.chunkId);
}

/**
 * Store session embeddings directly in Cloudflare AI Search
 */
export async function storeSessionEmbedding(
  env: any,
  tenantId: string,
  sessionId: string,
  embeddingType: "summary" | "memory" | "tool_call" | "full_session",
  contentEmbedded: string,
  _embedding: number[],
  _model: string = "text-embedding-3-small"
): Promise<string> {
  const docId = `session-${sessionId}-${embeddingType}`;

  // Write to CF AI Search if bound in the environment
  if (env?.AI_SEARCH) {
    try {
      const instance = env.AI_SEARCH.get("spineworkspace-knowledge");
      const markdown = `
# Session ${sessionId} (${embeddingType})
- Session ID: ${sessionId}
- Embedding Type: ${embeddingType}
- Tenant ID: ${tenantId}

${contentEmbedded}
`.trim();

      await instance.items.upload(`${docId}.md`, markdown, {
        metadata: {
          session_id: sessionId,
          embedding_type: embeddingType,
          tenant_id: tenantId,
        },
      });
      console.log(`[AISearch] Uploaded session embedding ${docId} directly to AI Search`);
    } catch (aiErr: any) {
      console.error(`[AISearch] Failed to upload directly to AI Search: ${aiErr.message}`);
      // Do not fail if AI Search fails
    }
  }

  return docId;
}

// ============================================================================
// Bulk Operations
// ============================================================================

/**
 * Process and store document: chunk + embed + store
 */
export async function processAndStoreDocument(
  env: any,
  content: string,
  options: StoreChunkOptions & {
    embedder: {
      embedBatch: (texts: string[]) => Promise<{
        embeddings: Array<{ index: number; embedding: number[]; tokenCount: number }>;
        model: string;
      }>;
    };
    fileType?: string;
  }
): Promise<{
  chunkIds: string[];
  embeddingIds: string[];
  totalChunks: number;
  totalTokens: number;
}> {
  const { chunkDocument } = await import("../chunking");

  // 1. Chunk the document
  const chunkResult = await chunkDocument(content, {
    sourceType: options.sourceType,
    fileType: options.fileType,
  });

  // 2. Store chunks
  const chunkIds = await storeChunks(env, chunkResult.chunks, options);

  // 3. Generate embeddings
  const texts = chunkResult.chunks.map((c) => c.content);
  const embeddingResult = await options.embedder.embedBatch(texts);

  // 4. Store embeddings
  const embeddingsToStore = embeddingResult.embeddings.map((e, i) => ({
    chunkId: chunkIds[i],
    embedding: e.embedding,
    model: embeddingResult.model,
  }));

  const embeddingIds = await storeEmbeddings(env, options.tenantId, embeddingsToStore);

  return {
    chunkIds,
    embeddingIds,
    totalChunks: chunkResult.chunks.length,
    totalTokens: chunkResult.totalTokens,
  };
}

/**
 * Backfill embeddings for chunks that don't have them
 */
export async function backfillEmbeddings(
  env: any,
  tenantId: string,
  embedder: {
    embedBatch: (texts: string[]) => Promise<{
      embeddings: Array<{ index: number; embedding: number[]; tokenCount: number }>;
      model: string;
    }>;
  },
  batchSize: number = 50
): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;

  while (true) {
    const chunks = await getChunksWithoutEmbeddings(env, tenantId, batchSize);

    if (chunks.length === 0) break;

    try {
      const texts = chunks.map((c) => c.content);
      const result = await embedder.embedBatch(texts);

      const embeddingsToStore = result.embeddings.map((e, i) => ({
        chunkId: chunks[i].id,
        embedding: e.embedding,
        model: result.model,
      }));

      await storeEmbeddings(env, tenantId, embeddingsToStore);
      processed += chunks.length;
    } catch (error) {
      console.error("Backfill batch failed:", error);
      failed += chunks.length;
    }
  }

  return { processed, failed };
}
