/**
 * Session Logs Store
 * D1-backed session log storage with R2 for raw content
 */

import type { D1Database } from "@cloudflare/workers-types";
import type { R2Bucket } from "@cloudflare/workers-types";
import type { KVNamespace } from "@cloudflare/workers-types";
import { v4 as uuidv4 } from "uuid";
import type {
  SessionMetadata,
  SessionMessage,
  D1SessionRecord,
  D1SessionMessageRecord,
  IngestSessionRequest,
  IngestSessionResult,
  SessionIndex,
  SessionTimelineEntry,
} from "../types";

// =============================================================================
// Session Store Class
// =============================================================================

export class SessionStore {
  private db: D1Database;
  private r2: R2Bucket;
  private kv: KVNamespace;

  constructor(db: D1Database, r2: R2Bucket, kv: KVNamespace) {
    this.db = db;
    this.r2 = r2;
    this.kv = kv;
  }

  // ==========================================================================
  // Session Registry CRUD
  // ==========================================================================

  /**
   * Store a session in the registry
   */
  async storeSession(metadata: SessionMetadata): Promise<SessionMetadata> {
    const now = new Date().toISOString();

    const record: D1SessionRecord = {
      id: metadata.id,
      source: metadata.source,
      date: metadata.date,
      datetime: metadata.datetime,
      timestamp: metadata.timestamp,
      title: metadata.title,
      message_count: metadata.message_count,
      participants_json: JSON.stringify(metadata.participants),
      duration_seconds: metadata.duration_seconds,
      path: metadata.path,
      original_path: metadata.original_path,
      tags_json: JSON.stringify(metadata.tags),
      summary: metadata.summary || null,
      metadata_json: metadata.metadata ? JSON.stringify(metadata.metadata) : null,
      created_at: metadata.created_at || now,
      updated_at: metadata.updated_at || now,
    };

    await this.db
      .prepare(
        `
        INSERT OR REPLACE INTO session_registry (
          id, source, date, datetime, timestamp, title, message_count,
          participants_json, duration_seconds, path, original_path,
          tags_json, summary, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .bind(
        record.id,
        record.source,
        record.date,
        record.datetime,
        record.timestamp,
        record.title,
        record.message_count,
        record.participants_json,
        record.duration_seconds,
        record.path,
        record.original_path,
        record.tags_json,
        record.summary,
        record.metadata_json,
        record.created_at,
        record.updated_at
      )
      .run();

    // Update timeline
    await this.updateTimelineEntry(metadata);

    // Invalidate KV cache
    await this.kv.delete(`session:${metadata.id}`);

    return metadata;
  }

  /**
   * Get a session by ID
   */
  async getSession(id: string): Promise<SessionMetadata | null> {
    // Try KV cache first
    try {
      const cached = await this.kv.get(`session:${id}`, { type: "json" });
      if (cached) {
        return cached as SessionMetadata;
      }
    } catch {
      // KV not available or cache miss
    }

    const result = await this.db
      .prepare(
        `
        SELECT * FROM session_registry WHERE id = ?
      `
      )
      .bind(id)
      .first();

    if (!result) {
      return null;
    }

    const session: SessionMetadata = {
      id: result.id as string,
      source: result.source as SessionMetadata["source"],
      date: result.date as string,
      datetime: result.datetime as string,
      timestamp: result.timestamp as number,
      title: result.title as string,
      message_count: result.message_count as number,
      participants: JSON.parse(result.participants_json as string),
      duration_seconds: result.duration_seconds as number | null,
      path: result.path as string,
      original_path: result.original_path as string,
      tags: JSON.parse(result.tags_json as string),
      summary: (result.summary as string) || "",
      metadata: result.metadata_json ? JSON.parse(result.metadata_json as string) : {},
      created_at: result.created_at as string,
      updated_at: result.updated_at as string,
    };

    // Cache in KV
    try {
      await this.kv.put(`session:${id}`, JSON.stringify(session), { expirationTtl: 3600 });
    } catch {
      // Ignore KV errors
    }

    return session;
  }

  /**
   * List sessions with optional filters
   */
  async listSessions(
    options: {
      source?: string;
      date_from?: string;
      date_to?: string;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<{ sessions: SessionMetadata[]; total: number }> {
    const { source, date_from, date_to, limit = 100, offset = 0 } = options;

    let query = `
      SELECT * FROM session_registry
    `;
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (source) {
      conditions.push(`source = ?`);
      params.push(source);
    }

    if (date_from) {
      conditions.push(`date >= ?`);
      params.push(date_from);
    }

    if (date_to) {
      conditions.push(`date <= ?`);
      params.push(date_to);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    query += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const countQuery =
      conditions.length > 0
        ? `SELECT COUNT(*) as count FROM session_registry WHERE ${conditions.join(" AND ")}`
        : `SELECT COUNT(*) as count FROM session_registry`;

    const [results, countResult] = await Promise.all([
      this.db
        .prepare(query)
        .bind(...params)
        .all(),
      this.db
        .prepare(countQuery)
        .bind(...params.slice(0, -2))
        .first(),
    ]);

    const sessions: SessionMetadata[] = results.results.map((row: Record<string, unknown>) => ({
      id: row.id as string,
      source: row.source as SessionMetadata["source"],
      date: row.date as string,
      datetime: row.datetime as string,
      timestamp: row.timestamp as number,
      title: row.title as string,
      message_count: row.message_count as number,
      participants: JSON.parse(row.participants_json as string),
      duration_seconds: row.duration_seconds as number | null,
      path: row.path as string,
      original_path: row.original_path as string,
      tags: JSON.parse(row.tags_json as string),
      summary: row.summary as string | "",
      metadata: row.metadata_json ? JSON.parse(row.metadata_json as string) : {},
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
    }));

    const total = (countResult?.count as number) || 0;

    return { sessions, total };
  }

  // ==========================================================================
  // Session Messages
  // ==========================================================================

  /**
   * Store messages for a session
   */
  async storeMessages(sessionId: string, messages: SessionMessage[]): Promise<number> {
    const now = new Date().toISOString();
    let count = 0;

    for (const msg of messages) {
      const record: D1SessionMessageRecord = {
        id: uuidv4(),
        session_id: sessionId,
        role: msg.role,
        content: msg.content,
        reasoning_content: msg.reasoning_content ?? null,
        tool_calls_json: msg.tool_calls ? JSON.stringify(msg.tool_calls) : null,
        message_id: msg.message_id ?? null,
        timestamp: msg.timestamp,
        sequence: msg.sequence,
        created_at: now,
      };

      await this.db
        .prepare(
          `
          INSERT INTO session_messages (
            id, session_id, role, content, reasoning_content,
            tool_calls_json, message_id, timestamp, sequence, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          record.id,
          record.session_id,
          record.role,
          record.content,
          record.reasoning_content,
          record.tool_calls_json,
          record.message_id,
          record.timestamp,
          record.sequence,
          record.created_at
        )
        .run();

      count++;
    }

    return count;
  }

  /**
   * Get messages for a session
   */
  async getMessages(sessionId: string, limit?: number): Promise<SessionMessage[]> {
    let query = `
      SELECT * FROM session_messages WHERE session_id = ?
      ORDER BY sequence ASC
    `;
    const params: (string | number)[] = [sessionId];

    if (limit) {
      query += ` LIMIT ?`;
      params.push(limit);
    }

    const results = await this.db
      .prepare(query)
      .bind(...params)
      .all();

    return results.results.map((row: Record<string, unknown>) => ({
      id: row.id as string,
      session_id: row.session_id as string,
      role: row.role as SessionMessage["role"],
      content: row.content as string,
      reasoning_content: row.reasoning_content as string | undefined,
      tool_calls: row.tool_calls_json ? JSON.parse(row.tool_calls_json as string) : undefined,
      message_id: row.message_id as string | undefined,
      timestamp: row.timestamp as string,
      sequence: row.sequence as number,
    }));
  }

  // ==========================================================================
  // R2 Raw Content Storage
  // ==========================================================================

  /**
   * Store raw session content in R2
   */
  async storeRawContent(
    sessionId: string,
    content: string,
    contentType: string = "application/json"
  ): Promise<string> {
    const key = `sessions/${sessionId}.jsonl`;
    await this.r2.put(key, content, { httpMetadata: { contentType } });
    return key;
  }

  /**
   * Get raw session content from R2
   */
  async getRawContent(sessionId: string): Promise<string | null> {
    const key = `sessions/${sessionId}.jsonl`;
    try {
      const obj = await this.r2.get(key);
      return obj ? await obj.text() : null;
    } catch {
      return null;
    }
  }

  // ==========================================================================
  // Timeline Management
  // ==========================================================================

  private async updateTimelineEntry(metadata: SessionMetadata): Promise<void> {
    await this.db
      .prepare(
        `
        INSERT OR REPLACE INTO session_timeline (
          date, datetime, session_id, source, title, path, message_count, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .bind(
        metadata.date,
        metadata.datetime,
        metadata.id,
        metadata.source,
        metadata.title,
        metadata.path,
        metadata.message_count,
        metadata.timestamp
      )
      .run();
  }

  /**
   * Get timeline entries
   */
  async getTimeline(
    options: { limit?: number; offset?: number } = {}
  ): Promise<SessionTimelineEntry[]> {
    const { limit = 100, offset = 0 } = options;

    const results = await this.db
      .prepare(
        `
        SELECT * FROM session_timeline
        ORDER BY timestamp DESC
        LIMIT ? OFFSET ?
      `
      )
      .bind(limit, offset)
      .all();

    return results.results.map((row: Record<string, unknown>) => ({
      date: row.date as string,
      datetime: row.datetime as string,
      session_id: row.session_id as string,
      source: row.source as SessionTimelineEntry["source"],
      title: row.title as string,
      path: row.path as string,
      message_count: row.message_count as number,
    }));
  }

  // ==========================================================================
  // Index Management
  // ==========================================================================

  /**
   * Update the global index
   */
  async updateIndex(index: SessionIndex): Promise<void> {
    const existing = await this.db
      .prepare(`SELECT * FROM session_index WHERE key = 'global'`)
      .first();

    if (existing) {
      await this.db
        .prepare(
          `
          UPDATE session_index 
          SET value_json = ?, generated_at = ? 
          WHERE key = 'global'
        `
        )
        .bind(JSON.stringify(index), new Date().toISOString())
        .run();
    } else {
      await this.db
        .prepare(
          `
          INSERT INTO session_index (key, value_json, generated_at)
          VALUES ('global', ?, ?)
        `
        )
        .bind(JSON.stringify(index), new Date().toISOString())
        .run();
    }

    // Also cache in KV
    try {
      await this.kv.put("index:global", JSON.stringify(index), { expirationTtl: 86400 });
    } catch {
      // Ignore KV errors
    }
  }

  /**
   * Get the global index
   */
  async getIndex(): Promise<SessionIndex | null> {
    // Try KV cache first
    try {
      const cached = await this.kv.get("index:global", { type: "json" });
      if (cached) {
        return cached as SessionIndex;
      }
    } catch {
      // KV not available
    }

    const result = await this.db
      .prepare(`SELECT * FROM session_index WHERE key = 'global'`)
      .first();

    if (!result) {
      return null;
    }

    return JSON.parse(result.value_json as string) as SessionIndex;
  }

  // ==========================================================================
  // Ingestion
  // ==========================================================================

  /**
   * Ingest a complete session with messages
   */
  async ingestSession(request: IngestSessionRequest): Promise<IngestSessionResult> {
    const sessionId = request.session_id;
    const now = new Date().toISOString();

    // Build session metadata
    const metadata: SessionMetadata = {
      id: sessionId,
      source: request.source,
      date: new Date(request.metadata.datetime || now).toISOString().split("T")[0],
      datetime: request.metadata.datetime || now,
      timestamp: request.metadata.timestamp || Date.now(),
      title: request.metadata.title || sessionId,
      message_count: request.messages.length,
      participants: request.metadata.participants || ["user", "agent"],
      duration_seconds: request.metadata.duration_seconds ?? null,
      path: `sessions/${request.source}/${sessionId}`,
      original_path: request.metadata.original_path || "",
      tags: request.metadata.tags || [],
      summary: request.metadata.summary || "",
      metadata: request.metadata.metadata || {},
      created_at: now,
      updated_at: now,
    };

    // Store session
    await this.storeSession(metadata);

    // Store messages
    const messagesStored = await this.storeMessages(sessionId, request.messages);

    // Store raw content if provided
    if (request.raw_content) {
      await this.storeRawContent(sessionId, request.raw_content);
    }

    return {
      success: true,
      session_id: sessionId,
      messages_stored: messagesStored,
    };
  }

  // ==========================================================================
  // Statistics
  // ==========================================================================

  /**
   * Get session statistics
   */
  async getStats(): Promise<{
    total_sessions: number;
    total_messages: number;
    by_source: Record<string, number>;
    by_date: Record<string, number>;
    earliest: string | null;
    latest: string | null;
  }> {
    const [
      countResult,
      messageCountResult,
      bySourceResults,
      byDateResults,
      earliestResult,
      latestResult,
    ] = await Promise.all([
      this.db.prepare(`SELECT COUNT(*) as count FROM session_registry`).first(),
      this.db.prepare(`SELECT COUNT(*) as count FROM session_messages`).first(),
      this.db
        .prepare(`SELECT source, COUNT(*) as count FROM session_registry GROUP BY source`)
        .all(),
      this.db.prepare(`SELECT date, COUNT(*) as count FROM session_registry GROUP BY date`).all(),
      this.db
        .prepare(`SELECT datetime FROM session_registry ORDER BY timestamp ASC LIMIT 1`)
        .first(),
      this.db
        .prepare(`SELECT datetime FROM session_registry ORDER BY timestamp DESC LIMIT 1`)
        .first(),
    ]);

    const bySource: Record<string, number> = {};
    for (const row of bySourceResults.results) {
      bySource[row.source as string] = row.count as number;
    }

    const byDate: Record<string, number> = {};
    for (const row of byDateResults.results) {
      byDate[row.date as string] = row.count as number;
    }

    return {
      total_sessions: (countResult?.count as number) || 0,
      total_messages: (messageCountResult?.count as number) || 0,
      by_source: bySource,
      by_date: byDate,
      earliest: (earliestResult?.datetime as string | null) ?? null,
      latest: (latestResult?.datetime as string | null) ?? null,
    };
  }
}

// =============================================================================
// Factory
// =============================================================================

export function createSessionStore(db: D1Database, r2: R2Bucket, kv: KVNamespace): SessionStore {
  return new SessionStore(db, r2, kv);
}
