/**
 * Session Logs Service - Types
 * Spine Fabric integration for consolidated session logging
 */

import type { D1Database } from "@cloudflare/workers-types";
import type { R2Bucket } from "@cloudflare/workers-types";
import type { KVNamespace } from "@cloudflare/workers-types";

// =============================================================================
// Session Sources
// =============================================================================

export type SessionSource = "vibe" | "zcode" | "codex" | "devin" | "host" | "managed" | "native";

// =============================================================================
// Session Metadata
// =============================================================================

export interface SessionMetadata {
  id: string;
  source: SessionSource;
  date: string; // YYYY-MM-DD
  datetime: string; // ISO 8601
  timestamp: number; // Unix milliseconds
  title: string;
  message_count: number;
  participants: string[];
  duration_seconds: number | null;
  path: string; // Relative path in R2
  original_path: string; // Original file path
  tags: string[];
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface SessionMessage {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  reasoning_content?: string;
  tool_calls?: unknown[];
  message_id?: string;
  timestamp: string;
  sequence: number;
}

// =============================================================================
// D1 Schema Types
// =============================================================================

export interface D1SessionRecord {
  id: string;
  source: SessionSource;
  date: string;
  datetime: string;
  timestamp: number;
  title: string;
  message_count: number;
  participants_json: string; // JSON array
  duration_seconds: number | null;
  path: string;
  original_path: string;
  tags_json: string; // JSON array
  summary: string | null;
  metadata_json: string | null; // JSON object
  created_at: string;
  updated_at: string;
}

export interface D1SessionMessageRecord {
  id: string;
  session_id: string;
  role: string;
  content: string;
  reasoning_content: string | null;
  tool_calls_json: string | null;
  message_id: string | null;
  timestamp: string;
  sequence: number;
  created_at: string;
}

// =============================================================================
// Index Types
// =============================================================================

export interface SessionIndex {
  generated_at: string;
  total_sessions: number;
  total_messages: number;
  sources: Record<SessionSource, number>;
  date_range: {
    earliest: string;
    latest: string;
  };
}

export interface SessionTimelineEntry {
  date: string;
  datetime: string;
  session_id: string;
  source: SessionSource;
  title: string;
  path: string;
  message_count: number;
}

// =============================================================================
// Query Types
// =============================================================================

export interface QuerySessionsOptions {
  source?: SessionSource;
  date_from?: string; // YYYY-MM-DD
  date_to?: string; // YYYY-MM-DD
  text_search?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
  sort_by?: "datetime" | "message_count" | "title";
  sort_order?: "asc" | "desc";
}

export interface QuerySessionsResult {
  sessions: SessionMetadata[];
  total: number;
  offset: number;
  limit: number;
}

// =============================================================================
// Ingestion Types
// =============================================================================

export interface IngestSessionRequest {
  source: SessionSource;
  session_id: string;
  metadata: Partial<SessionMetadata>;
  messages: SessionMessage[];
  raw_content?: string; // For R2 storage
}

export interface IngestSessionResult {
  success: boolean;
  session_id: string;
  messages_stored: number;
  error?: string;
}

// =============================================================================
// Service Bindings
// =============================================================================

export interface Env {
  SESSION_LOGS_DB: D1Database;
  SESSION_LOGS_R2: R2Bucket;
  SESSION_LOGS_KV: KVNamespace;

  // Stateful compute — session memory shards (per source) + ingest manifest
  SESSION_MEMORY: DurableObjectNamespace;
  INGEST_COORDINATOR: DurableObjectNamespace;

  // Pipeline — ingest queue + durable workflow
  SESSION_INGEST_QUEUE: Queue;
  SESSION_INGEST_WORKFLOW: Workflow;

  // AI — embeddings + semantic recall index
  AI: Ai;
  SESSION_MEMORY_INDEX: VectorizeIndex;

  // Service bindings
  SPINE?: Fetcher;
  GATEWAY?: Fetcher;
  PIPELINE?: Fetcher; // canonical memory-promoter boundary (not called from here)

  // Environment
  ENVIRONMENT: string;
  SERVICE_NAME: string;
}

// =============================================================================
// Response Types
// =============================================================================

export interface APIResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
  duration_ms: number;
}

export interface HealthCheckResponse {
  status: "healthy" | "degraded" | "unhealthy";
  checks: {
    d1: boolean;
    r2: boolean;
    kv: boolean;
    spine: boolean;
  };
  version: string;
  environment: string;
}
