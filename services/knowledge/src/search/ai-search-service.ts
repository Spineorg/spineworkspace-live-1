/**
 * AI Search Service
 *
 * Builds searchable records from entities, generates embeddings,
 * and provides hybrid search (keyword + semantic).
 *
 * This is the "AI searchable data load with metadata" layer.
 */

import type {
  SearchableRecord,
  RecordMetadata,
  SearchQuery,
  SearchHit,
  SearchResult,
  SearchFilters,
} from "./searchable-record";

// ─── Embedding Client ──────────────────────────────────────────────────────────

const EMBEDDING_MODEL = "text-embedding-3-small";
const EMBEDDING_DIMENSIONS = 1536;

async function generateEmbedding(text: string, apiKey: string): Promise<number[]> {
  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: text,
      dimensions: EMBEDDING_DIMENSIONS,
    }),
  });

  if (!response.ok) {
    throw new Error(`Embedding failed: ${response.statusText}`);
  }

  const data: any = await response.json();
  return data.data[0].embedding;
}

// ─── Indexer ───────────────────────────────────────────────────────────────────

/**
 * Build a searchable record from a canonical entity + AI projection.
 * This is the bridge between business truth and searchable data.
 */
export function buildSearchableRecord(
  entity: any,
  aiProjection: any | null,
  tenantId: string
): Omit<SearchableRecord, "embedding" | "embedding_model" | "embedded_at"> {
  // Extract text content from entity fields
  const title = entity.title || entity.name || entity.id;
  const summary = entity.summary || entity.description || "";
  const body = extractBody(entity);

  // Build metadata from entity + AI projection
  const metadata: RecordMetadata = {
    status: entity.status,
    priority: entity.priority,
    owner: entity.owner_name || entity.owner_id,
    department: entity.department,
    domain: entity.domain,
    created_at: entity.created_at,
    updated_at: entity.updated_at,
    measured_at: entity.measured_at,
    parent_entity_type: entity.parent_type,
    parent_entity_id: entity.parent_id,
    related_entity_ids: entity.related_ids || [],
    source_tool: entity.source_system || entity.provenance?.source_tool_name,
    source_record_id: entity.source_record_id,
    connector_id: entity.connector_id,
    tags: entity.tags || [],
    category: entity.category,
    health_score: aiProjection?.health_score,
    risk_score: aiProjection?.risk_score,
    predicted_outcome: aiProjection?.predicted_outcome,
    next_best_action: aiProjection?.next_best_action,
  };

  return {
    id: `search:${tenantId}:${entity.entity_type || entity.type}:${entity.id}`,
    tenant_id: tenantId,
    entity_type: entity.entity_type || entity.type,
    entity_id: entity.id,
    title,
    summary,
    body,
    metadata,
    indexed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    source_system: entity.source_system || null,
  };
}

/**
 * Extract searchable body text from entity fields.
 * Combines all text-type fields into a single searchable string.
 */
function extractBody(entity: any): string {
  const textFields: string[] = [];

  for (const [key, value] of Object.entries(entity)) {
    if (typeof value === "string" && value.length > 10) {
      // Skip system fields
      if (["id", "tenant_id", "workspace_id", "created_at", "updated_at"].includes(key)) {
        continue;
      }
      textFields.push(`${key}: ${value}`);
    }
  }

  return textFields.join("\n");
}

// ─── Indexer Service ───────────────────────────────────────────────────────────

/**
 * Index a batch of entities into the searchable records table.
 * Generates embeddings for each record.
 */
export async function indexEntities(
  db: D1Database,
  entities: any[],
  aiProjections: Map<string, any>,
  tenantId: string,
  apiKey: string
): Promise<{ indexed: number; errors: number }> {
  let indexed = 0;
  let errors = 0;

  for (const entity of entities) {
    try {
      const aiProj = aiProjections.get(`${entity.entity_type || entity.type}:${entity.id}`);
      const record = buildSearchableRecord(entity, aiProj, tenantId);

      // Generate embedding from title + summary + body
      const textToEmbed = `${record.title}\n${record.summary}\n${record.body}`.slice(0, 8000);
      const embedding = await generateEmbedding(textToEmbed, apiKey);

      // Upsert searchable record
      const query = `
        INSERT INTO searchable_records (
          id, tenant_id, entity_type, entity_id,
          title, summary, body, metadata,
          embedding, embedding_model, embedded_at,
          indexed_at, updated_at, source_system
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          summary = excluded.summary,
          body = excluded.body,
          metadata = excluded.metadata,
          embedding = excluded.embedding,
          embedding_model = excluded.embedding_model,
          embedded_at = excluded.embedded_at,
          updated_at = excluded.updated_at,
          source_system = excluded.source_system
      `;

      await db
        .prepare(query)
        .bind(
          record.id,
          record.tenant_id,
          record.entity_type,
          record.entity_id,
          record.title,
          record.summary,
          record.body,
          JSON.stringify(record.metadata),
          JSON.stringify(embedding),
          EMBEDDING_MODEL,
          new Date().toISOString(),
          record.indexed_at,
          record.updated_at,
          record.source_system
        )
        .run();

      indexed++;
    } catch (err) {
      console.error(`Failed to index entity ${entity.id}:`, err);
      errors++;
    }
  }

  return { indexed, errors };
}

// ─── Search Service ────────────────────────────────────────────────────────────

/**
 * Execute a hybrid search (keyword + semantic) across searchable records.
 */
export async function search(
  db: D1Database,
  query: SearchQuery,
  apiKey: string
): Promise<SearchResult> {
  const startTime = Date.now();

  let hits: SearchHit[] = [];

  if (query.mode === "keyword" || query.mode === "hybrid") {
    const keywordHits = await keywordSearch(db, query);
    hits.push(...keywordHits);
  }

  if (query.mode === "semantic" || query.mode === "hybrid") {
    const semanticHits = await semanticSearch(db, query, apiKey);
    hits.push(...semanticHits);
  }

  // Deduplicate by entity_id, keeping highest score
  const seen = new Map<string, SearchHit>();
  for (const hit of hits) {
    const key = `${hit.record.entity_type}:${hit.record.entity_id}`;
    if (!seen.has(key) || seen.get(key)!.score < hit.score) {
      seen.set(key, hit);
    }
  }

  // Sort by score descending
  const deduped = Array.from(seen.values()).sort((a, b) => b.score - a.score);

  // Apply pagination
  const paginated = deduped.slice(query.offset, query.offset + query.limit);

  return {
    hits: paginated,
    total: deduped.length,
    query_time_ms: Date.now() - startTime,
    filters_applied: query.filters || {},
  };
}

/**
 * Keyword search using FTS5.
 */
async function keywordSearch(db: D1Database, query: SearchQuery): Promise<SearchHit[]> {
  const { entity_types, statuses, tags } = query.filters || {};

  let sql = `
    SELECT sr.*, rank
    FROM searchable_records sr
    JOIN searchable_records_fts fts ON sr.id = fts.rowid
    WHERE searchable_records_fts MATCH ?
      AND sr.tenant_id = ?
  `;
  const params: any[] = [query.query, query.tenant_id];

  if (entity_types?.length) {
    const placeholders = entity_types.map(() => "?").join(",");
    sql += ` AND sr.entity_type IN (${placeholders})`;
    params.push(...entity_types);
  }

  if (statuses?.length) {
    const placeholders = statuses.map(() => "?").join(",");
    sql += ` AND json_extract(sr.metadata, '$.status') IN (${placeholders})`;
    params.push(...statuses);
  }

  sql += ` ORDER BY rank LIMIT ?`;
  params.push(query.limit * 2); // Over-fetch for hybrid merge

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all();

  return (result.results || []).map((row: any) => ({
    record: rowToRecord(row),
    score: Math.min(1.0, 0.5 + (row.rank || 0) * -0.1),
    match_type: "keyword" as const,
    highlights: [],
  }));
}

/**
 * Semantic search using vector similarity.
 */
async function semanticSearch(
  db: D1Database,
  query: SearchQuery,
  apiKey: string
): Promise<SearchHit[]> {
  try {
    const queryEmbedding = await generateEmbedding(query.query, apiKey);
    const { entity_types } = query.filters || {};

    // Use cosine similarity via D1 vector search
    let sql = `
      SELECT sr.*, vec_distance_cosine(sr.embedding, ?) as distance
      FROM searchable_records sr
      WHERE sr.tenant_id = ?
        AND sr.embedding IS NOT NULL
    `;
    const params: any[] = [JSON.stringify(queryEmbedding), query.tenant_id];

    if (entity_types?.length) {
      const placeholders = entity_types.map(() => "?").join(",");
      sql += ` AND sr.entity_type IN (${placeholders})`;
      params.push(...entity_types);
    }

    sql += ` ORDER BY distance LIMIT ?`;
    params.push(query.limit * 2);

    const result = await db
      .prepare(sql)
      .bind(...params)
      .all();

    return (result.results || []).map((row: any) => ({
      record: rowToRecord(row),
      score: 1.0 - (row.distance || 0.5),
      match_type: "semantic" as const,
      highlights: [],
    }));
  } catch (err) {
    console.warn("Semantic search failed, falling back to keyword only:", err);
    return [];
  }
}

function rowToRecord(row: any): SearchableRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    title: row.title,
    summary: row.summary,
    body: row.body,
    metadata: typeof row.metadata === "string" ? JSON.parse(row.metadata) : row.metadata,
    embedding: typeof row.embedding === "string" ? JSON.parse(row.embedding) : row.embedding,
    embedding_model: row.embedding_model,
    embedded_at: row.embedded_at,
    indexed_at: row.indexed_at,
    updated_at: row.updated_at,
    source_system: row.source_system,
  };
}
