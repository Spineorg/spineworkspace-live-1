/**
 * Session Logs Service - D1 Schema
 * Spine Fabric D1 database schema for session log storage
 *
 * Tables:
 * - session_registry: Session metadata (indexed, queryable)
 * - session_messages: Individual messages (for deep querying)
 * - session_index: Pre-computed indexes for fast queries
 * - session_timeline: Chronological view
 */

import type { D1Database } from "@cloudflare/workers-types";

// =============================================================================
// Session Registry Table
// =============================================================================
// Primary table for session metadata
// Indexes: id (PK), source, date, datetime, tags

export const SESSION_REGISTRY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_registry (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    date TEXT NOT NULL,
    datetime TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    title TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    participants_json TEXT NOT NULL DEFAULT '[]',
    duration_seconds INTEGER,
    path TEXT NOT NULL,
    original_path TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    summary TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  -- Indexes for fast querying
  CREATE INDEX IF NOT EXISTS idx_session_registry_source ON session_registry(source);
  CREATE INDEX IF NOT EXISTS idx_session_registry_date ON session_registry(date);
  CREATE INDEX IF NOT EXISTS idx_session_registry_datetime ON session_registry(datetime);
  CREATE INDEX IF NOT EXISTS idx_session_registry_timestamp ON session_registry(timestamp);
`;

// =============================================================================
// Session Messages Table
// =============================================================================
// Stores individual messages for deep content queries
// Indexes: id (PK), session_id, role, timestamp

export const SESSION_MESSAGES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    reasoning_content TEXT,
    tool_calls_json TEXT,
    message_id TEXT,
    timestamp TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    
    FOREIGN KEY (session_id) REFERENCES session_registry(id) ON DELETE CASCADE
  );

  -- Indexes
  CREATE INDEX IF NOT EXISTS idx_session_messages_session_id ON session_messages(session_id);
  CREATE INDEX IF NOT EXISTS idx_session_messages_role ON session_messages(role);
  CREATE INDEX IF NOT EXISTS idx_session_messages_timestamp ON session_messages(timestamp);
`;

// =============================================================================
// Session Index Table (Pre-computed)
// =============================================================================
// Stores aggregated index data for fast dashboard rendering

export const SESSION_INDEX_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_index (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
`;

// =============================================================================
// Session Timeline Table
// =============================================================================
// Optimized for chronological queries

export const SESSION_TIMELINE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_timeline (
    date TEXT NOT NULL,
    datetime TEXT NOT NULL,
    session_id TEXT NOT NULL,
    source TEXT NOT NULL,
    title TEXT NOT NULL,
    path TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    timestamp INTEGER NOT NULL,
    
    PRIMARY KEY (date, datetime, session_id)
  );

  CREATE INDEX IF NOT EXISTS idx_session_timeline_date ON session_timeline(date);
  CREATE INDEX IF NOT EXISTS idx_session_timeline_timestamp ON session_timeline(timestamp);
`;

// =============================================================================
// Schema Initialization
// =============================================================================

export async function ensureSchema(db: D1Database): Promise<void> {
  const schemas = [
    SESSION_REGISTRY_SCHEMA,
    SESSION_MESSAGES_SCHEMA,
    SESSION_INDEX_SCHEMA,
    SESSION_TIMELINE_SCHEMA,
  ];

  for (const schema of schemas) {
    // Split into individual statements and execute
    const statements = schema
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    for (const statement of statements) {
      try {
        await db.prepare(statement).run();
      } catch (error) {
        // Ignore errors for already-existing tables/indexes
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (!errorMessage.includes("already exists")) {
          throw error;
        }
      }
    }
  }
}

// =============================================================================
// Migration Functions
// =============================================================================

export async function runMigrations(db: D1Database): Promise<void> {
  // Migration 001: Add tags_json column if not exists
  try {
    await db.exec(`
      ALTER TABLE session_registry 
      ADD COLUMN IF NOT EXISTS tags_json TEXT NOT NULL DEFAULT '[]';
    `);
  } catch (error) {
    // May already exist
  }

  // Migration 002: Add metadata_json column if not exists
  try {
    await db.exec(`
      ALTER TABLE session_registry 
      ADD COLUMN IF NOT EXISTS metadata_json TEXT;
    `);
  } catch (error) {
    // May already exist
  }

  // Migration 003: Add duration_seconds column if not exists
  try {
    await db.exec(`
      ALTER TABLE session_registry 
      ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;
    `);
  } catch (error) {
    // May already exist
  }
}
