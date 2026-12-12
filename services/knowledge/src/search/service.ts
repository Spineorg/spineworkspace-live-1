/**
 * Knowledge Search Service
 *
 * Implements semantic, keyword, and hybrid search across document chunks
 * and AI sessions using local D1 SQLite and Cloudflare Vectorize/AI Search.
 */

import type { KnowledgeAuthority } from "../knowledge-authority";
import type { VersionedKnowledgeStore } from "../sync/contracts";
import { readVersionedKnowledge } from "./versioned-read";

// ============================================================================
// Types
// ============================================================================

export type SearchType = "vector" | "keyword" | "hybrid";

export interface SearchOptions {
  type?: SearchType;
  topK?: number;
  minScore?: number;
  entityType?: string;
  entityId?: string;
  sourceTypes?: string[];
  dateFrom?: Date;
  dateTo?: Date;
  includeMetadata?: boolean;
  approvedOnly?: boolean;
}

export interface SearchResult {
  chunkId: string;
  content: string;
  similarityScore: number;
  keywordScore: number;
  combinedScore: number;
  sourceType: string;
  sourceName?: string;
  entityType?: string;
  entityId?: string;
  fileId?: string;
  sessionId?: string;
  /** Retrieval results are context, never canonical facts. */
  role?: string;
  governanceState?: string;
  metadata?: {
    chunkIndex: number;
    chunkType: string;
    tokenCount?: number;
  };
}

export interface SessionSearchResult {
  sessionId: string;
  summary: string;
  similarityScore: number;
  embeddingType: string;
  sessionStart?: Date;
  toolNames?: string[];
  entityType?: string;
  entityId?: string;
  /** approved_memory only on the approvedOnly path; otherwise context. */
  role?: string;
  governanceState?: string;
}

export interface SearchResponse {
  results: SearchResult[];
  query: string;
  searchType: SearchType;
  totalResults: number;
  processingTimeMs: number;
}

/** Source records in D1 grant access. Search indexes supply candidate IDs only. */
export class SearchService {
  private readonly schemas = new Map<string, Set<string>>();
  constructor(private env: any, private embedder: any) {}

  /** Shared Platform/MCP projection; no default store or implicit authority. */
  readVersioned(tool: string, args: Record<string, unknown>, authority: KnowledgeAuthority, store: Pick<VersionedKnowledgeStore, 'listLatest'>) {
    return readVersionedKnowledge(tool, args, authority, store);
  }

  private authority(tenantId: string, authority?: KnowledgeAuthority): KnowledgeAuthority {
    if (!authority || authority.tenantId !== tenantId || !authority.userId || !authority.workspaceId) {
      throw new Error("Verified Knowledge authority is required");
    }
    if (!this.env.DB) throw new Error("D1 database binding not configured");
    return authority;
  }

  private limit(value: number | undefined, fallback = 10): number {
    return Number.isFinite(value) ? Math.max(1, Math.min(100, Math.floor(value!))) : fallback;
  }

  // Only these known tables are inspected; no request input becomes SQL syntax.
  private async columns(table: "document_chunks" | "files" | "ai_sessions" | "ai_conversations"): Promise<Set<string>> {
    const cached = this.schemas.get(table);
    if (cached) return cached;
    const rows = await this.env.DB.prepare(`PRAGMA table_info(${table})`).all();
    const columns = new Set<string>((rows.results || []).map((row: any) => row.name));
    this.schemas.set(table, columns);
    return columns;
  }

  private json(alias: string, key: string): string {
    return `CASE WHEN json_valid(${alias}.metadata) THEN json_extract(${alias}.metadata, '$.${key}') END`;
  }

  private async chunks(a: KnowledgeAuthority, options: SearchOptions, ids?: string[], words?: string[], limit = 100): Promise<any[]> {
    if (ids?.length === 0) return [];
    // D1 limits bind variables. Index candidates are rehydrated in bounded batches.
    if (ids && ids.length > 60) {
      const rows: any[] = [];
      for (let i = 0; i < ids.length; i += 60) rows.push(...await this.chunks(a, options, ids.slice(i, i + 60), words, limit));
      return rows;
    }
    const cols = await this.columns("document_chunks");
    const content = cols.has("content") ? (cols.has("chunk_content") ? "COALESCE(c.content,c.chunk_content)" : "c.content") : cols.has("chunk_content") ? "c.chunk_content" : undefined;
    if (!content) throw new Error("Knowledge chunk schema is unavailable");
    const meta = (key: string) => cols.has("metadata") ? this.json("c", key) : "NULL";
    const file = cols.has("file_id") ? "c.file_id" : "NULL";
    const session = cols.has("session_id") ? `COALESCE(c.session_id,${meta("session_id")})` : meta("session_id");
    const inferredSource = `COALESCE(${meta("source_type")},CASE WHEN ${file} IS NOT NULL THEN 'file' END)`;
    const source = cols.has("source_type") ? `COALESCE(c.source_type,${inferredSource})` : inferredSource;
    const grants: string[] = [];
    const params: unknown[] = [a.tenantId];
    const files = await this.columns("files");
    if (files.has("metadata")) {
      grants.push(`(${source}='file' AND EXISTS (SELECT 1 FROM files f WHERE f.id=${file} AND f.tenant_id=c.tenant_id
        AND ${this.json("f", "user_id") }=? AND ${this.json("f", "workspace_id") }=?
        ${files.has("status") ? "AND f.status IN ('ready','completed','processed','active')" : ""}))`);
      params.push(a.userId, a.workspaceId);
    }
    const sessions = await this.columns("ai_sessions");
    if (sessions.has("user_id") && sessions.has("metadata") && sessions.has("status")) {
      grants.push(`(${source}='session' AND EXISTS (SELECT 1 FROM ai_sessions s WHERE s.id=${session} AND s.tenant_id=c.tenant_id
        AND s.user_id=? AND ${this.json("s", "workspace_id") }=? AND s.status IN ('active','archived')
        AND (${this.json("s", "expires_at")} IS NULL OR julianday(${this.json("s", "expires_at")})>julianday('now'))))`);
      params.push(a.userId, a.workspaceId);
    }
    const conversations = await this.columns("ai_conversations");
    if (conversations.has("workspace_id") && conversations.has("user_id")) {
      grants.push(`(${source}='conversation' AND EXISTS (SELECT 1 FROM ai_conversations s
        WHERE s.id=COALESCE(${meta("conversation_id")},${session}) AND s.tenant_id=c.tenant_id
        AND s.user_id=? AND s.workspace_id=? AND s.status IN ('active','archived')
        AND (s.expires_at IS NULL OR julianday(s.expires_at)>julianday('now'))))`);
      params.push(a.userId, a.workspaceId);
    }
    if (!grants.length) return [];
    let where = `c.tenant_id=? AND (${grants.join(" OR ")})`;
    if (ids) { where += ` AND c.id IN (${ids.map(() => "?").join(",")})`; params.push(...ids); }
    if (words?.length) { where += ` AND (${words.map(() => `${content} LIKE ?`).join(" OR ")})`; params.push(...words.map(w => `%${w}%`)); }
    if (options.sourceTypes?.length) {
      const requested = new Set(options.sourceTypes.map(value => value.toLowerCase()));
      const supported = ["file", "session", "conversation"].filter(value => requested.has(value));
      if (!supported.length) return [];
      where += ` AND lower(${source}) IN (${supported.map(() => "?").join(",")})`;
      params.push(...supported);
    }
    const entityType = cols.has("entity_type") ? "c.entity_type" : meta("entity_type");
    const entityId = cols.has("entity_id") ? "c.entity_id" : meta("entity_id");
    if (options.entityType) { where += ` AND lower(${entityType})=?`; params.push(options.entityType.toLowerCase()); }
    if (options.entityId) { where += ` AND ${entityId}=?`; params.push(options.entityId); }
    params.push(limit);
    const rows = await this.env.DB.prepare(`SELECT c.*,${content} AS content,${source} AS source_type,
      ${session} AS session_id,${entityType} AS entity_type,${entityId} AS entity_id
      FROM document_chunks c WHERE ${where} ORDER BY c.created_at DESC,c.id LIMIT ?`).bind(...params).all();
    return rows.results || [];
  }

  private mapChunk(row: any, similarityScore: number, keywordScore: number, options: SearchOptions): SearchResult {
    return { chunkId: row.id, content: row.content, similarityScore, keywordScore,
      combinedScore: similarityScore || keywordScore, sourceType: row.source_type,
      sourceName: row.source_name || undefined, entityType: row.entity_type || undefined,
      entityId: row.entity_id || undefined, fileId: row.file_id || undefined, sessionId: row.session_id || undefined,
      role: "context_item", metadata: options.includeMetadata ? { chunkIndex: row.chunk_index,
        chunkType: row.chunk_type || "text", tokenCount: row.token_count || row.chunk_tokens || undefined } : undefined };
  }

  private candidates(matches: any[], tenantId: string): any[] {
    const seen = new Set<string>();
    return (Array.isArray(matches) ? matches : []).slice(0, 200).filter(match => {
      if (!match || typeof match.id !== "string" || match.id.length > 500 || seen.has(match.id)) return false;
      if (match.metadata?.tenant_id && match.metadata.tenant_id !== tenantId) return false;
      seen.add(match.id); return true;
    });
  }

  private async vector(a: KnowledgeAuthority, query: string, options: SearchOptions): Promise<SearchResult[]> {
    if (!this.env.VECTORIZE_INDEX) return [];
    const embedding = await this.embedder.embed(query);
    let matches: any[];
    try {
      const response = await this.env.VECTORIZE_INDEX.query(embedding.embedding, {
        topK: Math.min(100, this.limit(options.topK) * 2), returnMetadata: true, filter: { tenant_id: a.tenantId },
      });
      matches = this.candidates(response.matches || [], a.tenantId);
    } catch { return []; }
    const rows = await this.chunks(a, options, matches.map(m => m.id));
    const byId = new Map(rows.map(row => [row.id, row]));
    return matches.filter(m => byId.has(m.id) && Number.isFinite(m.score) && m.score >= (options.minScore ?? 0.5))
      .map(m => this.mapChunk(byId.get(m.id), m.score, 0, options)).slice(0, this.limit(options.topK));
  }

  private async keyword(a: KnowledgeAuthority, query: string, options: SearchOptions): Promise<SearchResult[]> {
    const words = [...new Set(query.split(/\s+/).map(w => w.replace(/[^a-zA-Z0-9]/g, "")).filter(w => w.length > 2))].slice(0, 20);
    const rows = await this.chunks(a, options, undefined, words, Math.min(200, this.limit(options.topK) * 2));
    return rows.map(row => this.mapChunk(row, 0, words.length
      ? words.filter(word => row.content.toLowerCase().includes(word.toLowerCase())).length / words.length : 1, options))
      .sort((a, b) => b.keywordScore - a.keywordScore).slice(0, this.limit(options.topK));
  }

  async search(tenantId: string, query: string, options: SearchOptions = {}, authority?: KnowledgeAuthority): Promise<SearchResponse> {
    const a = this.authority(tenantId, authority);
    const start = Date.now(); const searchType = options.type || "hybrid";
    let results: SearchResult[];
    if (searchType === "keyword") results = await this.keyword(a, query, options);
    else if (searchType === "vector") results = await this.vector(a, query, options);
    else {
      const [vector, keyword] = await Promise.all([this.vector(a, query, options), this.keyword(a, query, options)]);
      const combined = new Map(vector.map(row => [row.chunkId, { ...row, combinedScore: row.similarityScore * 0.7 }]));
      for (const row of keyword) {
        const previous = combined.get(row.chunkId);
        combined.set(row.chunkId, previous ? { ...previous, keywordScore: row.keywordScore,
          combinedScore: previous.combinedScore + row.keywordScore * 0.3 } : { ...row, combinedScore: row.keywordScore * 0.3 });
      }
      results = [...combined.values()].sort((a, b) => b.combinedScore - a.combinedScore).slice(0, this.limit(options.topK));
    }
    return { results, query, searchType, totalResults: results.length, processingTimeMs: Date.now() - start };
  }

  private async ownedSessions(a: KnowledgeAuthority, query: string | undefined, ids: string[] | undefined, limit: number): Promise<SessionSearchResult[]> {
    if (ids?.length === 0) return [];
    if (ids && ids.length > 60) {
      const rows: SessionSearchResult[] = [];
      for (let i = 0; i < ids.length; i += 60) rows.push(...await this.ownedSessions(a, query, ids.slice(i, i + 60), limit));
      return rows;
    }
    const results: SessionSearchResult[] = [];
    const conv = await this.columns("ai_conversations");
    if (conv.has("workspace_id")) {
      const params: unknown[] = [a.tenantId, a.userId, a.workspaceId];
      let where = "c.tenant_id=? AND c.user_id=? AND c.workspace_id=? AND c.status IN ('active','archived') AND (c.expires_at IS NULL OR julianday(c.expires_at)>julianday('now'))";
      if (ids) { where += ` AND c.id IN (${ids.map(() => "?").join(",")})`; params.push(...ids); }
      const text = "COALESCE(NULLIF(c.summary,''),(SELECT m.content FROM ai_messages m WHERE m.conversation_id=c.id AND m.tenant_id=c.tenant_id AND m.role='assistant' ORDER BY m.created_at DESC,m.id LIMIT 1))";
      if (query) { where += ` AND ${text} LIKE ?`; params.push(`%${query}%`); }
      params.push(limit);
      const rows = await this.env.DB.prepare(`SELECT c.id,c.created_at,c.context_type,c.context_id,${text} AS summary FROM ai_conversations c
        WHERE ${where} ORDER BY c.created_at DESC,c.id LIMIT ?`).bind(...params).all();
      for (const row of rows.results || []) if (row.summary) results.push({ sessionId: row.id, summary: row.summary,
        similarityScore: 0.7, embeddingType: "summary", sessionStart: new Date(row.created_at),
        entityType: row.context_type || undefined, entityId: row.context_id || undefined, role: "context_item" });
    }
    const sessions = await this.columns("ai_sessions");
    if (sessions.has("metadata") && sessions.has("user_id")) {
      const params: unknown[] = [a.tenantId, a.userId, a.workspaceId];
      let where = `s.tenant_id=? AND s.user_id=? AND ${this.json("s", "workspace_id") }=? AND s.status IN ('active','archived')
        AND (${this.json("s", "expires_at")} IS NULL OR julianday(${this.json("s", "expires_at")})>julianday('now'))`;
      if (ids) { where += ` AND s.id IN (${ids.map(() => "?").join(",")})`; params.push(...ids); }
      if (query) { where += ` AND ${this.json("s", "summary")} LIKE ?`; params.push(`%${query}%`); }
      params.push(limit);
      const rows = await this.env.DB.prepare(`SELECT s.id,s.created_at,${this.json("s", "summary")} AS summary FROM ai_sessions s
        WHERE ${where} ORDER BY s.created_at DESC,s.id LIMIT ?`).bind(...params).all();
      for (const row of rows.results || []) if (row.summary) results.push({ sessionId: row.id, summary: row.summary,
        similarityScore: 0.7, embeddingType: "summary", sessionStart: new Date(row.created_at), role: "context_item" });
    }
    return results;
  }

  async searchSessions(tenantId: string, query: string, options: SearchOptions = {}, authority?: KnowledgeAuthority): Promise<SessionSearchResult[]> {
    const a = this.authority(tenantId, authority); const topK = this.limit(options.topK);
    if (options.approvedOnly) {
      const params: unknown[] = [a.tenantId];
      const key = ["account", "organization", "company", "customer"].includes((options.entityType || "").toLowerCase()) ? "account_id" :
        ["user", "owner", "member"].includes((options.entityType || "").toLowerCase()) ? "user_id" : undefined;
      // An unsupported entity filter must not broaden a contextual request to
      // all approved organizational memory.
      if (options.entityId && !key) return [];
      let where = "tenant_id=? AND governance_state='approved' AND access_scope='org'";
      if (query.trim()) { where += " AND (content LIKE ? OR topic LIKE ?)"; params.push(`%${query}%`, `%${query}%`); }
      if (options.entityId) {
        if (key) { where += ` AND CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.${key}') END=?`; params.push(options.entityId); }
      }
      params.push(topK);
      const rows = await this.env.DB.prepare(`SELECT * FROM org_memory WHERE ${where} ORDER BY created_at DESC,id LIMIT ?`).bind(...params).all();
      const result: SessionSearchResult[] = [];
      for (const row of rows.results || []) {
        if (row.approved_content_hash) {
          const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(row.content));
          if ([...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("") !== row.approved_content_hash) continue;
        }
        result.push({ sessionId: row.source_session_id || row.id, summary: row.content, similarityScore: 0.95,
          embeddingType: "approved_memory", sessionStart: new Date(row.created_at), toolNames: row.topic ? [row.topic] : [],
          entityType: key && options.entityId ? (key === "account_id" ? "account" : "user") : undefined,
          entityId: key ? options.entityId : undefined, governanceState: "approved", role: "approved_memory" });
      }
      return result;
    }
    if (this.env.AI_SEARCH) {
      let candidates: any[] = [];
      try {
        const response = await this.env.AI_SEARCH.get("spineworkspace-knowledge").search(query, {
          limit: topK, filter: { tenant_id: a.tenantId, user_id: a.userId, workspace_id: a.workspaceId },
        });
        candidates = this.candidates((Array.isArray(response.results) ? response.results : []).slice(0, 200).filter(Boolean).map((row: any) => ({ ...row,
          id: row.metadata?.session_id || (typeof row.id === "string" ? row.id.replace(/^session-/, "") : null) })), a.tenantId);
      } catch { /* Continue with scoped D1 keyword search. */ }
      const rows = await this.ownedSessions(a, undefined, candidates.map(row => row.id), topK);
      const byId = new Map(rows.filter(row => (!options.entityType || row.entityType === options.entityType) &&
        (!options.entityId || row.entityId === options.entityId)).map(row => [row.sessionId, row]));
      const rehydrated = candidates.filter(row => byId.has(row.id) && Number.isFinite(row.score) && row.score >= (options.minScore ?? 0.5))
        .map(row => ({ ...byId.get(row.id)!, similarityScore: row.score }));
      if (rehydrated.length) return rehydrated.slice(0, topK);
    }
    return (await this.ownedSessions(a, query.trim() || undefined, undefined, topK))
      .filter(row => (!options.entityType || row.entityType === options.entityType) && (!options.entityId || row.entityId === options.entityId))
      .sort((a, b) => (b.sessionStart?.getTime() || 0) - (a.sessionStart?.getTime() || 0)).slice(0, topK);
  }

  async findSimilar(tenantId: string, chunkId: string, topK = 5, authority?: KnowledgeAuthority): Promise<SearchResult[]> {
    const a = this.authority(tenantId, authority);
    const source = await this.chunks(a, {}, [chunkId]);
    if (!source.length || !this.env.VECTORIZE_INDEX) return [];
    const vectors = await this.env.VECTORIZE_INDEX.getByIds([chunkId]);
    if (!vectors?.length) return [];
    const response = await this.env.VECTORIZE_INDEX.query(vectors[0].values, {
      topK: Math.min(100, this.limit(topK, 5) + 1), returnMetadata: true, filter: { tenant_id: a.tenantId },
    });
    const matches = this.candidates(response.matches || [], a.tenantId).filter(row => row.id !== chunkId);
    const rows = await this.chunks(a, {}, matches.map(row => row.id));
    const byId = new Map(rows.map(row => [row.id, row]));
    return matches.filter(row => byId.has(row.id)).map(row => this.mapChunk(byId.get(row.id), row.score || 0, 0, { includeMetadata: true }))
      .slice(0, this.limit(topK, 5));
  }

  async logSearch(
    tenantId: string,
    query: string,
    _queryEmbedding: number[],
    searchType: SearchType,
    results: SearchResult[],
    _durationMs: number,
    userId?: string,
    _correlationId?: string
  ): Promise<void> {
    if (!this.env.DB) return;
    try {
      await this.env.DB.prepare(
        `INSERT INTO search_history (
          id, tenant_id, user_id, query_text, search_type, result_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          tenantId,
          userId || null,
          query,
          searchType,
          results.length,
          new Date().toISOString()
        )
        .run();
    } catch (err: any) {
      console.error("Failed to log search history in D1:", err.message);
    }
  }

}

export function createSearchService(env: any, embedder: any): SearchService { return new SearchService(env, embedder); }
