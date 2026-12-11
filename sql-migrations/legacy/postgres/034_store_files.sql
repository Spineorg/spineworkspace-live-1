-- 034_store_files.sql
-- Store service file metadata (v3.7, DECISION 22 — Cloudflare-only product plane).
-- Blobs live in R2; this table holds metadata. Replaces the legacy external REST `files` table.

CREATE TABLE IF NOT EXISTS files (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  name         TEXT NOT NULL,
  content_type TEXT,
  size_bytes   INTEGER DEFAULT 0,
  entity_type  TEXT,
  entity_id    TEXT,
  metadata     TEXT,                       -- JSON string
  status       TEXT NOT NULL DEFAULT 'pending_upload',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_files_tenant_created ON files (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_entity ON files (tenant_id, entity_type, entity_id);
