/**
 * Backend_mcp_API — MCP Tool Connector
 *
 * Exposes MCP tools as HTTP endpoints so the web UI and external AI clients
 * can call them without stdio. Each tool maps to a D1 operation or service binding.
 *
 * Endpoints:
 *   GET  /api/mcp/tools        — list available tools
 *   POST /api/mcp/tools/:name   — invoke a tool
 */

import { Hono } from "hono";

interface Env {
  DB: D1Database;
}

const app = new Hono<{ Bindings: Env }>();

/* ─── Tool Registry ─── */

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TOOLS: ToolDef[] = [
  {
    name: "get_account_intelligence",
    description:
      "Retrieve comprehensive intelligence for a specific account including health, strategy, and products.",
    inputSchema: {
      type: "object",
      properties: { account_name: { type: "string" } },
      required: ["account_name"],
    },
  },
  {
    name: "get_account_strategy",
    description: "Retrieve strategic objectives linked to an account.",
    inputSchema: {
      type: "object",
      properties: { account_name: { type: "string" } },
      required: ["account_name"],
    },
  },
  {
    name: "list_active_situations",
    description: "List currently detected situations that require intervention or review.",
    inputSchema: {
      type: "object",
      properties: { min_confidence: { type: "number", minimum: 0, maximum: 100 } },
    },
  },
  {
    name: "end_ai_session",
    description: "Save the summary, sentiment, and key takeaways into the knowledge layer.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        intent: { type: "string" },
        sentiment: { type: "number" },
        topics: { type: "array", items: { type: "string" } },
        suggested_actions: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "intent"],
    },
  },
  {
    name: "record_knowledge",
    description: "Store a piece of information into the long-term knowledge memory.",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string" },
        content_type: { type: "string", enum: ["strategy", "technical", "personal", "financial"] },
        metadata: { type: "object" },
      },
      required: ["content", "content_type"],
    },
  },
  {
    name: "search_knowledge",
    description: "Search the knowledge base using text matching.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "number", default: 5 } },
      required: ["query"],
    },
  },
  {
    name: "get_session_context",
    description: "Retrieve the most recent session history for context.",
    inputSchema: {
      type: "object",
      properties: { account_id: { type: "string" }, pillar: { type: "string" } },
    },
  },
];

/* ─── GET /api/mcp/tools ─── */

app.get("/api/mcp/tools", async (c) => {
  return c.json({ tools: TOOLS });
});

/* ─── POST /api/mcp/tools/:name ─── */

app.post("/api/mcp/tools/:name", async (c) => {
  const name = c.req.param("name");
  const args = await c.req.json<Record<string, unknown>>();
  const db = c.env.DB;

  try {
    switch (name) {
      case "get_account_intelligence": {
        const accountName = String(args.account_name || "");
        const { results } = await db
          .prepare("SELECT * FROM accounts_core WHERE name LIKE ? LIMIT 1")
          .bind(`%${accountName}%`)
          .all();
        const account = results[0];
        if (!account)
          return c.json(
            {
              content: [{ type: "text", text: `Account '${accountName}' not found.` }],
              isError: true,
            },
            404
          );
        return c.json({ content: [{ type: "text", text: JSON.stringify(account, null, 2) }] });
      }

      case "get_account_strategy": {
        const accountName = String(args.account_name || "");
        const { results } = await db
          .prepare(
            `
          SELECT a.id AS account_id, a.name AS account_name, a.industry,
                 s.id AS objective_id, s.objective_name, s.status, s.target_date
          FROM accounts_core a
          LEFT JOIN strategic_objectives s ON a.id = s.account_id
          WHERE a.name LIKE ?
        `
          )
          .bind(`%${accountName}%`)
          .all();
        return c.json({ content: [{ type: "text", text: JSON.stringify(results, null, 2) }] });
      }

      case "list_active_situations": {
        const minConfidence = Number(args.min_confidence || 50);
        const { results: situations } = await db
          .prepare("SELECT * FROM situation_log WHERE confidence >= ? AND status = 'active'")
          .bind(minConfidence)
          .all();
        return c.json({ content: [{ type: "text", text: JSON.stringify(situations, null, 2) }] });
      }

      case "end_ai_session": {
        const summary = String(args.summary || "");
        const intent = String(args.intent || "");
        if (!summary || !intent) return c.json({ error: "summary and intent are required" }, 400);
        await db
          .prepare(
            `
          INSERT INTO ai_sessions_core (provider, summary, intent, sentiment, topics, metadata)
          VALUES (?, ?, ?, ?, ?, ?)
        `
          )
          .bind(
            "external_agent",
            summary,
            intent,
            Number(args.sentiment || 0),
            JSON.stringify(args.topics || []),
            JSON.stringify({ suggested_actions: args.suggested_actions || [] })
          )
          .run();
        const { results } = await db
          .prepare("SELECT * FROM ai_sessions_core WHERE id = last_insert_rowid()")
          .all();
        const session = results[0];
        return c.json({ content: [{ type: "text", text: `Session saved. ID: ${session.id}` }] });
      }

      case "record_knowledge": {
        const content = String(args.content || "");
        const contentType = String(args.content_type || "");
        if (!content || !contentType)
          return c.json({ error: "content and content_type are required" }, 400);
        await db
          .prepare(
            `
          INSERT INTO knowledge_records (source_system, content_type, raw_content, metadata)
          VALUES (?, ?, ?, ?)
        `
          )
          .bind("mcp_connector", contentType, content, JSON.stringify(args.metadata || {}))
          .run();
        const { results } = await db
          .prepare("SELECT * FROM knowledge_records WHERE id = last_insert_rowid()")
          .all();
        const record = results[0];
        return c.json({
          content: [{ type: "text", text: `Knowledge recorded. ID: ${record.id}` }],
        });
      }

      case "search_knowledge": {
        const query = String(args.query || "");
        const limit = Number(args.limit || 5);
        const { results } = await db
          .prepare("SELECT * FROM knowledge_records WHERE raw_content LIKE ? LIMIT ?")
          .bind(`%${query}%`, limit)
          .all();
        return c.json({ content: [{ type: "text", text: JSON.stringify(results, null, 2) }] });
      }

      case "get_session_context": {
        const { results: sessions } = await db
          .prepare("SELECT * FROM ai_sessions_core ORDER BY created_at DESC LIMIT 3")
          .all();
        return c.json({ content: [{ type: "text", text: JSON.stringify(sessions, null, 2) }] });
      }

      default:
        return c.json({ error: `Tool '${name}' not found` }, 404);
    }
  } catch (err: any) {
    return c.json({ error: err.message || "Internal error" }, 500);
  }
});

export default app;
