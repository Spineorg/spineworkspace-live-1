/**
 * Session Logs Service
 * Spine Fabric service for consolidated session log storage and querying
 *
 * Endpoints:
 * - GET /api/sessions - List sessions
 * - GET /api/sessions/:id - Get session by ID
 * - GET /api/sessions/:id/messages - Get session messages
 * - GET /api/sessions/timeline - Get chronological timeline
 * - GET /api/sessions/stats - Get statistics
 * - GET /api/sessions/index - Get global index
 * - POST /api/sessions/ingest - Ingest new session
 * - GET /api/sessions/raw/:id - Get raw content from R2
 * - GET /health - Health check
 */

import type { Env } from "./types";
import { ensureSchema, runMigrations } from "./schema-sql";
import { SessionMemoryDO } from "./do/session-memory-do";
import { IngestCoordinatorDO } from "./do/ingest-coordinator-do";
import { SessionIngestWorkflow } from "./workflows/session-ingest-workflow";
import { handleIngestQueue, type IngestQueueMessage } from "./queue/ingest-consumer";
import { embedText } from "./memory/embed";
import {
  handleListSessions,
  handleGetSession,
  handleGetSessionMessages,
  handleGetTimeline,
  handleGetStats,
  handleGetIndex,
  handleIngestSession,
  handleGetRawContent,
  handleHealthCheck,
  handleOptions,
} from "./handlers/session-handlers";

// =============================================================================
// Main Request Handler
// =============================================================================

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const start = Date.now();
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Initialize schema on first request
    try {
      await ensureSchema(env.SESSION_LOGS_DB);
      await runMigrations(env.SESSION_LOGS_DB);
    } catch (error) {
      console.error("Schema initialization failed:", error);
    }

    // Route requests
    try {
      // Health check
      if (pathname === "/health" || pathname === "/api/health") {
        return handleHealthCheck(request, env);
      }

      // CORS preflight
      if (request.method === "OPTIONS") {
        return handleOptions();
      }

      // API routes
      if (pathname.startsWith("/api/sessions")) {
        const parts = pathname.split("/").filter(Boolean);

        // /api/sessions
        if (parts.length === 2 && parts[1] === "sessions") {
          if (request.method === "GET") {
            return handleListSessions(request, env);
          }
        }

        // /api/sessions/:id
        if (parts.length === 3 && parts[1] === "sessions") {
          if (request.method === "GET") {
            return handleGetSession(request, env);
          }
        }

        // /api/sessions/:id/messages
        if (parts.length === 4 && parts[1] === "sessions" && parts[3] === "messages") {
          if (request.method === "GET") {
            return handleGetSessionMessages(request, env);
          }
        }

        // /api/sessions/timeline
        if (parts.length === 3 && parts[1] === "sessions" && parts[2] === "timeline") {
          if (request.method === "GET") {
            return handleGetTimeline(request, env);
          }
        }

        // /api/sessions/stats
        if (parts.length === 3 && parts[1] === "sessions" && parts[2] === "stats") {
          if (request.method === "GET") {
            return handleGetStats(request, env);
          }
        }

        // /api/sessions/index
        if (parts.length === 3 && parts[1] === "sessions" && parts[2] === "index") {
          if (request.method === "GET") {
            return handleGetIndex(request, env);
          }
        }

        // /api/sessions/ingest
        if (parts.length === 3 && parts[1] === "sessions" && parts[2] === "ingest") {
          if (request.method === "POST") {
            return handleIngestSession(request, env);
          }
        }

        // /api/sessions/raw/:id
        if (parts.length === 4 && parts[1] === "sessions" && parts[2] === "raw") {
          if (request.method === "GET") {
            return handleGetRawContent(request, env);
          }
        }
      }

      // Memory recall — semantic search over embedded sessions
      if (pathname === "/api/memory/recall" && request.method === "POST") {
        const body = (await request.json()) as { query: string; source?: string; limit?: number };
        const vec = await embedText(env, body.query);
        const matches = await env.SESSION_MEMORY_INDEX.query(vec, {
          topK: body.limit ?? 10,
          filter: body.source ? { source: body.source } : undefined,
          returnMetadata: "all",
        });
        return Response.json({
          success: true,
          data: { matches: matches.matches },
          timestamp: new Date().toISOString(),
          duration_ms: Date.now() - start,
        });
      }

      // Hot memory window per source
      if (pathname.startsWith("/api/memory/") && request.method === "GET") {
        const source = pathname.split("/")[3];
        const id = env.SESSION_MEMORY.idFromName(source);
        const stub = env.SESSION_MEMORY.get(id);
        return stub.fetch(
          new Request(`https://do/recent?limit=${url.searchParams.get("limit") ?? 20}`)
        );
      }

      // Ingest coordinator state (manifest/watermarks)
      if (pathname === "/api/ingest/state" && request.method === "GET") {
        const id = env.INGEST_COORDINATOR.idFromName("global");
        return env.INGEST_COORDINATOR.get(id).fetch("https://do/state");
      }

      // Queue-based ingest (async, durable)
      if (pathname === "/api/sessions/ingest-async" && request.method === "POST") {
        const body = await request.json();
        await env.SESSION_INGEST_QUEUE.send(body);
        return Response.json({ success: true, queued: true, timestamp: new Date().toISOString() });
      }

      // 404 for unknown routes
      return new Response(
        JSON.stringify({
          success: false,
          error: "Not found",
          timestamp: new Date().toISOString(),
          duration_ms: Date.now() - start,
        }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Request error:", error);

      return new Response(
        JSON.stringify({
          success: false,
          error: message,
          timestamp: new Date().toISOString(),
          duration_ms: Date.now() - start,
        }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }
      );
    }
  },

  async queue(batch: MessageBatch<IngestQueueMessage>, env: Env): Promise<void> {
    await handleIngestQueue(batch, env);
  },
};

// =============================================================================
// Durable Objects + Workflow — must be exported for wrangler bindings
// =============================================================================

export { SessionMemoryDO, IngestCoordinatorDO, SessionIngestWorkflow };

// =============================================================================
// Export for testing
// =============================================================================

export {
  ensureSchema,
  runMigrations,
  handleListSessions,
  handleGetSession,
  handleGetSessionMessages,
  handleGetTimeline,
  handleGetStats,
  handleGetIndex,
  handleIngestSession,
  handleGetRawContent,
  handleHealthCheck,
  handleOptions,
};
