/**
 * Session Logs API Handlers
 * REST API endpoints for session log queries
 */

import type { Env } from "../types";
import type {
  IngestSessionRequest,
  APIResponse,
  QuerySessionsOptions,
  SessionMetadata,
  SessionMessage,
  HealthCheckResponse,
} from "../types";
import { createSessionStore } from "../store/session-store";
import { ensureSchema } from "../schema-sql";

// =============================================================================
// Helper Functions
// =============================================================================

function createResponse<T>(data: T, duration: number): Response {
  const response: APIResponse<T> = {
    success: true,
    data,
    timestamp: new Date().toISOString(),
    duration_ms: duration,
  };
  return new Response(JSON.stringify(response), {
    headers: { "Content-Type": "application/json" },
  });
}

function createErrorResponse(error: string, duration: number, status = 400): Response {
  const response: APIResponse<null> = {
    success: false,
    error,
    timestamp: new Date().toISOString(),
    duration_ms: duration,
  };
  return new Response(JSON.stringify(response), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

// =============================================================================
// GET /api/sessions
// =============================================================================
// List sessions with optional filters

export async function handleListSessions(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    // Parse query params
    const url = new URL(request.url);
    const options: QuerySessionsOptions = {
      source: url.searchParams.get("source") as QuerySessionsOptions["source"],
      date_from: url.searchParams.get("date_from") ?? undefined,
      date_to: url.searchParams.get("date_to") ?? undefined,
      limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : 100,
      offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : 0,
    };

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const { sessions, total } = await store.listSessions(options);

    return createResponse(
      { sessions, total, limit: options.limit, offset: options.offset },
      Date.now() - start
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /api/sessions/:id
// =============================================================================
// Get a single session by ID

export async function handleGetSession(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const url = new URL(request.url);
    const id = url.pathname.split("/").pop();

    if (!id) {
      return createErrorResponse("Session ID is required", Date.now() - start, 400);
    }

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const session = await store.getSession(id);

    if (!session) {
      return createErrorResponse("Session not found", Date.now() - start, 404);
    }

    return createResponse(session, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /api/sessions/:id/messages
// =============================================================================
// Get messages for a session

export async function handleGetSessionMessages(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const url = new URL(request.url);
    const id = url.pathname.split("/").pop();
    const limit = url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined;

    if (!id) {
      return createErrorResponse("Session ID is required", Date.now() - start, 400);
    }

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const messages = await store.getMessages(id, limit);

    return createResponse(messages, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /api/sessions/timeline
// =============================================================================
// Get chronological timeline of sessions

export async function handleGetTimeline(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const url = new URL(request.url);
    const limit = url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : 100;
    const offset = url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : 0;

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const timeline = await store.getTimeline({ limit, offset });

    return createResponse(timeline, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /api/sessions/stats
// =============================================================================
// Get session statistics

export async function handleGetStats(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const stats = await store.getStats();

    return createResponse(stats, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /api/sessions/index
// =============================================================================
// Get the global session index

export async function handleGetIndex(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const index = await store.getIndex();

    if (!index) {
      return createErrorResponse("Index not found", Date.now() - start, 404);
    }

    return createResponse(index, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// POST /api/sessions/ingest
// =============================================================================
// Ingest a new session

export async function handleIngestSession(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const body = (await request.json()) as IngestSessionRequest;

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const result = await store.ingestSession(body);

    return createResponse(result, Date.now() - start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// GET /health
// =============================================================================
// Health check endpoint

export async function handleHealthCheck(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  const checks = {
    d1: false,
    r2: false,
    kv: false,
    spine: false,
  };

  try {
    // Check D1
    await env.SESSION_LOGS_DB.prepare("SELECT 1").run();
    checks.d1 = true;
  } catch {
    // D1 not available
  }

  try {
    // Check R2
    await env.SESSION_LOGS_R2.list();
    checks.r2 = true;
  } catch {
    // R2 not available
  }

  try {
    // Check KV
    await env.SESSION_LOGS_KV.list();
    checks.kv = true;
  } catch {
    // KV not available
  }

  try {
    // Check Spine binding
    if (env.SPINE) {
      const resp = await env.SPINE.fetch("http://localhost/health");
      checks.spine = resp.ok;
    }
  } catch {
    // Spine not available
  }

  const status = Object.values(checks).every((v) => v)
    ? "healthy"
    : Object.values(checks).some((v) => v)
      ? "degraded"
      : "unhealthy";

  const response: HealthCheckResponse = {
    status,
    checks,
    version: "1.0.0",
    environment: env.ENVIRONMENT,
  };

  const duration = Date.now() - start;

  return new Response(JSON.stringify(response), {
    headers: { "Content-Type": "application/json" },
    status: status === "healthy" ? 200 : status === "degraded" ? 200 : 503,
  });
}

// =============================================================================
// GET /api/sessions/raw/:id
// =============================================================================
// Get raw session content from R2

export async function handleGetRawContent(request: Request, env: Env): Promise<Response> {
  const start = Date.now();

  try {
    const url = new URL(request.url);
    const id = url.pathname.split("/").pop();

    if (!id) {
      return createErrorResponse("Session ID is required", Date.now() - start, 400);
    }

    const store = createSessionStore(env.SESSION_LOGS_DB, env.SESSION_LOGS_R2, env.SESSION_LOGS_KV);
    const content = await store.getRawContent(id);

    if (!content) {
      return createErrorResponse("Raw content not found", Date.now() - start, 404);
    }

    return new Response(content, {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createErrorResponse(message, Date.now() - start);
  }
}

// =============================================================================
// OPTIONS handlers for CORS
// =============================================================================

export function handleOptions(): Response {
  return new Response(null, {
    headers: {
      Allow: "GET, POST, OPTIONS",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}
