import { Hono } from "hono";
import privateSources from "./private-sources";
import { requireKnowledgeAuthority, type KnowledgeAuthorityBindings, type KnowledgeAuthorityVariables } from "./knowledge-authority";
import { z } from "zod";
import { cors } from "hono/cors";

type Bindings = KnowledgeAuthorityBindings & {
  DB: D1Database;
  AI?: Ai;
  KNOWLEDGE_SERVICE_URL?: string;
  OPENROUTER_API_KEY?: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_TRIAGE_CHANNEL?: string;
  ENVIRONMENT?: string;
};

type Variables = KnowledgeAuthorityVariables & {
  correlationId: string;
  tenantId: string;
};

// ============================================================================
// D1 Helpers (DECISION 22 — Cloudflare-only product plane)
// ============================================================================

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("*", cors());
app.use("*", requireKnowledgeAuthority);

// Middleware for Correlation ID and Tenant ID
app.use("*", async (c, next) => {
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();
  const tenantId = c.req.header("x-tenant-id") || "";
  c.set("correlationId", correlationId);
  c.set("tenantId", tenantId);
  await next();
});

// ============================================================================
// Schemas
// ============================================================================

const SessionSearchSchema = z.object({
  query: z.string().min(1),
  top_k: z.number().int().min(1).max(100).optional().default(10),
  include_memories: z.boolean().optional().default(true),
});

const MemoryRetrievalSchema = z.object({
  session_ids: z.array(z.string()).max(100).optional(),
  entity_type: z.string().optional(),
  entity_id: z.string().optional(),
  min_confidence: z.number().optional().default(0.7),
  limit: z.number().int().min(1).max(100).optional().default(20),
});

// ============================================================================
// Endpoints
// ============================================================================

app.get("/", (c) => c.json({ service: "IQ Hub (Cognitive Intel)", status: "operational" }));

/**
 * List sessions for Memory Consolidator (GET).
 * Query params: start_time, end_time, limit.
 * Header: x-tenant-id (required).
 * Returns { items: SessionMemory[] } for consolidator fetchRecentSessions().
 */
app.get("/sessions", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const startTime = c.req.query("start_time") || "";
  const endTime = c.req.query("end_time") || "";
  const limit = Math.min(parseInt(c.req.query("limit") || "100", 10), 500);

  try {
    const a=c.get("knowledgeAuthority");
    let queryStr = `SELECT * FROM ai_sessions WHERE tenant_id = ? AND user_id=?
      AND status IN ('active','archived') AND CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.workspace_id')=?
      AND (json_extract(metadata,'$.expires_at') IS NULL OR julianday(json_extract(metadata,'$.expires_at'))>julianday('now')) ELSE 0 END`;
    const params: any[] = [tenantId,a.userId,a.workspaceId];

    if (startTime) {
      queryStr += ` AND created_at >= ?`;
      params.push(startTime);
    }
    if (endTime) {
      queryStr += ` AND created_at <= ?`;
      params.push(endTime);
    }
    queryStr += ` ORDER BY created_at DESC,id LIMIT ?`;
    params.push(limit);

    const { results: rows } = await c.env.DB.prepare(queryStr)
      .bind(...params)
      .all();

    const items = (rows || []).map((row: any) => ({
      id: row.session_id ?? row.id ?? row.tenant_id + "_" + row.session_id,
      tenant_id: row.tenant_id,
      user_id: row.user_label ?? row.user_id ?? "",
      account_id: row.account_id ?? undefined,
      topic: row.topic ?? "general",
      subtopic: row.subtopic ?? undefined,
      content: row.summary ?? "",
      insights: row.insights ?? [],
      entities_mentioned: row.entities_mentioned ?? [],
      sentiment: typeof row.sentiment === "number" ? row.sentiment : 0,
      created_at: row.created_at ?? new Date().toISOString(),
    }));

    return c.json({ items });
  } catch (err: any) {
    return c.json({ error: "Sessions fetch failed", message: err.message }, 500);
  }
});

/**
 * Semantic Session Search
 */
app.post("/iq/sessions/search", async (c) => {
  const correlationId = c.get("correlationId");
  const tenantId = c.get("tenantId");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const body = await c.req.json();
  const parsed = SessionSearchSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid parameters" }, 400);

  const { query, top_k, include_memories } = parsed.data;

  try {
    const a=c.get("knowledgeAuthority");
    const {results: rows}=await c.env.DB.prepare(`SELECT id,title,summary,created_at FROM ai_conversations
      WHERE tenant_id=? AND user_id=? AND workspace_id=? AND status IN ('active','archived')
      AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))
      AND (title LIKE ? OR summary LIKE ?) ORDER BY created_at DESC,id LIMIT ?`)
      .bind(a.tenantId,a.userId,a.workspaceId,`%${query}%`,`%${query}%`,top_k).all();
    const results=rows.map((row:any)=>({id:row.id,title:row.title,snippet:row.summary??"",type:"ai_conversation",created_at:row.created_at}));

    return c.json({
      success: true,
      data: {
        results,
        query,
        top_k,
        include_memories,
      },
      correlation_id: correlationId,
    });
  } catch (err: any) {
    return c.json({ error: "Search failed", message: err.message }, 500);
  }
});

/**
 * Retrieve Memories from the Spine (D1)
 */
app.post("/iq/memories/retrieve", async (c) => {
  const tenantId = c.get("tenantId");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const body = await c.req.json();
  const parsed = MemoryRetrievalSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid parameters" }, 400);

  const { session_ids, entity_type, entity_id, min_confidence, limit } = parsed.data;

  try {
    // v3.6: Query D1 (DECISION 22 — Cloudflare-only product plane)
    const a=c.get("knowledgeAuthority");
    let queryStr = `SELECT m.* FROM ai_session_memories m JOIN ai_sessions s ON s.id=m.session_id AND s.tenant_id=m.tenant_id
      WHERE m.tenant_id=? AND s.user_id=? AND s.status IN ('active','archived')
      AND CASE WHEN json_valid(s.metadata) THEN json_extract(s.metadata,'$.workspace_id')=?
      AND (json_extract(s.metadata,'$.expires_at') IS NULL OR julianday(json_extract(s.metadata,'$.expires_at'))>julianday('now')) ELSE 0 END
      AND m.importance>=?`;
    const params: any[] = [a.tenantId,a.userId,a.workspaceId,min_confidence];

    if (session_ids && session_ids.length > 0) {
      const placeholders = session_ids.map(() => "?").join(",");
      queryStr += ` AND m.session_id IN (${placeholders})`;
      params.push(...session_ids);
    } else if (entity_type && entity_id) {
      queryStr += ` AND json_extract(s.metadata, '$.entity_type') = ? AND json_extract(s.metadata, '$.entity_id') = ?`;
      params.push(entity_type, entity_id);
    }

    queryStr += ` ORDER BY m.created_at DESC,m.id LIMIT ?`;
    params.push(limit);

    const { results: memories } = await c.env.DB.prepare(queryStr)
      .bind(...params)
      .all();

    return c.json({ success: true, data: { memories } });
  } catch (err: any) {
    return c.json({ error: "Retrieval failed", message: err.message }, 500);
  }
});

/**
 * Decision Engine Endpoint
 */
app.post("/decide", async (c) => {
  const { target_system, action_type, confidence } = await c.req.json();

  // Basic policy logic
  const requires_approval = confidence < 0.9;

  return c.json({
    decision: {
      mode: requires_approval ? "assisted" : "autonomous",
      target_system,
      action_type,
      timestamp: new Date().toISOString(),
    },
    requires_human_approval: requires_approval,
  });
});

// ============================================================================
// AI Conversations Endpoints
// ============================================================================

// Scoped private sources share the Worker authority and source ownership boundary.
app.route("/", privateSources);

export default app;
