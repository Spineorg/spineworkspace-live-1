/**
 * D1 Ingestion Worker Script
 *
 * Runs inside a Cloudflare Worker with D1/R2/KV bindings
 * Ingests parsed sessions into Spine Fabric storage
 *
 * This can be deployed as a separate Worker or run inline
 */

import type { Env, IngestSessionRequest } from "../types";
import { createSessionStore } from "../store/session-store";
import { ensureSchema } from "../schema-sql";
import type { ParsedSession } from "./ingest-local";

// =============================================================================
// Ingestion Batch
// =============================================================================

interface IngestBatchRequest {
  sessions: ParsedSession[];
  clear_existing?: boolean;
}

interface IngestBatchResponse {
  success: boolean;
  ingested: number;
  failed: number;
  errors: string[];
  duration_ms: number;
}

/**
 * Ingest a batch of sessions into D1/R2
 */
async function _handleIngestBatch(request: Request, env: Env): Promise<Response> {
  const start = Date.now();
  const errors: string[] = [];
  let ingested = 0;
  let failed = 0;

  try {
    // Ensure schema exists
    await ensureSchema(env.SESSION_LOGS_DB);

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);

    // Parse request body
    const body: IngestBatchRequest = await request.json();
    const { sessions, clear_existing = false } = body;

    if (!sessions || !Array.isArray(sessions)) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Invalid request: sessions array required",
          timestamp: new Date().toISOString(),
          duration_ms: Date.now() - start,
        }),
        { status: 400 }
      );
    }

    console.log(`Starting ingestion of ${sessions.length} sessions...`);

    // Optionally clear existing data
    if (clear_existing) {
      console.log("Clearing existing data...");
      try {
        await env.SESSION_LOGS_DB.exec(`DELETE FROM session_registry`);
        await env.SESSION_LOGS_DB.exec(`DELETE FROM session_messages`);
        await env.SESSION_LOGS_DB.exec(`DELETE FROM session_timeline`);
        await env.SESSION_LOGS_DB.exec(`DELETE FROM session_index`);
      } catch (error) {
        console.error("Error clearing existing data:", error);
        errors.push("Failed to clear existing data");
      }
    }

    // Ingest sessions
    for (const session of sessions) {
      try {
        // Build ingestion request
        const ingestRequest = {
          source: session.source as "vibe" | "zcode" | "codex" | "devin",
          session_id: session.id,
          metadata: {
            title: session.title,
            date: session.date,
            datetime: session.datetime,
            timestamp: session.timestamp,
            participants: session.participants,
            duration_seconds: null,
            path: `sessions/${session.source}/${session.id}`,
            original_path: session.metadata?.original_path || "",
            tags: [],
            summary: "",
            metadata: session.metadata || {},
          },
          messages: session.messages.map((m) => ({
            id: "",
            session_id: session.id,
            role: m.role as "user" | "assistant" | "tool" | "system",
            content: m.content,
            reasoning_content: m.reasoning_content,
            tool_calls: m.tool_calls,
            message_id: m.message_id,
            timestamp: m.timestamp || new Date().toISOString(),
            sequence: session.messages.indexOf(m),
          })),
          raw_content: session.raw_content,
        };

        // Ingest the session
        await store.ingestSession(ingestRequest as unknown as IngestSessionRequest);
        ingested++;

        if (ingested % 10 === 0) {
          console.log(`Ingested ${ingested}/${sessions.length} sessions...`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error ingesting session ${session.id}:`, error);
        errors.push(`${session.id}: ${message}`);
        failed++;
      }
    }

    // Update global index
    try {
      const stats = await store.getStats();
      await store.updateIndex({
        generated_at: new Date().toISOString(),
        total_sessions: stats.total_sessions,
        total_messages: stats.total_messages,
        sources: stats.by_source as Record<string, number>,
        date_range: {
          earliest: stats.earliest || "",
          latest: stats.latest || "",
        },
      });
    } catch (error) {
      console.error("Error updating index:", error);
      errors.push("Failed to update global index");
    }

    const duration = Date.now() - start;
    const response: IngestBatchResponse = {
      success: failed === 0,
      ingested,
      failed,
      errors,
      duration_ms: duration,
    };

    return new Response(JSON.stringify(response), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(
      JSON.stringify({
        success: false,
        error: message,
        timestamp: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }),
      { status: 500 }
    );
  }
}

// =============================================================================
// Single Session Ingestion
// =============================================================================

/**
 * Ingest a single session (for incremental updates)
 */
async function _handleIngestSingle(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    await ensureSchema(env.SESSION_LOGS_DB);
    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);

    const body = (await request.json()) as IngestSessionRequest;
    const result = await store.ingestSession(body);

    return new Response(
      JSON.stringify({
        ...result,
        timestamp: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }),
      {
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(
      JSON.stringify({
        success: false,
        error: message,
        timestamp: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }),
      { status: 500 }
    );
  }
}

// =============================================================================
// Rebuild Index
// =============================================================================

/**
 * Rebuild the global index from existing data
 */
async function _handleRebuildIndex(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    await ensureSchema(env.SESSION_LOGS_DB);
    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);

    const stats = await store.getStats();

    const index = {
      generated_at: new Date().toISOString(),
      total_sessions: stats.total_sessions,
      total_messages: stats.total_messages,
      sources: stats.by_source,
      date_range: {
        earliest: stats.earliest || "",
        latest: stats.latest || "",
      },
    };

    await store.updateIndex(index);

    return new Response(
      JSON.stringify({
        success: true,
        index,
        timestamp: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }),
      {
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(
      JSON.stringify({
        success: false,
        error: message,
        timestamp: new Date().toISOString(),
        duration_ms: Date.now() - start,
      }),
      { status: 500 }
    );
  }
}

// =============================================================================
// Export
// =============================================================================

export {
  _handleIngestBatch as handleIngestBatch,
  _handleIngestSingle as handleIngestSingle,
  _handleRebuildIndex as handleRebuildIndex,
};
