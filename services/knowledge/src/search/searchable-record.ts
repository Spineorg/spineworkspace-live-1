/**
 * Searchable Entity Record — the unit of AI-searchable data.
 *
 * Every entity that enters the Spine gets a SearchableRecord written
 * alongside it. This is what AI Search queries against.
 *
 * Storage: D1 `searchable_records` table.
 * Indexing: Vector embeddings via embedding service.
 * Querying: Hybrid search (keyword + semantic) via AI Search endpoint.
 */

// ─── Record Shape ──────────────────────────────────────────────────────────────

export interface SearchableRecord {
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;

  // Text content for search
  title: string;
  summary: string;
  body: string;

  // Metadata for filtering + context
  metadata: RecordMetadata;

  // Vector embedding (1536-dim, text-embedding-3-small)
  embedding: number[] | null;
  embedding_model: string | null;
  embedded_at: string | null;

  // Audit
  indexed_at: string;
  updated_at: string;
  source_system: string | null;
}

export interface RecordMetadata {
  // Business context
  status?: string;
  priority?: string;
  owner?: string;
  department?: string;
  domain?: string;

  // Lifecycle
  created_at?: string;
  updated_at?: string;
  measured_at?: string;

  // Relationships
  parent_entity_type?: string;
  parent_entity_id?: string;
  related_entity_ids?: string[];

  // Source provenance
  source_tool?: string;
  source_record_id?: string;
  connector_id?: string;

  // Tags / categories
  tags?: string[];
  category?: string;

  // AI context (from ai_entity_projection)
  health_score?: number;
  risk_score?: number;
  predicted_outcome?: string;
  next_best_action?: string;
}

// ─── Search Query ──────────────────────────────────────────────────────────────

export interface SearchQuery {
  tenant_id: string;
  query: string;
  filters?: SearchFilters;
  mode: "keyword" | "semantic" | "hybrid";
  limit: number;
  offset: number;
}

export interface SearchFilters {
  entity_types?: string[];
  statuses?: string[];
  priorities?: string[];
  departments?: string[];
  domains?: string[];
  tags?: string[];
  date_from?: string;
  date_to?: string;
  has_ai_projection?: boolean;
}

export interface SearchHit {
  record: SearchableRecord;
  score: number;
  match_type: "keyword" | "semantic" | "hybrid";
  highlights: string[];
}

export interface SearchResult {
  hits: SearchHit[];
  total: number;
  query_time_ms: number;
  filters_applied: SearchFilters;
}
