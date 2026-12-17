/**
 * Agent Memory System
 *
 * Persistent memory layers for the orchestrator:
 * - Long-term memory (D1 database) - permanent semantic knowledge
 * - Short-term memory (KV) - active context cache (30-60min TTL)
 * - Session memory - current execution context
 * - Episodic memory - action history and outcomes
 *
 * Long-term memory is dual-written to Supermemory (tenant-scoped containerTag)
 * so retrieval gets semantic recall instead of the D1 LIKE fallback. D1 remains
 * the system of record; Supermemory failures never block memory operations.
 */
import Supermemory from "supermemory";

const SM_TAG_MAX = 100;

/** Tenant-scoped orchestrator memory scope (agent_id rides in metadata). */
function buildOrchestratorTag(tenantId: string): string {
  const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
  const tag = `sw:tenant_${sanitize(tenantId)}:orchestrator`;
  return tag.length <= SM_TAG_MAX ? tag : tag.slice(0, SM_TAG_MAX);
}

function createSupermemoryClient(env: any): Supermemory | null {
  const apiKey = env?.SUPERMEMORY_API_KEY;
  return apiKey ? new Supermemory({ apiKey }) : null;
}

export interface MemoryEntry {
  id: string;
  tenant_id: string;
  agent_id: string;
  type: "semantic" | "episodic" | "procedural" | "context";
  content: string;
  metadata: Record<string, any>;
  embedding?: number[];
  created_at: string;
  accessed_at: string;
  relevance_score?: number;
}

export interface SessionMemory {
  session_id: string;
  tenant_id: string;
  user_id?: string;
  agent_id: string;
  start_time: string;
  last_activity: string;
  context_data: Record<string, any>;
  messages: Array<{
    role: "user" | "assistant" | "system";
    content: string;
    timestamp: string;
  }>;
  decisions: Array<{
    decision: string;
    reasoning: string;
    timestamp: string;
    outcome?: string;
  }>;
}

export interface MemoryStore {
  // Long-term memory operations
  storeLongTermMemory(entry: MemoryEntry, env: any): Promise<void>;
  retrieveLongTermMemory(
    query: string,
    tenant_id: string,
    limit: number,
    env: any
  ): Promise<MemoryEntry[]>;
  updateMemoryRelevance(entry_id: string, score: number, env: any): Promise<void>;

  // Session memory operations
  createSession(session: SessionMemory, env: any): Promise<string>;
  getSession(session_id: string, env: any): Promise<SessionMemory | null>;
  updateSession(session_id: string, updates: Partial<SessionMemory>, env: any): Promise<void>;
  addMessageToSession(
    session_id: string,
    message: SessionMemory["messages"][0],
    env: any
  ): Promise<void>;
  recordDecision(
    session_id: string,
    decision: SessionMemory["decisions"][0],
    env: any
  ): Promise<void>;

  // Memory search and recall
  searchMemory(
    query: string,
    tenant_id: string,
    filters?: Record<string, any>,
    env?: any
  ): Promise<MemoryEntry[]>;
  forgetMemory(entry_id: string, env: any): Promise<void>;

  // Memory stats
  getMemoryStats(
    tenant_id: string,
    env: any
  ): Promise<{
    total_entries: number;
    by_type: Record<string, number>;
    oldest_entry: string;
    newest_entry: string;
  }>;
}

/**
 * Initialize memory tables in D1
 */
export async function initializeMemorySchema(env: any): Promise<void> {
  const db = env.D1;

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS agent_long_term_memory (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      type TEXT CHECK(type IN ('semantic', 'episodic', 'procedural', 'context')),
      content TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      embedding BLOB,
      created_at TEXT NOT NULL,
      accessed_at TEXT NOT NULL,
      relevance_score REAL DEFAULT 0.5,
      INDEX idx_tenant_agent (tenant_id, agent_id),
      INDEX idx_type_tenant (type, tenant_id),
      INDEX idx_accessed (accessed_at)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS agent_sessions (
      session_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      user_id TEXT,
      agent_id TEXT NOT NULL,
      start_time TEXT NOT NULL,
      last_activity TEXT NOT NULL,
      context_data TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_tenant_session (tenant_id, session_id),
      INDEX idx_user_sessions (user_id)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS session_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES agent_sessions(session_id),
      INDEX idx_session_messages (session_id)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS session_decisions (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      reasoning TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      outcome TEXT,
      FOREIGN KEY (session_id) REFERENCES agent_sessions(session_id),
      INDEX idx_session_decisions (session_id)
    )
  `
    )
    .run();
}

/**
 * Create memory store implementation
 */
export function createMemoryStore(): MemoryStore {
  return {
    async storeLongTermMemory(entry: MemoryEntry, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT OR REPLACE INTO agent_long_term_memory
        (id, tenant_id, agent_id, type, content, metadata, embedding, created_at, accessed_at, relevance_score)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          entry.id,
          entry.tenant_id,
          entry.agent_id,
          entry.type,
          entry.content,
          JSON.stringify(entry.metadata),
          entry.embedding ? JSON.stringify(entry.embedding) : null,
          entry.created_at,
          entry.accessed_at,
          entry.relevance_score ?? 0.5
        )
        .run();

      // Dual-write to Supermemory (POST /v3/documents, taskType memory) —
      // best-effort; D1 remains the system of record.
      const sm = createSupermemoryClient(env);
      if (sm) {
        try {
          await sm.add({
            content: entry.content,
            containerTag: buildOrchestratorTag(entry.tenant_id),
            taskType: "memory",
            customId: `orch-mem-${entry.id}`.slice(0, 255),
            metadata: {
              tenant_id: entry.tenant_id,
              agent_id: entry.agent_id,
              memory_type: entry.type,
              ...entry.metadata,
            },
          });
        } catch (err: unknown) {
          console.warn(
            "[Supermemory] long-term memory dual-write failed:",
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    },

    async retrieveLongTermMemory(
      query: string,
      tenant_id: string,
      limit: number,
      env: any
    ): Promise<MemoryEntry[]> {
      // Semantic recall via Supermemory (POST /v4/search) — best-effort; falls
      // back to the D1 LIKE scan when unconfigured or failing.
      const semantic: MemoryEntry[] = [];
      const sm = createSupermemoryClient(env);
      if (sm) {
        try {
          const response = await sm.search({
            q: query,
            containerTag: buildOrchestratorTag(tenant_id),
            limit,
            searchMode: "memories",
            rerank: true,
          });
          for (const result of response.results ?? []) {
            const content = result.memory || result.chunk;
            if (!content) continue;
            const metadata = (result.metadata ?? {}) as Record<string, any>;
            semantic.push({
              id: result.id || `sm-${semantic.length}`,
              tenant_id,
              agent_id: metadata.agent_id || "unknown",
              type: (metadata.memory_type as MemoryEntry["type"]) || "semantic",
              content: content.trim(),
              metadata,
              created_at: result.updatedAt || new Date().toISOString(),
              accessed_at: new Date().toISOString(),
              relevance_score: result.similarity ?? 0.8,
            });
          }
        } catch (err: unknown) {
          console.warn(
            "[Supermemory] semantic recall failed, using D1 fallback:",
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      const results = await env.D1.prepare(
        `
        SELECT * FROM agent_long_term_memory
        WHERE tenant_id = ? AND (content LIKE ? OR metadata LIKE ?)
        ORDER BY relevance_score DESC, accessed_at DESC
        LIMIT ?
      `
      )
        .bind(tenant_id, `%${query}%`, `%${query}%`, limit)
        .all();

      const local = (results.results || []).map((row: any) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        type: row.type,
        content: row.content,
        metadata: JSON.parse(row.metadata),
        embedding: row.embedding ? JSON.parse(row.embedding) : undefined,
        created_at: row.created_at,
        accessed_at: row.accessed_at,
        relevance_score: row.relevance_score,
      }));

      // Semantic hits first; dedupe against D1 rows by content.
      const seen = new Set(semantic.map((entry) => entry.content));
      return [...semantic, ...local.filter((entry: MemoryEntry) => !seen.has(entry.content))].slice(
        0,
        limit
      );
    },

    async updateMemoryRelevance(entry_id: string, score: number, env: any): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE agent_long_term_memory
        SET relevance_score = ?, accessed_at = ?
        WHERE id = ?
      `
      )
        .bind(score, new Date().toISOString(), entry_id)
        .run();
    },

    async createSession(session: SessionMemory, env: any): Promise<string> {
      await env.D1.prepare(
        `
        INSERT INTO agent_sessions
        (session_id, tenant_id, user_id, agent_id, start_time, last_activity, context_data)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          session.session_id,
          session.tenant_id,
          session.user_id || null,
          session.agent_id,
          session.start_time,
          session.last_activity,
          JSON.stringify(session.context_data)
        )
        .run();

      return session.session_id;
    },

    async getSession(session_id: string, env: any): Promise<SessionMemory | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM agent_sessions WHERE session_id = ?
      `
      )
        .bind(session_id)
        .first();

      if (!result) return null;

      const messages = await env.D1.prepare(
        `
        SELECT role, content, timestamp FROM session_messages
        WHERE session_id = ?
        ORDER BY timestamp ASC
      `
      )
        .bind(session_id)
        .all();

      const decisions = await env.D1.prepare(
        `
        SELECT decision, reasoning, timestamp, outcome FROM session_decisions
        WHERE session_id = ?
        ORDER BY timestamp DESC
      `
      )
        .bind(session_id)
        .all();

      return {
        session_id: result.session_id,
        tenant_id: result.tenant_id,
        user_id: result.user_id,
        agent_id: result.agent_id,
        start_time: result.start_time,
        last_activity: result.last_activity,
        context_data: JSON.parse(result.context_data),
        messages: messages.results || [],
        decisions: decisions.results || [],
      };
    },

    async updateSession(
      session_id: string,
      updates: Partial<SessionMemory>,
      env: any
    ): Promise<void> {
      const fields: string[] = [];
      const values: any[] = [];

      if (updates.context_data) {
        fields.push("context_data = ?");
        values.push(JSON.stringify(updates.context_data));
      }
      if (updates.last_activity) {
        fields.push("last_activity = ?");
        values.push(updates.last_activity);
      }

      if (fields.length === 0) return;

      values.push(session_id);
      await env.D1.prepare(
        `
        UPDATE agent_sessions SET ${fields.join(", ")} WHERE session_id = ?
      `
      )
        .bind(...values)
        .run();
    },

    async addMessageToSession(
      session_id: string,
      message: SessionMemory["messages"][0],
      env: any
    ): Promise<void> {
      const id = crypto.randomUUID();
      await env.D1.prepare(
        `
        INSERT INTO session_messages (id, session_id, role, content, timestamp)
        VALUES (?, ?, ?, ?, ?)
      `
      )
        .bind(id, session_id, message.role, message.content, message.timestamp)
        .run();

      // Update session last_activity
      await env.D1.prepare(
        `
        UPDATE agent_sessions SET last_activity = ? WHERE session_id = ?
      `
      )
        .bind(message.timestamp, session_id)
        .run();
    },

    async recordDecision(
      session_id: string,
      decision: SessionMemory["decisions"][0],
      env: any
    ): Promise<void> {
      const id = crypto.randomUUID();
      await env.D1.prepare(
        `
        INSERT INTO session_decisions (id, session_id, decision, reasoning, timestamp, outcome)
        VALUES (?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          id,
          session_id,
          decision.decision,
          decision.reasoning,
          decision.timestamp,
          decision.outcome || null
        )
        .run();
    },

    async searchMemory(
      query: string,
      tenant_id: string,
      filters?: Record<string, any>,
      env?: any
    ): Promise<MemoryEntry[]> {
      let sql = `
        SELECT * FROM agent_long_term_memory
        WHERE tenant_id = ? AND content LIKE ?
      `;
      const params: any[] = [tenant_id, `%${query}%`];

      if (filters?.type) {
        sql += ` AND type = ?`;
        params.push(filters.type);
      }
      if (filters?.agent_id) {
        sql += ` AND agent_id = ?`;
        params.push(filters.agent_id);
      }
      if (filters?.min_relevance) {
        sql += ` AND relevance_score >= ?`;
        params.push(filters.min_relevance);
      }

      sql += ` ORDER BY relevance_score DESC LIMIT 50`;

      const results = await env.D1.prepare(sql)
        .bind(...params)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        type: row.type,
        content: row.content,
        metadata: JSON.parse(row.metadata),
        embedding: row.embedding ? JSON.parse(row.embedding) : undefined,
        created_at: row.created_at,
        accessed_at: row.accessed_at,
        relevance_score: row.relevance_score,
      }));
    },

    async forgetMemory(entry_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        DELETE FROM agent_long_term_memory WHERE id = ?
      `
      )
        .bind(entry_id)
        .run();
    },

    async getMemoryStats(tenant_id: string, env: any): Promise<any> {
      const total = await env.D1.prepare(
        `
        SELECT COUNT(*) as count FROM agent_long_term_memory WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      const byType = await env.D1.prepare(
        `
        SELECT type, COUNT(*) as count FROM agent_long_term_memory
        WHERE tenant_id = ?
        GROUP BY type
      `
      )
        .bind(tenant_id)
        .all();

      const dates = await env.D1.prepare(
        `
        SELECT MIN(created_at) as oldest, MAX(created_at) as newest
        FROM agent_long_term_memory
        WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      return {
        total_entries: total.count,
        by_type: (byType.results || []).reduce((acc: any, row: any) => {
          acc[row.type] = row.count;
          return acc;
        }, {}),
        oldest_entry: dates.oldest,
        newest_entry: dates.newest,
      };
    },
  };
}
